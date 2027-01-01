import { describe, it, expect, vi, afterEach } from 'vitest';
import {
	PROVIDERS,
	providerConfig,
	configuredProviders,
	buildAuthorizeUrl,
	decodeJwtPayload,
	exchangeCode,
	fetchIdentity,
	PROVIDER_TIMEOUT_MS
} from './oauth.js';
import svelteConfig from '../../svelte.config.js';

afterEach(() => vi.unstubAllGlobals());

/** @param {Record<string, any>} routes url-prefix → [status, body] */
function stubFetch(routes) {
	const calls = /** @type {Array<[string, any]>} */ ([]);
	vi.stubGlobal(
		'fetch',
		vi.fn(async (/** @type {string} */ url, /** @type {any} */ init) => {
			calls.push([String(url), init]);
			const hit = Object.keys(routes).find((p) => String(url).startsWith(p));
			if (!hit) return new Response('not found', { status: 404 });
			const [status, body] = routes[hit];
			return new Response(JSON.stringify(body), { status });
		})
	);
	return calls;
}

/** @param {object} claims */
function fakeJwt(claims) {
	const enc = (/** @type {object} */ o) =>
		btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
	return `${enc({ alg: 'none' })}.${enc(claims)}.sig`;
}

describe('provider config', () => {
	it('knows every listed provider and nothing else', () => {
		for (const p of PROVIDERS) expect(providerConfig(p)).not.toBeNull();
		expect(providerConfig('myspace')).toBeNull();
		expect(providerConfig('__proto__')).toBeNull();
		expect(providerConfig('toString')).toBeNull();
	});

	it('offers only fully configured providers, in button order', () => {
		expect(configuredProviders(undefined)).toEqual([]);
		const env = {
			GOOGLE_CLIENT_ID: 'g',
			GOOGLE_CLIENT_SECRET: 's',
			GITHUB_CLIENT_ID: 'gh',
			GITHUB_CLIENT_SECRET: 's',
			DISCORD_CLIENT_ID: 'd', // no secret
			APPLE_CLIENT_ID: 'a',
			APPLE_TEAM_ID: 't',
			APPLE_KEY_ID: 'k' // no private key
		};
		expect(configuredProviders(env)).toEqual([
			{ id: 'github', label: 'GitHub' },
			{ id: 'google', label: 'Google' }
		]);
		expect(
			configuredProviders({ ...env, APPLE_PRIVATE_KEY: 'pem' }).map((p) => p.id)
		).toContain('apple');
	});

	it('builds an authorize URL with state, and form_post only for Apple', () => {
		const opts = { clientId: 'cid', redirectUri: 'https://x/cb', state: 'st' };
		const gh = new URL(buildAuthorizeUrl('github', opts));
		expect(gh.origin + gh.pathname).toBe('https://github.com/login/oauth/authorize');
		expect(Object.fromEntries(gh.searchParams)).toEqual({
			client_id: 'cid',
			redirect_uri: 'https://x/cb',
			response_type: 'code',
			scope: 'user:email',
			state: 'st'
		});
		const apple = new URL(buildAuthorizeUrl('apple', opts));
		expect(apple.searchParams.get('response_mode')).toBe('form_post');
	});

	// A form_post callback is a cross-site POST: SvelteKit answers it with a 403
	// before the route runs unless the provider's origin is trusted. Calling the
	// handler directly, as the callback tests do, never meets that check.
	it('trusts the origin of every provider that posts its answer back', () => {
		const opts = { clientId: 'cid', redirectUri: 'https://x/cb', state: 'st' };
		const posting = PROVIDERS.map((p) => new URL(buildAuthorizeUrl(p, opts))).filter(
			(u) => u.searchParams.get('response_mode') === 'form_post'
		);
		expect(posting.length).toBeGreaterThan(0);
		for (const u of posting) expect(svelteConfig.kit?.csrf?.trustedOrigins).toContain(u.origin);
	});
});

describe('decodeJwtPayload', () => {
	it('reads a base64url payload', () => {
		expect(decodeJwtPayload(fakeJwt({ sub: '1', email: 'a@b.co' }))).toEqual({
			sub: '1',
			email: 'a@b.co'
		});
	});
	it('returns null on garbage', () => {
		expect(decodeJwtPayload('')).toBeNull();
		expect(decodeJwtPayload('a.%%%.c')).toBeNull();
	});
});

describe('exchangeCode', () => {
	it('posts the code with the static secret', async () => {
		const calls = stubFetch({ 'https://github.com/login/oauth/access_token': [200, { access_token: 't' }] });
		const tokens = await exchangeCode('github', {
			code: 'c',
			redirectUri: 'https://x/cb',
			env: { GITHUB_CLIENT_ID: 'id', GITHUB_CLIENT_SECRET: 'sec' }
		});
		expect(tokens).toEqual({ access_token: 't' });
		const body = new URLSearchParams(calls[0][1].body);
		expect(body.get('client_secret')).toBe('sec');
		expect(body.get('code')).toBe('c');
		expect(body.get('grant_type')).toBe('authorization_code');
	});

	it('returns null when the provider refuses', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		stubFetch({ 'https://github.com': [400, { error: 'bad_verification_code' }] });
		expect(
			await exchangeCode('github', { code: 'c', redirectUri: 'r', env: {} })
		).toBeNull();
	});

	it('mints an ES256 client secret for Apple', async () => {
		const { privateKey } = await crypto.subtle.generateKey(
			{ name: 'ECDSA', namedCurve: 'P-256' },
			true,
			['sign', 'verify']
		);
		const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', privateKey));
		const pem = `-----BEGIN PRIVATE KEY-----\\n${btoa(String.fromCharCode(...pkcs8))}\\n-----END PRIVATE KEY-----`;
		const calls = stubFetch({ 'https://appleid.apple.com/auth/token': [200, { id_token: 'x' }] });
		await exchangeCode('apple', {
			code: 'c',
			redirectUri: 'r',
			env: { APPLE_CLIENT_ID: 'svc', APPLE_TEAM_ID: 'team', APPLE_KEY_ID: 'kid', APPLE_PRIVATE_KEY: pem }
		});
		const secret = new URLSearchParams(calls[0][1].body).get('client_secret') ?? '';
		const [h, , sig] = secret.split('.');
		expect(decodeJwtPayload(`x.${h}.y`)).toEqual({ alg: 'ES256', kid: 'kid' });
		expect(decodeJwtPayload(secret)).toMatchObject({
			iss: 'team',
			sub: 'svc',
			aud: 'https://appleid.apple.com'
		});
		expect(sig.length).toBeGreaterThan(80); // raw r||s, 64 bytes
	});
});

describe('a provider that never answers', () => {
	afterEach(() => vi.restoreAllMocks());

	// Answers nothing and only settles when the request is aborted.
	function hang() {
		const f = vi.fn(
			(/** @type {string} */ _url, /** @type {RequestInit} */ init) =>
				new Promise((_, reject) => {
					init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
				})
		);
		vi.stubGlobal('fetch', f);
		return f;
	}

	function shortTimeout() {
		const real = AbortSignal.timeout.bind(AbortSignal);
		return vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => real(5));
	}

	it('is given up on by the token exchange', async () => {
		const timeout = shortTimeout();
		hang();
		await expect(
			exchangeCode('github', { code: 'c', redirectUri: 'r', env: {} })
		).rejects.toMatchObject({ name: 'TimeoutError' });
		expect(timeout).toHaveBeenCalledWith(PROVIDER_TIMEOUT_MS);
	});

	it.each(['github', 'discord', 'google', 'facebook'])('is given up on by %s', async (p) => {
		shortTimeout();
		hang();
		await expect(fetchIdentity(p, { access_token: 't' })).rejects.toMatchObject({
			name: 'TimeoutError'
		});
	});

	it('is given up on at the GitHub email list too', async () => {
		shortTimeout();
		const f = hang();
		f.mockImplementationOnce(async () => new Response(JSON.stringify({ id: 7, login: 'octo' })));
		await expect(fetchIdentity('github', { access_token: 't' })).rejects.toMatchObject({
			name: 'TimeoutError'
		});
		expect(f).toHaveBeenCalledTimes(2);
	});
});

// A provider fault is not "your account has no verified email": the callback says
// "failed" for a throw or a null exchange, and "noemail" only for a null identity.
describe('a provider that answers with an error', () => {
	afterEach(() => vi.restoreAllMocks());

	const exchange = () => exchangeCode('github', { code: 'c', redirectUri: 'r', env: {} });

	it('is a failed exchange when GitHub refuses with a 200', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		stubFetch({ 'https://github.com': [200, { error: 'bad_verification_code' }] });
		expect(await exchange()).toBeNull();
	});

	it('still reads as no email when GitHub says the address is unverified', async () => {
		const calls = stubFetch({ 'https://github.com': [200, { error: 'unverified_user_email' }] });
		const tokens = await exchange();
		expect(await fetchIdentity('github', tokens)).toBeNull();
		expect(calls.length).toBe(1);
	});

	it.each([
		['github', 'https://api.github.com/user'],
		['discord', 'https://discord.com/api/users/@me'],
		['google', 'https://openidconnect.googleapis.com'],
		['facebook', 'https://graph.facebook.com']
	])('throws when the %s profile request fails', async (p, url) => {
		for (const status of [401, 429, 503]) {
			stubFetch({ [url]: [status, {}] });
			await expect(fetchIdentity(p, { access_token: 't' })).rejects.toThrow(String(status));
		}
	});

	it('throws when the GitHub email list fails', async () => {
		stubFetch({
			'https://api.github.com/user/emails': [503, {}],
			'https://api.github.com/user': [200, { id: 7, login: 'octo' }]
		});
		await expect(fetchIdentity('github', { access_token: 't' })).rejects.toThrow('503');
	});
});

describe('fetchIdentity', () => {
	it('github: prefers the primary verified email', async () => {
		stubFetch({
			'https://api.github.com/user/emails': [
				200,
				[
					{ email: 'old@x.co', primary: false, verified: true },
					{ email: 'main@x.co', primary: true, verified: true }
				]
			],
			'https://api.github.com/user': [200, { id: 7, login: 'octo' }]
		});
		expect(await fetchIdentity('github', { access_token: 't' })).toEqual({
			id: '7',
			username: 'octo',
			email: 'main@x.co',
			verified: true
		});
	});

	it('github: no verified email means no identity', async () => {
		stubFetch({
			'https://api.github.com/user/emails': [200, [{ email: 'a@x.co', primary: true, verified: false }]],
			'https://api.github.com/user': [200, { id: 7, login: 'octo' }]
		});
		expect(await fetchIdentity('github', { access_token: 't' })).toBeNull();
	});

	it('discord: carries the verified flag through', async () => {
		stubFetch({
			'https://discord.com/api/users/@me': [200, { id: '1', username: 'u', email: 'u@x.co', verified: false }]
		});
		expect(await fetchIdentity('discord', { access_token: 't' })).toEqual({
			id: '1',
			username: 'u',
			email: 'u@x.co',
			verified: false
		});
	});

	it('google and facebook: missing email is null', async () => {
		stubFetch({
			'https://openidconnect.googleapis.com': [200, { sub: '1' }],
			'https://graph.facebook.com': [200, { id: '1', name: 'n' }]
		});
		expect(await fetchIdentity('google', { access_token: 't' })).toBeNull();
		expect(await fetchIdentity('facebook', { access_token: 't' })).toBeNull();
	});

	it('apple: reads the id_token claims', async () => {
		const id_token = fakeJwt({ sub: 's', email: 'r@privaterelay.appleid.com', email_verified: 'true' });
		expect(await fetchIdentity('apple', { id_token })).toEqual({
			id: 's',
			username: 'r@privaterelay.appleid.com',
			email: 'r@privaterelay.appleid.com',
			verified: true
		});
	});

	it('unknown provider is null', async () => {
		expect(await fetchIdentity('myspace', {})).toBeNull();
	});
});
