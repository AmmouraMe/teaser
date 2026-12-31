import { describe, it, expect } from 'vitest';
import { actions, load } from './+page.server.js';
import { saveEntry } from '$lib/waitlist.js';
import { memoryKV } from '$lib/kv.test-helper.js';

/** @param {Record<string, string>} fields */
function form(fields) {
	const body = new FormData();
	for (const [k, v] of Object.entries(fields)) body.set(k, v);
	return new Request('https://ammoura.me/admin', { method: 'POST', body });
}

const admin = { username: 'davis9001' };

describe('admin load', () => {
	it('sends anonymous visitors to the login', async () => {
		await expect(load(/** @type {any} */ ({ locals: {}, platform: { env: {} } }))).rejects.toMatchObject({
			status: 302,
			location: '/auth/discord'
		});
	});

	it('splits active and archived entries, newest first', async () => {
		const kv = memoryKV();
		kv.store.set('entry:1', JSON.stringify({ email: 'a@x.co', ts: '2026-01-01T00:00:00Z' }));
		kv.store.set('entry:2', JSON.stringify({ email: 'A@x.co', ts: '2026-02-01T00:00:00Z' }));
		kv.store.set('entry:3', JSON.stringify({ email: 'b@x.co', ts: '2026-03-01T00:00:00Z', archived: true }));
		kv.store.set('entry:bad', '{');
		kv.store.set('seen_email:a@x.co', '1');
		const data = await load(/** @type {any} */ ({ locals: { user: admin }, platform: { env: { WAITLIST: kv } } }));
		expect(data.entries.map((/** @type {any} */ e) => e._kvKey)).toEqual(['entry:2', 'entry:1']);
		expect(data.archivedEntries.map((/** @type {any} */ e) => e._kvKey)).toEqual(['entry:3']);
		expect(data.uniqueEmails).toBe(1);
	});

	it('counts Discord accounts from Discord joins and old linked entries only', async () => {
		const kv = memoryKV();
		const ts = '2026-01-01T00:00:00Z';
		kv.store.set('entry:1', JSON.stringify({ ts, source: 'discord', provider: { id: '1' } }));
		kv.store.set('entry:2', JSON.stringify({ ts, discord: { id: '2' } }));
		kv.store.set('entry:3', JSON.stringify({ ts, discord: { id: '1' } }));
		kv.store.set('entry:4', JSON.stringify({ ts, source: 'github', provider: { id: '9' } }));
		const data = await load(/** @type {any} */ ({ locals: { user: admin }, platform: { env: { WAITLIST: kv } } }));
		expect(data.uniqueDiscords).toBe(2);
	});
});

describe('admin archive actions', () => {
	it('refuse anonymous callers', async () => {
		const kv = memoryKV();
		kv.store.set('entry:1', '{}');
		const res = await actions.archive(
			/** @type {any} */ ({ request: form({ kvKey: 'entry:1' }), locals: {}, platform: { env: { WAITLIST: kv } } })
		);
		expect(res).toMatchObject({ status: 401 });
		expect(kv.store.get('entry:1')).toBe('{}');
	});

	// The page shows `form.error`; without it the click looks ignored.
	it.each(['archive', 'unarchive', 'delete'])('%s tells a signed-out admin why', async (name) => {
		const action = actions[/** @type {keyof typeof actions} */ (name)];
		const res = await action(
			/** @type {any} */ ({ request: form({ kvKey: 'entry:1' }), locals: {}, platform: { env: { WAITLIST: memoryKV() } } })
		);
		expect(res).toMatchObject({ status: 401, data: { error: expect.stringContaining('sign-in has ended') } });
	});

	it('archive and unarchive an entry', async () => {
		const kv = memoryKV();
		kv.store.set('entry:1', JSON.stringify({ email: 'a@x.co' }));
		const ev = () => /** @type {any} */ ({ request: form({ kvKey: 'entry:1' }), locals: { user: admin }, platform: { env: { WAITLIST: kv } } });
		await actions.archive(ev());
		expect(JSON.parse(kv.store.get('entry:1') ?? '')).toEqual({ email: 'a@x.co', archived: true });
		await actions.unarchive(ev());
		expect(JSON.parse(kv.store.get('entry:1') ?? '')).toEqual({ email: 'a@x.co' });
	});

	const del = (/** @type {any} */ kv, /** @type {string} */ kvKey, /** @type {any} */ locals = { user: admin }) =>
		actions.delete(/** @type {any} */ ({ request: form({ kvKey }), locals, platform: { env: { WAITLIST: kv } } }));

	it('delete refuses anonymous callers, live entries and other keys', async () => {
		const kv = memoryKV();
		kv.store.set('entry:1', JSON.stringify({ email: 'a@x.co' }));
		kv.store.set('entry:2', JSON.stringify({ email: 'b@x.co', archived: true }));
		kv.store.set('seen_email:a@x.co', '1');
		const before = [...kv.store];
		expect(await del(kv, 'entry:2', {})).toMatchObject({ status: 401 });
		expect(await del(kv, 'entry:1')).toMatchObject({ status: 400 });
		expect(await del(kv, 'seen_email:a@x.co')).toMatchObject({ status: 400 });
		expect(await del(kv, 'entry:9')).toMatchObject({ status: 404 });
		expect([...kv.store]).toEqual(before);
	});

	it('delete removes exactly one person, whatever they signed up with', async () => {
		// Every signup history of up to four, deleting from every row of each.
		const pool = ['a@x.co', 'A@X.co', 'b@x.co', 'aa@x.co'];
		/** @type {string[][]} */
		let layer = [[]];
		const histories = [];
		for (let n = 0; n < 4; n++) {
			layer = layer.flatMap((h) => pool.map((e) => [...h, e]));
			histories.push(...layer);
		}
		for (const emails of histories) {
			for (let pick = 0; pick < emails.length; pick++) {
				const kv = memoryKV();
				for (const e of emails) await saveEntry(kv, { email: e, ts: '2026-01-01T00:00:00Z', source: 'email' });
				const key = [...kv.store.keys()].filter((k) => k.startsWith('entry:'))[pick];
				const entry = JSON.parse(kv.store.get(key) ?? '');
				kv.store.set(key, JSON.stringify({ ...entry, archived: true }));
				const target = entry.email.toLowerCase();
				const others = [...kv.store].filter(
					([k, v]) =>
						k !== 'counter:unique_emails' && k !== `seen_email:${target}` &&
						!(k.startsWith('entry:') && JSON.parse(v).email.toLowerCase() === target)
				);

				expect(await del(kv, key)).toBeUndefined();

				expect([...kv.store].filter(([k]) => k !== 'counter:unique_emails')).toEqual(others);
				expect(kv.store.get('counter:unique_emails')).toBe(
					String(new Set(emails.map((e) => e.toLowerCase())).size - 1)
				);
			}
		}
	});

	it.each(['counter:unique_emails', 'seen_email:a@x.co', 'entry:', ''])('only touch entry keys, not %j', async (kvKey) => {
		const kv = memoryKV();
		kv.store.set('counter:unique_emails', '5');
		kv.store.set('seen_email:a@x.co', '1');
		const res = await actions.archive(
			/** @type {any} */ ({ request: form({ kvKey }), locals: { user: admin }, platform: { env: { WAITLIST: kv } } })
		);
		expect(res).toMatchObject({ status: 400 });
		expect(kv.store.get('counter:unique_emails')).toBe('5');
		expect(kv.store.get('seen_email:a@x.co')).toBe('1');
	});
});
