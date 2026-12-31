import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { compile } from 'svelte/compiler';

const source = readFileSync(new URL('./+page.svelte', import.meta.url), 'utf8');
const css = compile(source, { css: 'external', filename: '+page.svelte' }).css?.code ?? '';

/** The narrowest phone in common use, less `main`'s 1.5rem padding each side, in rem. */
const PHONE_CONTENT_REM = 320 / 16 - 2 * 1.5;

describe('admin traffic page on a phone', () => {
	// `minmax(22rem, 1fr)` keeps its column 22rem wide however narrow the page is,
	// so the page scrolls sideways. A wide minimum has to be capped: min(Xrem, 100%).
	it('has no grid column that cannot shrink to the screen', () => {
		const minimums = [...css.matchAll(/repeat\(auto-(?:fit|fill),\s*minmax\(\s*([\d.]+)rem/g)];
		expect(minimums.map((m) => Number(m[1])).filter((rem) => rem > PHONE_CONTENT_REM)).toEqual([]);
	});

	it('still puts the two panels side by side when there is room', () => {
		expect(css).toContain('minmax(min(22rem, 100%), 1fr)');
	});
});
