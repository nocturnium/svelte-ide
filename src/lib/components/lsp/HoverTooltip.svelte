<script module lang="ts">
	import { escapeHtml, formatInlineMarkdown } from '../../utils/safe-markdown';

	function renderInlineProse(text: string): string {
		const inlineCode = /`([^`]+)`/g;
		let out = '';
		let last = 0;
		for (const match of text.matchAll(inlineCode)) {
			out += formatInlineMarkdown(text.slice(last, match.index), 'noopener');
			out += `<code class="hover-tooltip__inline-code">${escapeHtml(match[1])}</code>`;
			last = match.index + match[0].length;
		}
		out += formatInlineMarkdown(text.slice(last), 'noopener');
		return out.replace(/\n/g, '<br>');
	}

	// Simple markdown renderer for hover content: fenced code blocks, inline code,
	// bold, italic, and validated links.
	function renderMarkdown(text: string): string {
		const fenced = /```(\w+)?\n([\s\S]*?)```/g;
		let out = '';
		let last = 0;
		for (const match of text.matchAll(fenced)) {
			out += renderInlineProse(text.slice(last, match.index));
			const lang = match[1] ? escapeHtml(match[1]) : '';
			out += `<pre class="hover-tooltip__code-block" data-lang="${lang}">${escapeHtml(match[2].trim())}</pre>`;
			last = match.index + match[0].length;
		}
		out += renderInlineProse(text.slice(last));
		return out;
	}
</script>

<script lang="ts">
	/**
	 * HoverTooltip - LSP hover information display
	 *
	 * Shows type information, documentation, and other hover content
	 * from the language server when hovering over code symbols.
	 */

	import type { Hover, MarkupContent } from '$lib/types/lsp';
	import { placeInViewport } from './placement';

	interface Props {
		/** Hover content from LSP */
		hover: Hover;
		/** Position to render the tooltip */
		position: { x: number; y: number };
		/** Maximum width before wrapping */
		maxWidth?: number;
		/** Called when tooltip should close */
		onDismiss: () => void;
		class?: string;
	}

	let { hover, position, maxWidth = 500, onDismiss, class: className = '' }: Props = $props();

	function handleKeyDown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault();
			onDismiss();
		}
	}

	/** A code-block string with an explicit language (LSP MarkedString form). */
	type MarkedString = { language: string; value: string };
	/** The shape a single hover content entry can take. */
	type HoverContent = string | MarkupContent | MarkedString;

	function getHoverContent(): HoverContent | HoverContent[] {
		return hover.contents;
	}

	function renderContent(content: HoverContent): { type: 'text' | 'markdown'; value: string } {
		if (typeof content === 'string') {
			return { type: 'text', value: content };
		}
		if ('kind' in content) {
			return { type: content.kind === 'markdown' ? 'markdown' : 'text', value: content.value };
		}
		// MarkedString with language
		if ('language' in content) {
			return { type: 'markdown', value: `\`\`\`${content.language}\n${content.value}\n\`\`\`` };
		}
		return { type: 'text', value: String(content) };
	}

	function getContentsArray(): HoverContent[] {
		const contents = getHoverContent();
		if (Array.isArray(contents)) {
			return contents;
		}
		return [contents];
	}
</script>

<svelte:window onkeydown={handleKeyDown} />

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
	class="hover-tooltip {className}"
	style:max-width="min({maxWidth}px, calc(100vw - 16px))"
	use:placeInViewport={{ x: position.x, y: position.y, anchorHeight: 24 }}
	role="tooltip"
	onclick={(e) => e.stopPropagation()}
>
	<div class="hover-tooltip__content">
		{#each getContentsArray() as content, i (i)}
			{@const rendered = renderContent(content)}
			{#if i > 0}
				<hr class="hover-tooltip__divider" />
			{/if}
			{#if rendered.type === 'markdown'}
				<div class="hover-tooltip__markdown">
					<!-- eslint-disable-next-line svelte/no-at-html-tags -- content is sanitized via escapeHtml + safeUrl before rendering -->
					{@html renderMarkdown(rendered.value)}
				</div>
			{:else}
				<pre class="hover-tooltip__text">{rendered.value}</pre>
			{/if}
		{/each}
	</div>
</div>

<style>
	.hover-tooltip {
		position: fixed;
		z-index: 1001;
		background: var(--ide-bg-secondary);
		border: 1px solid var(--ide-border);
		border-radius: var(--ide-radius-md);
		box-shadow: var(--ide-shadow-lg);
		overflow: hidden;
		font-size: var(--ide-font-size-sm);
	}

	.hover-tooltip__content {
		padding: var(--ide-spacing-sm) var(--ide-spacing-md);
		max-height: 400px;
		overflow-y: auto;
	}

	.hover-tooltip__divider {
		border: none;
		border-top: 1px solid var(--ide-border);
		margin: var(--ide-spacing-sm) 0;
	}

	.hover-tooltip__text {
		margin: 0;
		font-family: var(--ide-font-mono);
		white-space: pre-wrap;
		word-break: break-word;
		color: var(--ide-text-primary);
	}

	.hover-tooltip__markdown {
		color: var(--ide-text-primary);
		line-height: 1.5;
	}

	.hover-tooltip__markdown :global(pre) {
		margin: var(--ide-spacing-xs) 0;
		padding: var(--ide-spacing-sm);
		background: var(--ide-bg-tertiary);
		border-radius: var(--ide-radius-sm);
		overflow-x: auto;
	}

	.hover-tooltip__markdown :global(code) {
		font-family: var(--ide-font-mono);
		font-size: var(--ide-font-size-xs);
	}

	.hover-tooltip__markdown :global(.hover-tooltip__code-block) {
		font-family: var(--ide-font-mono);
		font-size: var(--ide-font-size-xs);
		color: var(--ide-syntax-string);
	}

	.hover-tooltip__markdown :global(.hover-tooltip__inline-code) {
		padding: 0.125em 0.25em;
		background: var(--ide-bg-tertiary);
		border-radius: var(--ide-radius-xs);
		font-size: 0.9em;
	}

	.hover-tooltip__markdown :global(strong) {
		font-weight: 600;
		color: var(--ide-text-primary);
	}

	.hover-tooltip__markdown :global(em) {
		font-style: italic;
	}

	.hover-tooltip__markdown :global(a) {
		color: var(--ide-interactive);
		text-decoration: none;
	}

	.hover-tooltip__markdown :global(a:hover) {
		text-decoration: underline;
	}

	/* Scrollbar styling */
	.hover-tooltip__content::-webkit-scrollbar {
		width: 8px;
	}

	.hover-tooltip__content::-webkit-scrollbar-track {
		background: transparent;
	}

	.hover-tooltip__content::-webkit-scrollbar-thumb {
		background: var(--ide-scrollbar-thumb);
		border-radius: 4px;
	}
</style>
