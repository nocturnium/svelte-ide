/**
 * Inline markdown renderer for untrusted text: bold, italic, and links.
 *
 * Raw text is HTML-escaped internally so callers cannot forget to escape it.
 * Links are extracted before emphasis runs so `*` inside a URL never injects
 * markup into an href attribute. Only http(s), mailto, fragment anchors, and
 * same-site paths become links; anything else (javascript:, data:,
 * protocol-relative //host, backslash-prefixed /\host, quotes, angle brackets,
 * whitespace, or control characters) renders as plain label text.
 */

const ESCAPE_MAP: Record<string, string> = {
	'&': '&amp;',
	'<': '&lt;',
	'>': '&gt;',
	'"': '&quot;',
	"'": '&#39;'
};

/** Escape HTML special characters so raw text cannot inject markup or break attributes. */
export function escapeHtml(text: string): string {
	return text.replace(/[&<>"']/g, (char) => ESCAPE_MAP[char]);
}

function hasControlChar(value: string): boolean {
	for (let i = 0; i < value.length; i++) {
		const code = value.charCodeAt(i);
		if (code <= 0x1f || code === 0x7f) return true;
	}
	return false;
}

/** Return the URL if it is safe to put in an href, otherwise null. */
export function safeUrl(url: string): string | null {
	const trimmed = url.trim();
	if (!trimmed) return null;
	// Reject control chars, internal whitespace, backslashes, quotes, angle brackets, and backticks.
	if (hasControlChar(trimmed) || /[\s\\"'<>`]/.test(trimmed)) return null;
	// "//host/path" is protocol-relative and navigates off-site with the page's scheme.
	if (trimmed.startsWith('//')) return null;
	if (/^(\/|#|\.\/|\.\.\/)/.test(trimmed)) return trimmed;
	if (/^https?:\/\/|^mailto:/i.test(trimmed)) return trimmed;
	return null;
}

function emphasis(html: string): string {
	return html
		.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
		.replace(/\*([^*]+)\*/g, '<em>$1</em>');
}

/** Escape raw text and apply bold, italic, and validated links. */
export function formatInlineMarkdown(raw: string, rel = 'noopener noreferrer'): string {
	const link = /\[([^\]]+)\]\(([^)]+)\)/g;
	const safeRel = escapeHtml(rel);
	let out = '';
	let last = 0;
	for (const match of raw.matchAll(link)) {
		out += emphasis(escapeHtml(raw.slice(last, match.index)));
		const url = safeUrl(match[2]);
		const label = emphasis(escapeHtml(match[1]));
		out += url
			? '<a href="' + escapeHtml(url) + '" target="_blank" rel="' + safeRel + '">' + label + '</a>'
			: label;
		last = match.index + match[0].length;
	}
	return out + emphasis(escapeHtml(raw.slice(last)));
}
