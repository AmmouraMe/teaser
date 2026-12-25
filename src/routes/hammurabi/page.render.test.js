import { describe, it, expect } from 'vitest';
import { render } from 'svelte/server';
import Page from './+page.svelte';

describe('the name page, as the server sends it', () => {
	const body = render(Page).body;

	// The intro holds the page to one screen while it plays. Only a script can
	// let go again, so the server's HTML must not start out held.
	it('can be scrolled without JavaScript', () => {
		const room = body.match(/<div class="room[^"]*"/)?.[0];
		expect(room).toBeDefined();
		expect(room).not.toMatch(/\bheld\b/);
	});
});
