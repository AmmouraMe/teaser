import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { handle } from './hooks.server.js';
import { createSession, COOKIE_NAME } from '$lib/auth.js';

const SECRET = 'secret';

/**
 * @param {string} path
 * @param {string | undefined} cookie
 * @param {string} [type]
 * @param {Response} [resolved]
 */
async function run(path, cookie, type = 'text/html', resolved = new Response('ok', { headers: { 'content-type': type } })) {
	const event = /** @type {any} */ ({
		url: new URL(`https://ammoura.me${path}`),
		route: { id: null },
		cookies: { get: (/** @type {string} */ n) => (n === COOKIE_NAME ? cookie : undefined) },
		platform: { env: { DISCORD_CLIENT_SECRET: SECRET } },
		locals: {}
	});
	const response = await handle({
		event,
		resolve: async () => resolved
	});
	return { event, response };
}

describe('hooks handle', () => {
	it('populates locals.user from a valid admin cookie only', async () => {
		const good = await createSession('davis9001', SECRET);
		expect((await run('/', good)).event.locals.user).toEqual({ username: 'davis9001' });
		expect((await run('/', 'forged.sig')).event.locals.user).toBeUndefined();
		expect((await run('/', undefined)).event.locals.user).toBeUndefined();
	});

	it('stops HTML being cached and sets nosniff', async () => {
		const { response } = await run('/', undefined);
		expect(response.headers.get('cache-control')).toBe('no-cache, no-store, must-revalidate');
		expect(response.headers.get('x-content-type-options')).toBe('nosniff');
		expect(response.headers.get('x-frame-options')).toBeNull();
	});

	it('leaves non-HTML caching alone', async () => {
		const { response } = await run('/sitemap.xml', undefined, 'application/xml');
		expect(response.headers.get('cache-control')).toBeNull();
	});

	it('refuses to let /admin be framed', async () => {
		for (const path of ['/admin', '/admin/x']) {
			const { response } = await run(path, undefined);
			expect(response.headers.get('x-frame-options')).toBe('DENY');
			expect(response.headers.get('content-security-policy')).toBe("frame-ancestors 'none'");
		}
		expect((await run('/administrator', undefined)).response.headers.get('x-frame-options')).toBeNull();
	});
});

describe('analytics on admin pages', () => {
	const template = readFileSync(new URL('./app.html', import.meta.url), 'utf8');

	/** The page the hook would send for this request, built from the real app.html. */
	async function render(/** @type {string} */ path, /** @type {string | null} */ routeId) {
		const response = await handle({
			event: /** @type {any} */ ({
				url: new URL(`https://ammoura.me${path}`),
				route: { id: routeId },
				cookies: { get: () => undefined },
				locals: {}
			}),
			resolve: async (_event, opts) => {
				const html = await opts?.transformPageChunk?.({ html: template, done: true });
				return new Response(html ?? template, { headers: { 'content-type': 'text/html' } });
			}
		});
		return { response, html: await response.text() };
	}

	it.each([
		['/admin', '/admin'],
		['/admin/traffic', '/admin/traffic'],
		['/admin/nothing-here', null],
		['/%61dmin', '/admin']
	])('sends no analytics script to %s', async (path, routeId) => {
		const { response, html } = await render(path, routeId);
		expect(html).not.toMatch(/googletagmanager|gtag\(|dataLayer/);
		expect(html).not.toMatch(/<script[^>]+src=/);
		// Only the analytics block goes: the theme script and the app stay.
		expect(html).toContain('ammoura-theme');
		expect(html).toContain('%sveltekit.body%');
		expect(response.headers.get('x-frame-options')).toBe('DENY');
	});

	it.each([
		['/', '/'],
		['/privacy', '/(legal)/privacy'],
		['/administrator', null]
	])('keeps analytics on %s', async (path, routeId) => {
		expect((await render(path, routeId)).html).toContain('googletagmanager.com/gtag/js');
	});
});

describe('response header regressions', () => {
	it('preserves existing CSP directives while denying admin framing', async () => {
		const resolved = new Response('ok', { headers: {
			'content-security-policy': "default-src 'self'; script-src 'nonce-test'; frame-ancestors 'self'"
		} });
		const { response } = await run('/admin', undefined, undefined, resolved);
		expect(response.headers.get('content-security-policy')).toBe(
			"default-src 'self'; script-src 'nonce-test'; frame-ancestors 'self', frame-ancestors 'none'"
		);
		expect(await response.text()).toBe('ok');
	});

	it.each(['/admin', '/auth/discord'])('hardens immutable redirects from %s', async (path) => {
		const resolved = Response.redirect('https://ammoura.me/', 302);
		const { response } = await run(path, undefined, undefined, resolved);
		expect(response.status).toBe(302);
		expect(response.headers.get('location')).toBe('https://ammoura.me/');
		expect(response.headers.get('x-content-type-options')).toBe('nosniff');
		expect(response.headers.get('cache-control')).toContain('no-store');
	});
});
