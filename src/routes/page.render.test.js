import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse } from 'svelte/compiler';
import { render } from 'svelte/server';
import Page from './+page.svelte';

vi.mock('$app/stores', async () => {
	const { readable } = await import('svelte/store');
	return { page: readable({ url: new URL('https://ammoura.me/') }) };
});

/**
 * The page as the server sends it, which is all a visitor without JavaScript
 * ever gets. `form` is what the signup action returned.
 * @param {Record<string, any> | null} form
 */
function html(form) {
	const data = { providers: [], join: null, via: null };
	return render(Page, { props: { data: /** @type {any} */ (data), form: /** @type {any} */ (form) } }).body;
}

describe('the signup answer without JavaScript', () => {
	it('shows the form before anything is sent', () => {
		expect(html(null)).toContain('id="join-email"');
		expect(html(null)).not.toContain('be in touch');
	});

	it('confirms an accepted signup', () => {
		const body = html({ success: true, email: 'a@person.dev' });
		expect(body).toContain('be in touch');
		expect(body).not.toContain('id="join-email"');
	});

	it('says why a signup was refused', () => {
		const body = html({ success: false, error: 'Too many tries. Wait a while.' });
		expect(body).toContain('Too many tries. Wait a while.');
		expect(body).toContain('id="join-email"');
	});
});

describe('a refused signup', () => {
	it('keeps the typed address in the field', () => {
		const body = html({ success: false, error: 'Something broke. Try again.', email: 'a@person.dev' });
		expect(body).toMatch(/<input[^>]*id="join-email"[^>]*value="a@person\.dev"/);
	});
});

// Removing an <audio> element from the document pauses it, so the track only
// survives the form turning into the confirmation if its element is not part of
// either view.
describe('the track after signing up', () => {
	it('can still be paused from the confirmation', () => {
		const body = html({ success: true, email: 'a@person.dev' });
		expect(body).toContain('aria-label="Play BIRTH by davis9001"');
		expect(body).toContain('src="/audio/01-birth.mp3"');
	});

	it('plays from an element that signing up does not remove', () => {
		const source = readFileSync(new URL('./+page.svelte', import.meta.url), 'utf8');
		/** @type {string[][]} the block types around each <audio> */
		const found = [];
		/** @param {any} node @param {string[]} blocks */
		const walk = (node, blocks) => {
			if (!node || typeof node !== 'object') return;
			if (node.type === 'RegularElement' && node.name === 'audio') found.push(blocks);
			const inside = /Block$/.test(node.type) ? [...blocks, node.type] : blocks;
			for (const child of Object.values(node)) walk(child, inside);
		};
		walk(parse(source, { modern: true }).fragment, []);
		expect(found).toEqual([[]]);
	});
});

describe('the join buttons', () => {
	/** @param {string | null} code */
	const buttons = (code) => {
		const data = { providers: [{ id: 'discord', label: 'Discord' }], code, join: null, via: null };
		return render(Page, { props: { data: /** @type {any} */ (data) } }).body;
	};

	it('carry the campaign code the visitor arrived with', () => {
		expect(buttons('20261121-d')).toContain('href="/auth/join/discord?t=20261121-d"');
		expect(buttons(null)).toContain('href="/auth/join/discord"');
	});
});

describe('the signup answer for a screen reader', () => {
	it('announces a refusal', () => {
		const body = html({ success: false, error: 'Something broke. Try again.' });
		expect(body).toMatch(/role="alert"[^>]*>Something broke\. Try again\./);
	});

	it('has a confirmation that can take focus', () => {
		const body = html({ success: true, email: 'a@person.dev' });
		expect(body).toMatch(/<p[^>]*tabindex="-1"[^>]*>We'll be in touch\./);
	});
});
