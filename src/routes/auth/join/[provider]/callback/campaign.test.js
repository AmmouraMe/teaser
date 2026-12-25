import { describe, it, expect, vi, afterEach } from 'vitest';
import { memoryKV } from '$lib/kv.test-helper.js';
import { signupsByCode } from '$lib/codes.js';

vi.mock('$lib/oauth.js', async (orig) => ({
	.../** @type {any} */ (await orig()),
	exchangeCode: vi.fn(async () => ({ access_token: 't' })),
	fetchIdentity: vi.fn(async () => ({ id: '1', username: 'sam', email: 'sam@person.dev', verified: true }))
}));

const { GET: start } = await import('../+server.js');
const { GET: callback } = await import('./+server.js');

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

/** A cookie jar both routes share, as one browser would. */
function jar() {
	const store = new Map();
	return {
		get: (/** @type {string} */ k) => store.get(k),
		set: (/** @type {string} */ k, /** @type {string} */ v) => store.set(k, v),
		delete: (/** @type {string} */ k) => store.delete(k)
	};
}

/** @param {Function} route @param {any} event */
async function location(route, event) {
	try {
		await route(event);
	} catch (r) {
		return /** @type {any} */ (r).location;
	}
}

/**
 * Press the join button and come back from the provider.
 * @param {string} query  what the button's link carries
 * @param {Record<string, any>} env
 * @param {string} [extra]  what the provider adds to the callback
 */
async function roundTrip(query, env, extra = 'code=c') {
	const cookies = jar();
	const params = { provider: 'github' };
	const platform = { env: { GITHUB_CLIENT_ID: 'id', ...env } };
	const away = await location(start, {
		params,
		url: new URL(`https://ammoura.me/auth/join/github${query}`),
		platform,
		cookies
	});
	const state = new URL(away).searchParams.get('state');
	return location(callback, {
		params,
		url: new URL(`https://ammoura.me/auth/join/github/callback?state=${state}&${extra}`),
		platform,
		cookies,
		request: new Request('https://ammoura.me/'),
		getClientAddress: () => '203.0.113.9'
	});
}

describe('campaign code through a provider join', () => {
	it('counts the signup for the code and tells SpaceBot', async () => {
		const f = vi.fn(async () => new Response(null, { status: 200 }));
		vi.stubGlobal('fetch', f);
		const kv = memoryKV();
		kv.store.set(
			'config:spacebot',
			JSON.stringify({
				url: 'https://sb.example/api/hooks/abc',
				secret: 'sbw_1234',
				enabled: true,
				events: { signup: true, test: true }
			})
		);
		expect(await roundTrip('?t=20261121-d', { WAITLIST: kv })).toBe('/?join=ok&via=github');
		expect((await signupsByCode(kv)).get('20261121-d')?.signups).toBe(1);
		const body = JSON.parse(/** @type {any} */ (f.mock.calls[0])[1].body);
		expect(body.code).toBe('20261121-d');
	});

	it('stores no code without one, or with a malformed one', async () => {
		for (const query of ['', '?t=hello', '?t=20261121-d%3Ax']) {
			const kv = memoryKV();
			expect(await roundTrip(query, { WAITLIST: kv })).toBe('/?join=ok&via=github');
			expect((await signupsByCode(kv)).size).toBe(0);
		}
	});

	it('keeps the code when the visitor cancels, so the email form still has it', async () => {
		const to = await roundTrip('?t=20261121-d', { WAITLIST: memoryKV() }, 'error=access_denied');
		expect(to).toBe('/?join=cancelled&t=20261121-d');
	});
});
