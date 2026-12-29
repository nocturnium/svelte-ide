/**
 * Mock plugin-host Event Stream API
 * GET - SSE endpoint for real-time plugin updates
 */

import type { RequestHandler } from './$types';

export const GET: RequestHandler = async () => {
	let heartbeat: ReturnType<typeof setInterval> | null = null;
	let eventTimer: ReturnType<typeof setInterval> | null = null;

	const cleanup = () => {
		if (heartbeat) {
			clearInterval(heartbeat);
			heartbeat = null;
		}
		if (eventTimer) {
			clearInterval(eventTimer);
			eventTimer = null;
		}
	};

	const stream = new ReadableStream({
		start(controller) {
			controller.enqueue(
				`data: ${JSON.stringify({ type: 'connected', timestamp: Date.now() })}\n\n`
			);

			heartbeat = setInterval(() => {
				try {
					controller.enqueue(
						`data: ${JSON.stringify({ type: 'heartbeat', timestamp: Date.now() })}\n\n`
					);
				} catch {
					cleanup();
				}
			}, 30000);

			const events = [
				{ type: 'plugin:update', plugin: 'git-panel', status: 'updated' },
				{ type: 'proposal:new', proposalId: 'proposal-6', name: 'New Feature' },
				{ type: 'plugin:installed', plugin: 'dracula-theme' }
			];

			let eventIndex = 0;
			eventTimer = setInterval(() => {
				if (eventIndex >= events.length) {
					if (eventTimer) {
						clearInterval(eventTimer);
						eventTimer = null;
					}
					return;
				}
				try {
					controller.enqueue(
						`data: ${JSON.stringify({ ...events[eventIndex], timestamp: Date.now() })}\n\n`
					);
					eventIndex++;
					if (eventIndex >= events.length && eventTimer) {
						clearInterval(eventTimer);
						eventTimer = null;
					}
				} catch {
					cleanup();
				}
			}, 10000);
		},
		cancel() {
			cleanup();
		}
	});

	return new Response(stream, {
		headers: {
			'Content-Type': 'text/event-stream',
			'Cache-Control': 'no-cache',
			Connection: 'keep-alive'
		}
	});
};
