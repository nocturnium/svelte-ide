/**
 * Optimistic Update Service
 *
 * Provides utilities for optimistic UI updates with automatic rollback on failure.
 * Implements a queue-based system for managing pending operations.
 */

// ============================================================================
// Types
// ============================================================================

export interface OptimisticOperation<T> {
	id: string;
	scopeKey?: string;
	type: string;
	payload: T;
	timestamp: number;
	status: 'pending' | 'committed' | 'failed' | 'rolledback';
	rollbackData?: unknown;
	retryCount: number;
	maxRetries: number;
}

export interface OptimisticConfig {
	maxRetries?: number;
	retryDelay?: number;
	/**
	 * Decide whether a failed commit is worth retrying. Defaults to retrying
	 * every error. Return false for errors that will never succeed on retry
	 * (conflicts, permissions, not found) so they fail immediately.
	 */
	shouldRetry?: (error: Error, attempt: number) => boolean;
	onCommit?: (operation: OptimisticOperation<unknown>) => void;
	onRollback?: (operation: OptimisticOperation<unknown>, error: Error) => void;
	onRetry?: (operation: OptimisticOperation<unknown>, attempt: number) => void;
}

export interface OptimisticResult<T> {
	success: boolean;
	data?: T;
	error?: Error;
	operation: OptimisticOperation<unknown>;
}

type RollbackFn = () => void | Promise<void>;
type CommitFn<T> = () => Promise<T>;

const DEFAULT_SCOPE_KEY = '__global__';

// ============================================================================
// Operation Queue
// ============================================================================

const operationQueue: Map<string, OptimisticOperation<unknown>> = new Map();
const rollbackFunctions: Map<string, RollbackFn> = new Map();

// ============================================================================
// Core Functions
// ============================================================================

/**
 * Execute an optimistic update with automatic rollback on failure
 *
 * @example
 * ```typescript
 * const result = await optimisticUpdate({
 *   type: 'file_save',
 *   payload: { path: '/src/main.ts', content: '...' },
 *   apply: () => {
 *     // Apply change locally immediately
 *     updateLocalFile(path, content);
 *   },
 *   rollback: () => {
 *     // Revert to previous state
 *     updateLocalFile(path, previousContent);
 *   },
 *   commit: async () => {
 *     // Persist to server
 *     return await vfsClient.writeFile(workspaceId, path, content);
 *   }
 * });
 * ```
 */
export async function optimisticUpdate<T, R>(options: {
	scopeKey?: string;
	type: string;
	payload: T;
	apply: () => void;
	rollback: RollbackFn;
	commit: CommitFn<R>;
	config?: OptimisticConfig;
}): Promise<OptimisticResult<R>> {
	const { type, payload, apply, rollback, commit, config = {} } = options;
	const {
		maxRetries = 3,
		retryDelay = 1000,
		shouldRetry = () => true,
		onCommit,
		onRollback,
		onRetry
	} = config;
	const scopeKey = options.scopeKey ?? getScopeKeyFromPayload(payload);

	const operation: OptimisticOperation<T> = {
		id: crypto.randomUUID(),
		scopeKey,
		type,
		payload,
		timestamp: Date.now(),
		status: 'pending',
		retryCount: 0,
		maxRetries
	};

	// Store operation and rollback
	operationQueue.set(operation.id, operation as OptimisticOperation<unknown>);
	rollbackFunctions.set(operation.id, rollback);

	// Apply optimistically
	try {
		apply();
	} catch (applyError) {
		// If apply fails, don't even try to commit
		operation.status = 'failed';
		operationQueue.delete(operation.id);
		rollbackFunctions.delete(operation.id);
		return {
			success: false,
			error: applyError instanceof Error ? applyError : new Error(String(applyError)),
			operation: operation as OptimisticOperation<unknown>
		};
	}

	// Try to commit with retries
	let lastError: Error | undefined;

	while (operation.retryCount <= maxRetries) {
		try {
			const result = await commit();
			operation.status = 'committed';
			operationQueue.delete(operation.id);
			rollbackFunctions.delete(operation.id);
			onCommit?.(operation as OptimisticOperation<unknown>);

			return {
				success: true,
				data: result,
				operation: operation as OptimisticOperation<unknown>
			};
		} catch (commitError) {
			lastError = commitError instanceof Error ? commitError : new Error(String(commitError));
			operation.retryCount++;

			if (!shouldRetry(lastError, operation.retryCount)) break;
			if (operation.retryCount <= maxRetries) {
				onRetry?.(operation as OptimisticOperation<unknown>, operation.retryCount);
				await delay(getRetryDelay(retryDelay, operation.retryCount));
			}
		}
	}

	// All retries failed - rollback
	operation.status = 'failed';

	try {
		await rollback();
		operation.status = 'rolledback';
		onRollback?.(operation as OptimisticOperation<unknown>, lastError!);
	} catch (rollbackError) {
		console.error('Rollback failed:', rollbackError);
	}

	operationQueue.delete(operation.id);
	rollbackFunctions.delete(operation.id);

	return {
		success: false,
		error: lastError,
		operation: operation as OptimisticOperation<unknown>
	};
}

/**
 * Create an optimistic state manager for a specific resource
 */
export function createOptimisticState<T>(initialValue: T) {
	let currentValue = initialValue;
	let pendingValue: T | null = null;
	let isPending = false;
	let updateSeq = 0;

	return {
		get value(): T {
			return pendingValue ?? currentValue;
		},

		get isPending(): boolean {
			return isPending;
		},

		get confirmedValue(): T {
			return currentValue;
		},

		async update(
			newValue: T,
			commit: () => Promise<T>,
			config?: OptimisticConfig
		): Promise<OptimisticResult<T>> {
			const seq = ++updateSeq;
			const previousValue = currentValue;
			pendingValue = newValue;
			isPending = true;

			const result = await optimisticUpdate({
				type: 'state_update',
				payload: newValue,
				apply: () => {},
				rollback: () => {
					if (seq === updateSeq) {
						pendingValue = null;
						isPending = false;
					}
				},
				commit: async () => {
					const confirmed = await commit();
					if (seq === updateSeq) {
						currentValue = confirmed;
						pendingValue = null;
						isPending = false;
					}
					return confirmed;
				},
				config
			});

			if (!result.success && seq === updateSeq) {
				pendingValue = null;
				isPending = false;
				currentValue = previousValue;
			}

			return result;
		},

		confirm(value: T): void {
			updateSeq++;
			currentValue = value;
			pendingValue = null;
			isPending = false;
		},

		/**
		 * Reset to initial value
		 */
		reset(): void {
			currentValue = initialValue;
			pendingValue = null;
			isPending = false;
		}
	};
}

/**
 * Batch multiple optimistic operations
 */
export async function batchOptimisticUpdates(
	operations: Array<{
		scopeKey?: string;
		type: string;
		payload: unknown;
		apply: () => void;
		rollback: RollbackFn;
		commit: CommitFn<unknown>;
	}>,
	config?: OptimisticConfig
): Promise<{ success: boolean; results: OptimisticResult<unknown>[]; failedCount: number }> {
	const results: OptimisticResult<unknown>[] = [];
	let failedCount = 0;

	// Apply all optimistically first
	const appliedOps: Array<{ op: (typeof operations)[0]; rollback: RollbackFn }> = [];

	for (const op of operations) {
		try {
			op.apply();
			appliedOps.push({ op, rollback: op.rollback });
		} catch {
			// If any apply fails, rollback all previous
			for (const applied of appliedOps.reverse()) {
				try {
					await applied.rollback();
				} catch (rollbackError) {
					console.error('Batch rollback failed:', rollbackError);
				}
			}
			return {
				success: false,
				results: [],
				failedCount: operations.length
			};
		}
	}

	// Commit all
	for (const { op, rollback } of appliedOps) {
		const result = await optimisticUpdate({
			...op,
			apply: () => {}, // Already applied
			rollback,
			config
		});
		results.push(result);
		if (!result.success) failedCount++;
	}

	return {
		success: failedCount === 0,
		results,
		failedCount
	};
}

// ============================================================================
// Queue Management
// ============================================================================

/**
 * Get pending operations, optionally limited to one document/workspace scope.
 */
export function getPendingOperations(scopeKey?: string): OptimisticOperation<unknown>[] {
	return Array.from(operationQueue.values()).filter(
		(op) => op.status === 'pending' && (!scopeKey || op.scopeKey === scopeKey)
	);
}

/**
 * Get operation by ID
 */
export function getOperation(id: string): OptimisticOperation<unknown> | undefined {
	return operationQueue.get(id);
}

/**
 * Cancel a pending operation
 */
export async function cancelOperation(id: string, scopeKey?: string): Promise<boolean> {
	const operation = operationQueue.get(id);
	if (
		!operation ||
		operation.status !== 'pending' ||
		(scopeKey && operation.scopeKey !== scopeKey)
	) {
		return false;
	}

	const rollback = rollbackFunctions.get(id);
	if (rollback) {
		try {
			await rollback();
			operation.status = 'rolledback';
		} catch (error) {
			console.error('Cancel rollback failed:', error);
			return false;
		}
	}

	operationQueue.delete(id);
	rollbackFunctions.delete(id);
	return true;
}

/**
 * Cancel pending operations, optionally limited to one document/workspace scope.
 */
export async function cancelAllOperations(scopeKey?: string): Promise<void> {
	const pending = getPendingOperations(scopeKey);
	for (const op of pending) {
		await cancelOperation(op.id, scopeKey);
	}
}

// ============================================================================
// Conflict Detection
// ============================================================================

export interface ConflictInfo {
	type: 'version' | 'lock' | 'concurrent';
	localVersion?: number;
	serverVersion?: number;
	conflictingUser?: string;
	path?: string;
	timestamp: number;
}

/**
 * Check if an error indicates a conflict
 */
export function isConflictError(error: Error): ConflictInfo | null {
	const message = error.message.toLowerCase();

	if (message.includes('version') || message.includes('conflict') || message.includes('stale')) {
		return {
			type: 'version',
			timestamp: Date.now()
		};
	}

	if (message.includes('lock') || message.includes('locked')) {
		return {
			type: 'lock',
			timestamp: Date.now()
		};
	}

	if (message.includes('concurrent') || message.includes('modified')) {
		return {
			type: 'concurrent',
			timestamp: Date.now()
		};
	}

	return null;
}

/**
 * Parse conflict details from error
 */
export function parseConflictDetails(
	error: Error
): { localContent?: string; serverContent?: string; baseContent?: string } | null {
	// This would parse structured error responses from the server
	// For now, return null as a placeholder
	try {
		const data = JSON.parse(error.message);
		return {
			localContent: data.localContent,
			serverContent: data.serverContent,
			baseContent: data.baseContent
		};
	} catch {
		return null;
	}
}

// ============================================================================
// Utilities
// ============================================================================

function delay(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function getScopeKeyFromPayload(payload: unknown): string {
	if (payload && typeof payload === 'object') {
		const candidate = payload as {
			scopeKey?: unknown;
			workspaceId?: unknown;
			workspace?: unknown;
			path?: unknown;
		};
		if (typeof candidate.scopeKey === 'string') return candidate.scopeKey;
		if (typeof candidate.workspaceId === 'string' && typeof candidate.path === 'string') {
			return `${candidate.workspaceId}:${candidate.path}`;
		}
		if (typeof candidate.workspace === 'string' && typeof candidate.path === 'string') {
			return `${candidate.workspace}:${candidate.path}`;
		}
		if (typeof candidate.path === 'string') return candidate.path;
	}
	return DEFAULT_SCOPE_KEY;
}

function getRetryDelay(baseDelay: number, attempt: number): number {
	const exponentialDelay = baseDelay * 2 ** (attempt - 1);
	const jitter = 0.75 + Math.random() * 0.5;
	return Math.round(exponentialDelay * jitter);
}

/**
 * Create a debounced optimistic updater
 */
export function createDebouncedOptimistic<T>(
	commitFn: (value: T) => Promise<T>,
	delayMs: number = 500
) {
	let timeoutId: ReturnType<typeof setTimeout> | null = null;
	let hasPending = false;
	let pendingValue: T | undefined;
	let pendingRollback: RollbackFn | null = null;
	let pendingResolvers: Array<(result: OptimisticResult<T>) => void> = [];

	async function runCommit(): Promise<void> {
		if (!hasPending) return;

		const valueToCommit = pendingValue as T;
		const rollback = pendingRollback ?? (() => {});
		const resolvers = pendingResolvers;

		hasPending = false;
		pendingValue = undefined;
		pendingRollback = null;
		pendingResolvers = [];
		timeoutId = null;

		const result = await optimisticUpdate({
			type: 'debounced_update',
			payload: valueToCommit,
			apply: () => {},
			rollback,
			commit: () => commitFn(valueToCommit)
		});

		for (const resolve of resolvers) {
			resolve(result);
		}
	}

	return {
		update(value: T, apply: () => void, rollback: RollbackFn): Promise<OptimisticResult<T>> {
			apply();
			hasPending = true;
			pendingValue = value;
			pendingRollback = rollback;

			if (timeoutId) {
				clearTimeout(timeoutId);
			}

			return new Promise((resolve) => {
				pendingResolvers.push(resolve);
				timeoutId = setTimeout(() => {
					void runCommit();
				}, delayMs);
			});
		},

		flush(): void {
			if (timeoutId) {
				clearTimeout(timeoutId);
				timeoutId = null;
			}
			void runCommit();
		},

		get isPending(): boolean {
			return hasPending;
		}
	};
}
