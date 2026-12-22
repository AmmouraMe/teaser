import { describe, it, expect } from 'vitest';
import { render } from 'svelte/server';
import Page from './+page.svelte';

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
