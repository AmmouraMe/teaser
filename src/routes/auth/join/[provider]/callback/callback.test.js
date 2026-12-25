import { describe, it, expect, vi, afterEach } from 'vitest';
import { memoryKV } from '$lib/kv.test-helper.js';
import { RATE_LIMIT_MAX } from '$lib/waitlist.js';

vi.mock('$lib/oauth.js', async (orig) => ({
	.../** @type {any} */ (await orig()),
	exchangeCode: vi.fn(async () => ({ access_token: 't' })),
	fetchIdentity: vi.fn(async () => ({ id: '1', username: 'sam', email: 'Sam@Person.dev', verified: true }))
}));

const { GET } = await import('./+server.js');

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

/**
 * @param {Record<string, any>} env
 * @param {{ waitUntil: (p: Promise<unknown>) => void }} [context]
 */
async function join(env, context) {
	const cookies = {
		get: () => 'github:abc',
		delete: () => {}
	};
	const event = {
		params: { provider: 'github' },
		url: new URL('https://ammoura.me/auth/join/github/callback?code=c&state=abc'),
		platform: { env, context },
		cookies,
		request: new Request('https://ammoura.me/'),
		getClientAddress: () => '203.0.113.9'
	};
	try {
		await GET(/** @type {any} */ (event));
	} catch (r) {
		return /** @type {any} */ (r).location;
	}
}

describe('OAuth join callback', () => {
	it('stores the first signup and announces it', async () => {
		const f = vi.fn(async () => new Response(null, { status: 204 }));
		vi.stubGlobal('fetch', f);
		const kv = memoryKV();
		expect(await join({ WAITLIST: kv, DISCORD_WEBHOOK_URL: 'https://hook' })).toBe('/?join=ok&via=github');
		expect(kv.store.get('counter:unique_emails')).toBe('1');
		expect(f).toHaveBeenCalledOnce();
	});

	it('redirects without waiting for Discord', async () => {
		vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
		const waitUntil = vi.fn();
		const env = { WAITLIST: memoryKV(), DISCORD_WEBHOOK_URL: 'https://hook' };
		expect(await join(env, { waitUntil })).toBe('/?join=ok&via=github');
		expect(waitUntil).toHaveBeenCalled();
	});

	it('sends the visitor back with "failed" when the provider call throws', async () => {
		const oauth = await import('$lib/oauth.js');
		vi.mocked(oauth.exchangeCode).mockRejectedValueOnce(new Error('network down'));
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const kv = memoryKV();
		expect(await join({ WAITLIST: kv })).toBe('/?join=failed');
		expect(kv.store.size).toBe(0);

		vi.mocked(oauth.fetchIdentity).mockRejectedValueOnce(new SyntaxError('bad json'));
		expect(await join({ WAITLIST: kv })).toBe('/?join=failed');
		expect(kv.store.size).toBe(0);
	});

	it('does not take an email the provider has not verified', async () => {
		const f = vi.fn(async () => new Response(null, { status: 204 }));
		vi.stubGlobal('fetch', f);
		const oauth = await import('$lib/oauth.js');
		vi.mocked(oauth.fetchIdentity).mockResolvedValueOnce({
			id: '2',
			username: 'mallory',
			email: 'victim@person.dev',
			verified: false
		});
		const kv = memoryKV();
		expect(await join({ WAITLIST: kv, DISCORD_WEBHOOK_URL: 'https://hook' })).toBe('/?join=noemail');
		expect(kv.store.size).toBe(0);
		expect(f).not.toHaveBeenCalled();
	});

	it('turns away a fake or disposable address, as the email form does', async () => {
		const f = vi.fn(async () => new Response(null, { status: 204 }));
		vi.stubGlobal('fetch', f);
		const oauth = await import('$lib/oauth.js');
		vi.mocked(oauth.fetchIdentity).mockResolvedValueOnce({
			id: '3',
			username: 'tester',
			email: 'test@person.dev',
			verified: true
		});
		const kv = memoryKV();
		expect(await join({ WAITLIST: kv, DISCORD_WEBHOOK_URL: 'https://hook' })).toBe('/?join=noemail');
		expect(kv.store.size).toBe(0);
		expect(f).not.toHaveBeenCalled();
	});

	it('sends a signup event to SpaceBot with no email, once', async () => {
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
		const env = { WAITLIST: kv };
		expect(await join(env)).toBe('/?join=ok&via=github');
		expect(f).toHaveBeenCalledOnce();
		const body = JSON.parse(/** @type {any} */ (f.mock.calls[0])[1].body);
		expect(body).toMatchObject({ event: 'signup', total: 1 });
		expect(JSON.stringify(body)).not.toMatch(/sam@person/i);
		// A repeat sends nothing.
		await join(env);
		expect(f).toHaveBeenCalledOnce();
	});

	it('stops after the per-address limit, as the email form does', async () => {
		const f = vi.fn(async () => new Response(null, { status: 204 }));
		vi.stubGlobal('fetch', f);
		const oauth = await import('$lib/oauth.js');
		const kv = memoryKV();
		kv.store.set('rl:203.0.113.9', `${RATE_LIMIT_MAX}:${Date.now()}`);
		vi.mocked(oauth.fetchIdentity).mockResolvedValueOnce({
			id: '4',
			username: 'bulk',
			email: 'bulk@person.dev',
			verified: true
		});
		expect(await join({ WAITLIST: kv, DISCORD_WEBHOOK_URL: 'https://hook' })).toBe('/?join=failed');
		expect(kv.store.has('counter:unique_emails')).toBe(false);
		expect(f).not.toHaveBeenCalled();
	});

	it('counts an accepted signup against the per-address limit', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 204 })));
		const kv = memoryKV();
		await join({ WAITLIST: kv });
		expect(kv.store.get('rl:203.0.113.9')).toMatch(/^1:\d+$/);
	});

	it('treats a repeat signup as success without writing or posting', async () => {
		const f = vi.fn(async () => new Response(null, { status: 204 }));
		vi.stubGlobal('fetch', f);
		const kv = memoryKV();
		const env = { WAITLIST: kv, DISCORD_WEBHOOK_URL: 'https://hook' };
		await join(env);
		const before = new Map(kv.store);
		expect(await join(env)).toBe('/?join=ok&via=github');
		expect(kv.store).toEqual(before);
		expect(f).toHaveBeenCalledOnce();
	});
});
