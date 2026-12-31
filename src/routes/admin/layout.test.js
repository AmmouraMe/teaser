import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { compile } from 'svelte/compiler';

describe('admin layout', () => {
	const source = readFileSync(new URL('./+layout.svelte', import.meta.url), 'utf8');
	const css = compile(source, { filename: '+layout.svelte' }).css?.code ?? '';

	it('lets every element on an admin page be selected and copied', () => {
		// The root layout sets `user-select: none` on `*`, so the override has to
		// reach the descendants themselves, not only the wrapper.
		expect(css).toMatch(/\.admin[\w.-]*\s+\*[\s\S]*?user-select:\s*text/);
	});

	it('keeps the admin ground dark when the visitor theme is light', () => {
		// Both `html` and `body`: the root layout paints each of them, and the
		// light theme's body rule has to be outranked, not only followed.
		expect(css).toMatch(
			/html:root:has\(\.admin\),\s*html:root:has\(\.admin\) body\s*\{[^}]*background:\s*#0e0e0e;[^}]*color-scheme:\s*dark/
		);
	});
});
