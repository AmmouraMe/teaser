import { describe, it, expect } from 'vitest';
import { render } from 'svelte/server';
import Page from './+page.svelte';
import { CODE_KEEP_DAYS } from '$lib/codes.js';

describe('privacy page', () => {
	const body = render(Page).body;

	it('says that campaign link visits are counted', () => {
		expect(body).toContain('Visits through a campaign link');
	});

	it('states how long the visit records are really kept', () => {
		expect(body).toContain(`${CODE_KEEP_DAYS} days`);
	});
});
