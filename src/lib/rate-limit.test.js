import { describe, it, expect } from 'vitest';
import { rateLimitKey, checkRateLimit, recordRateLimit, RATE_LIMIT_MAX } from './waitlist.js';
import { memoryKV } from './kv.test-helper.js';

/** Seeded, so a failure repeats. */
function random(seed) {
	return () => {
		seed = (seed * 48271) % 2147483647;
		return seed / 2147483647;
	};
}
const rand = random(20261228);
// Zeros often, so `::` compression lands in many places.
const group = () => (rand() < 0.4 ? 0 : Math.floor(rand() * 0x10000));
const groups = (n) => Array.from({ length: n }, group);
const full = (g) => g.map((x) => x.toString(16).padStart(4, '0').toUpperCase()).join(':');
const short = (g) => new URL(`http://[${full(g)}]`).hostname.slice(1, -1);
/** A global unicast prefix, so no case is an IPv4-mapped address. */
const prefix = () => [0x2001, ...groups(3)];

describe('rateLimitKey', () => {
	it('gives every address of one /64 the same key, however it is written', () => {
		for (let i = 0; i < 500; i++) {
			const p = prefix();
			const a = [...p, ...groups(4)];
			const b = [...p, ...groups(4)];
			const key = rateLimitKey(full(a));
			for (const other of [short(a), full(b), short(b), `${short(b)}%eth0`]) {
				expect(rateLimitKey(other), `${full(a)} and ${other}`).toBe(key);
			}
		}
	});

	it('gives different /64s different keys', () => {
		for (let i = 0; i < 500; i++) {
			const p = prefix();
			const q = [...p];
			const at = 1 + Math.floor(rand() * 3);
			q[at] = (q[at] + 1 + Math.floor(rand() * 0xfffe)) % 0x10000;
			const host = groups(4);
			expect(rateLimitKey(full([...p, ...host]))).not.toBe(rateLimitKey(full([...q, ...host])));
		}
	});

	it('counts IPv4, mapped IPv4 and unreadable values as they are', () => {
		for (let i = 0; i < 200; i++) {
			const v4 = Array.from({ length: 4 }, () => Math.floor(rand() * 256)).join('.');
			expect(rateLimitKey(v4)).toBe(`rl:${v4}`);
			expect(rateLimitKey(`::ffff:${v4}`)).toBe(`rl:${v4}`);
		}
		for (const odd of ['203.0.113.9, 10.0.0.1', '203.0.113.9:443', '2001:db8::1, 10.0.0.1', '2001:db8::1]:80', '2001:db8::1]/x', 'x:y']) {
			expect(rateLimitKey(odd)).toBe(`rl:${odd}`);
		}
	});

	it('limits a caller that takes a new address from its /64 for every signup', async () => {
		const kv = memoryKV();
		for (let i = 1; i <= RATE_LIMIT_MAX; i++) {
			const ip = `2001:db8:1:2::${i}`;
			const state = await checkRateLimit(kv, ip);
			expect(state.limited).toBe(false);
			await recordRateLimit(kv, ip, state);
		}
		expect((await checkRateLimit(kv, '2001:db8:1:2:ffff::1')).limited).toBe(true);
		expect((await checkRateLimit(kv, '2001:db8:1:3::1')).limited).toBe(false);
	});
});
