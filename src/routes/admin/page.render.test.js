import { describe, it, expect } from 'vitest';
import { render } from 'svelte/server';
import Page from './+page.svelte';
import { parseClientData } from '$lib/waitlist.js';

/** @param {Record<string, any>[]} entries */
function html(entries) {
	const data = { entries, archivedEntries: [], user: { username: 'davis9001' }, uniqueEmails: 0, uniqueDiscords: 0 };
	return render(Page, { props: { data: /** @type {any} */ (data) } }).body;
}

const ts = '2026-01-01T00:00:00Z';

describe('admin waitlist table', () => {
	it('says how each person joined', () => {
		const body = html([
			{ ts, email: 'a@x.co', source: 'email' },
			{ ts, email: 'b@x.co', source: 'github', provider: { id: '1', username: 'octo' } }
		]);
		expect(body).toContain('Joined Via');
		expect(body).toContain('Email form');
		expect(body).toContain('GitHub · octo');
	});

	// `client` is whatever the visitor's browser posted, so it can hold any JSON.
	// An object with no usable toString throws when printed, which took the whole
	// page down and left no way to archive the entry.
	it('still lists everyone when a visitor posted a platform that is not text', () => {
		const posted = parseClientData('{"platform":{"toString":null,"valueOf":null}}');
		const body = html([
			{ ts, email: 'bad@x.co', client: posted, server: { secChUaPlatform: '"Linux"' } },
			{ ts, email: 'good@x.co', client: { platform: 'MacIntel' } }
		]);
		expect(body).toContain('bad@x.co');
		expect(body).toContain('good@x.co');
		expect(body).toContain('MacIntel');
		expect(body).toContain('>"Linux"<');
	});

	it('writes to the signup address only, even when it carries mail headers', () => {
		const body = html([{ ts, email: 'x?bcc=spy%40evil.com&body=hi@gmail.com' }]);
		const href = /href="(mailto:[^"]*)"/.exec(body)?.[1] ?? '';
		expect(new URL(href.replaceAll('&amp;', '&')).search).toBe('');
	});

	// The row opens on a click; without a button a keyboard cannot reach it.
	it('gives every row a button that opens its details', () => {
		const body = html([
			{ ts, email: 'a@x.co' },
			{ ts, email: 'b@x.co' }
		]);
		const buttons = body.match(/<button[^>]*aria-expanded="false"[^>]*>/g) ?? [];
		expect(buttons).toHaveLength(2);
		expect(buttons[0]).toContain('type="button"');
		expect(buttons[0]).toContain('aria-label="Details for a@x.co"');
	});

	it('offers no permanent delete on the live list', () => {
		expect(html([{ ts, email: 'a@x.co' }])).not.toContain('?/delete');
	});

	it('hides the old form columns unless an entry has them', () => {
		const now = html([{ ts, email: 'a@x.co', source: 'email' }]);
		expect(now).not.toContain('>Name<');
		expect(now).not.toContain('Stopping Them');

		const old = html([{ ts, email: 'a@x.co', name: 'Ada', insecurity: 'time' }]);
		expect(old).toContain('>Name<');
		expect(old).toContain('Stopping Them');
		expect(old).toContain('Ada');
	});
});
