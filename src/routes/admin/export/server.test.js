import { describe, it, expect } from 'vitest';
import { GET } from './+server.js';
import { memoryKV } from '$lib/kv.test-helper.js';

/** @param {any} locals @param {any} env */
const get = (locals, env) => GET(/** @type {any} */ ({ locals, platform: { env } }));
const admin = { user: { username: 'davis9001' } };

describe('GET /admin/export', () => {
	it('sends anonymous callers to the login', async () => {
		const kv = memoryKV();
		kv.store.set('entry:1', JSON.stringify({ email: 'a@x.co' }));
		await expect(get({}, { WAITLIST: kv })).rejects.toMatchObject({ status: 302, location: '/auth/discord' });
	});

	it('downloads the active entries as CSV', async () => {
		const kv = memoryKV();
		kv.store.set('entry:1', JSON.stringify({ email: 'a@x.co', ts: '2026-01-01T00:00:00Z', source: 'email' }));
		kv.store.set('entry:2', JSON.stringify({ email: 'b@x.co', ts: '2026-02-01T00:00:00Z', archived: true }));
		kv.store.set('entry:bad', '{');
		kv.store.set('seen_email:a@x.co', '1');

		const res = await get(admin, { WAITLIST: kv });
		expect(res.headers.get('content-type')).toContain('text/csv');
		expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="ammoura-waitlist-\d{4}-\d{2}-\d{2}\.csv"$/);
		const text = await res.text();
		expect(text).toContain('a@x.co,2026-01-01T00:00:00Z,email,,');
		expect(text).not.toContain('b@x.co');
	});

	it('fails loudly without KV instead of sending an empty list', async () => {
		expect((await get(admin, {})).status).toBe(500);
	});
});
