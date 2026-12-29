import { describe, expect, it } from 'vitest';
import { formatInlineMarkdown, safeUrl } from './safe-markdown';

describe('safeUrl', () => {
	it('allows web, mail, anchors and same-site paths', () => {
		for (const ok of ['https://e.com', 'HTTP://e.com', 'mailto:a@b.c', '#x', '/a', './a', '../a']) {
			expect(safeUrl(ok)).toBe(ok);
		}
	});

	it('rejects script schemes, protocol-relative, backslash, and attribute-breaking URLs', () => {
		for (const bad of [
			'',
			'   ',
			'javascript:alert(1)',
			' JaVaScRiPt:1',
			'data:text/html,x',
			'//evil.example',
			'/\\evil.example',
			'\\evil.example',
			'vbscript:x',
			'https:\t//evil.example',
			'https:evil.example',
			'https://e.com" onclick="alert(1)',
			"https://e.com' onclick='alert(1)",
			'https://e.com/<script>',
			'https://e.com/a b'
		]) {
			expect(safeUrl(bad)).toBeNull();
		}
	});
});

describe('formatInlineMarkdown', () => {
	it('keeps emphasis markers inside a URL out of the href', () => {
		expect(formatInlineMarkdown('[a](https://e.com/*x*)')).toBe(
			'<a href="https://e.com/*x*" target="_blank" rel="noopener noreferrer">a</a>'
		);
	});

	it('formats emphasis in labels and surrounding text', () => {
		expect(formatInlineMarkdown('**b** and [*c*](/p)')).toBe(
			'<strong>b</strong> and <a href="/p" target="_blank" rel="noopener noreferrer"><em>c</em></a>'
		);
	});

	it('escapes raw HTML in text, labels, and ampersands in URLs', () => {
		expect(formatInlineMarkdown('<img src=x onerror=alert(1)>')).toBe(
			'&lt;img src=x onerror=alert(1)&gt;'
		);
		expect(formatInlineMarkdown('[<b>hi</b>](https://e.com/?a=1&b=2)')).toBe(
			'<a href="https://e.com/?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">&lt;b&gt;hi&lt;/b&gt;</a>'
		);
	});

	it('degrades unsafe links to their escaped label', () => {
		expect(formatInlineMarkdown('[x](javascript:alert)')).toBe('x');
		expect(formatInlineMarkdown('[x](javascript:alert(1))')).not.toContain('href');
		expect(formatInlineMarkdown('[x](//evil.example)')).toBe('x');
		expect(formatInlineMarkdown('[x](/\\evil.example)')).toBe('x');
		expect(formatInlineMarkdown('[x](https://e.com" onclick="alert(1))')).not.toContain('href');
		expect(formatInlineMarkdown('[x](https://e.com" onclick="x)')).toBe('x');
		expect(formatInlineMarkdown('[x](https://e.com/<script>)')).toBe('x');
	});
});
