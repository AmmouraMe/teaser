import { redirect, error } from '@sveltejs/kit';
import { PROVIDERS, exchangeCode, fetchIdentity, STATE_COOKIE } from '$lib/oauth.js';
import {
	saveEntry,
	notifyJoin,
	hasSeenEmail,
	isFakeEmail,
	checkRateLimit,
	recordRateLimit
} from '$lib/waitlist.js';
import { notifySignup } from '$lib/spacebot.js';
import { cleanCode } from '$lib/codes.js';

/**
 * Finish an OAuth waitlist signup.
 *
 * Apple uses response_mode=form_post, so its callback arrives as a POST with
 * the code in the body. Everything else comes back as a GET with query params.
 * Both funnel into the same handler.
 */

/** @type {import('./$types').RequestHandler} */
export async function GET(event) {
	const { url } = event;
	return finish(event, url.searchParams.get('code'), url.searchParams.get('state'), {
		error: url.searchParams.get('error')
	});
}

/** @type {import('./$types').RequestHandler} */
export async function POST(event) {
	const form = await event.request.formData();
	return finish(event, String(form.get('code') ?? ''), String(form.get('state') ?? ''), {
		error: form.get('error') ? String(form.get('error')) : null
	});
}

/**
 * @param {any} event
 * @param {string | null} code
 * @param {string | null} state
 * @param {{ error: string | null }} extra
 */
async function finish({ params, url, platform, cookies, request, getClientAddress }, code, state, extra) {
	const provider = params.provider;
	if (!PROVIDERS.includes(provider)) throw error(404, 'Unknown provider');

	// The start route put `provider:state[:campaign code]` in the cookie.
	const [from, sent, rawCode] = String(cookies.get(STATE_COOKIE) ?? '').split(':');
	const campaign = cleanCode(rawCode);

	// `via` lets the confirmation screen skip the redundant "connect Discord"
	// step for someone who just signed in with Discord. Every other outcome keeps
	// the campaign code, so an email signup from that screen is still counted.
	const back = (/** @type {string} */ status) =>
		redirect(
			303,
			status === 'ok'
				? `/?join=ok&via=${provider}`
				: `/?join=${status}${campaign ? `&t=${campaign}` : ''}`
		);

	// The user declined on the provider's consent screen. Not an error.
	if (extra.error) return back('cancelled');
	if (!code) return back('failed');

	// CSRF: the state cookie must match what came back.
	cookies.delete(STATE_COOKIE, { path: '/' });
	if (!sent || from !== provider || sent !== state) {
		console.warn(`join: state mismatch for ${provider}`);
		return back('failed');
	}

	const env = platform?.env ?? {};
	const redirectUri = `${url.origin}/auth/join/${provider}/callback`;

	// A provider outage, a dropped connection or a malformed reply throws here.
	// The visitor gets the same "failed" screen as a refused exchange, not a 500.
	// (`back` throws a redirect, so it stays outside the try.)
	let tokens;
	let identity;
	try {
		tokens = await exchangeCode(provider, { code, redirectUri, env });
		if (tokens) identity = await fetchIdentity(provider, tokens);
	} catch (err) {
		console.error(`join: ${provider} request threw`, err);
		return back('failed');
	}
	if (!tokens) return back('failed');

	// The provider authenticated them but gave us no email — a GitHub account
	// with nothing verified, or Apple's relay declined. Send them to the email
	// field rather than failing silently. An address the provider itself calls
	// unverified (Discord, Google) is the same case: anyone can type someone
	// else's address into an account, and the waitlist takes only verified ones.
	if (!identity?.email || !identity.verified) return back('noemail');

	// A verified address can still be a throwaway or a placeholder. The email form
	// turns those away; so does this path, back to the email field.
	if (isFakeEmail(identity.email)) return back('noemail');

	/** @type {import('$lib/waitlist.js').WaitlistEntry} */
	const entry = {
		email: identity.email,
		ts: new Date().toISOString(),
		source: provider,
		provider: {
			id: identity.id,
			username: identity.username,
			email: identity.email,
			verified: Boolean(identity.verified)
		},
		server: {
			country: request.headers.get('cf-ipcountry') ?? null,
			userAgent: request.headers.get('user-agent') ?? null
		},
		// Where the email form keeps it, so /admin counts both the same way.
		...(campaign ? { client: { pageUrl: `${url.origin}/?t=${campaign}` } } : {})
	};

	// Same rule as the email form: a repeat signup is a success that writes
	// and posts nothing, so a second click cannot spam the Discord webhook.
	// (`back` throws a redirect, so it must stay outside the try.)
	// The email form also caps accepted signups per address; so does this path, or
	// a script with many verified accounts could spend the 1,000 daily KV writes.
	let ip = request.headers.get('cf-connecting-ip');
	if (!ip) {
		try { ip = getClientAddress(); } catch { /* unavailable */ }
	}
	let repeat = false;
	let limited = false;
	try {
		repeat = await hasSeenEmail(env.WAITLIST, entry.email);
		if (!repeat) {
			const limit = await checkRateLimit(env.WAITLIST, ip);
			limited = limit.limited;
			if (!limited) {
				await saveEntry(env.WAITLIST, entry);
				await recordRateLimit(env.WAITLIST, ip, limit);
			}
		}
	} catch (err) {
		console.error('join: KV write failed', err);
		return back('failed');
	}
	if (limited) return back('failed');
	if (repeat) return back('ok');

	// After the redirect where possible: a slow Discord must not hold the visitor.
	const notified = notifyJoin(env.DISCORD_WEBHOOK_URL, entry);
	if (platform?.context?.waitUntil) platform.context.waitUntil(notified);
	else await notified;

	// Tell SpaceBot too, as the email form does: no name or email. Never breaks the signup.
	const hook = (async () => {
		let total;
		try {
			const n = parseInt((await env.WAITLIST?.get('counter:unique_emails')) || '', 10);
			if (Number.isFinite(n)) total = n;
		} catch { /* omit */ }
		await notifySignup(env.WAITLIST, {
			code: campaign,
			country: entry.server?.country ?? null,
			...(total === undefined ? {} : { total })
		});
	})().catch(() => {});
	if (platform?.context?.waitUntil) platform.context.waitUntil(hook);
	else await hook;

	return back('ok');
}
