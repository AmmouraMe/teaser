import { describe, it, expect } from 'vitest';
import { render } from 'svelte/server';
import Page from './+page.svelte';
import { CODE_KEEP_DAYS } from '$lib/codes.js';
import { RATE_LIMIT_WINDOW } from '$lib/waitlist.js';

describe('privacy page', () => {
	const body = render(Page).body;

	it('says that campaign link visits are counted', () => {
		expect(body).toContain('Visits through a campaign link');
	});

	it('states how long the visit records are really kept', () => {
		expect(body).toContain(`${CODE_KEEP_DAYS} days`);
	});

	// The page's words with the markup and line breaks taken out.
	const text = body.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ');

	it('says what a sign-in provider join records about the browser', () => {
		expect(text).toContain('we record your country and your browser’s user agent');
	});

	it('says how long a signup keeps the address for the rate limit', () => {
		expect(RATE_LIMIT_WINDOW).toBe(3600);
		expect(text).toContain('keep your IP address (for IPv6, its network prefix) for up to one hour');
		expect(text).toContain('Signup limit records — no more than one hour.');
	});
});
