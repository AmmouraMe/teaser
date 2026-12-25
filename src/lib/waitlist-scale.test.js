import { describe, it, expect } from 'vitest';
import { memoryKV } from './kv.test-helper.js';
import { readEntries, deletePerson } from './waitlist.js';
import { signupsByCode } from './codes.js';

/** Cloudflare allows one Worker invocation this many KV operations. */
const KV_OPERATIONS = 1000;

/**
 * A KV namespace that refuses the operation after the last one allowed.
 * @param {number} count  entries to hold
 */
function limitedKV(count) {
	const kv = memoryKV();
	for (let i = 0; i < count; i++) {
		kv.store.set(
			`entry:${String(i).padStart(5, '0')}`,
			JSON.stringify({
				email: `person${i}@ammoura.me`,
				ts: '2026-12-01T00:00:00.000Z',
				client: { pageUrl: 'https://ammoura.me/?t=20261121-d' }
			})
		);
	}
	let used = 0;
	for (const op of /** @type {const} */ (['get', 'put', 'delete', 'list'])) {
		const real = /** @type {any} */ (kv[op]);
		/** @type {any} */ (kv)[op] = async (/** @type {any[]} */ ...args) => {
			if (++used > KV_OPERATIONS) throw new Error('Too many API requests by single Worker invocation.');
			return real(...args);
		};
	}
	return kv;
}

describe('a waitlist past 1,000 entries', () => {
	it.each([0, 1, 100, 101, 2500])('reads all %i entries, in key order', async (count) => {
		const entries = await readEntries(limitedKV(count));
		expect(entries.map((e) => e.email)).toEqual(
			Array.from({ length: count }, (_, i) => `person${i}@ammoura.me`)
		);
	});

	it('can still delete a person', async () => {
		const kv = limitedKV(2500);
		kv.store.set('seen_email:person2400@ammoura.me', '1');
		await deletePerson(kv, 'entry:02400', 'person2400@ammoura.me');
		expect(kv.store.has('entry:02400')).toBe(false);
		expect(kv.store.has('seen_email:person2400@ammoura.me')).toBe(false);
	});

	it('still counts signups per campaign code', async () => {
		const out = await signupsByCode(limitedKV(2500));
		expect(out.get('20261121-d')?.signups).toBe(2500);
	});
});
