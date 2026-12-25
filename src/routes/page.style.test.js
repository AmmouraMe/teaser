import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { compile } from 'svelte/compiler';

const source = readFileSync(new URL('./+page.svelte', import.meta.url), 'utf8');
const css = (compile(source, { css: 'external', filename: '+page.svelte' }).css?.code ?? '')
	.replace(/\/\*[\s\S]*?\*\//g, '');

/** Every innermost rule: its selectors and its declarations. */
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, head, body]) => ({
	selectors: head.split(',').map((s) => s.trim()),
	body
}));

describe('home page email field', () => {
	// A selector list left behind without its block takes the next rule's block:
	// `input, input:focus, .error {…}` once drew the signup field as faded,
	// small, letter-spaced error text.
	it('does not share a style rule with the error message', () => {
		const shared = rules.filter(
			({ selectors }) =>
				selectors.some((s) => /^input(\.svelte-\w+)?(:focus)?$/.test(s)) &&
				selectors.some((s) => s.startsWith('.error'))
		);
		expect(shared).toEqual([]);
	});

	it('still styles the error message', () => {
		expect(rules.some(({ selectors }) => selectors.some((s) => /^\.error\.svelte-\w+$/.test(s)))).toBe(true);
	});
});
