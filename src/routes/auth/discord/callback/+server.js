import { redirect, error } from '@sveltejs/kit';
import { createSession, COOKIE_NAME, ADMIN_STATE_COOKIE } from '$lib/auth.js';
import { PROVIDER_TIMEOUT_MS } from '$lib/oauth.js';

const ALLOWED_USER = 'davis9001';

/** @type {import('./$types').RequestHandler} */
export async function GET({ url, platform, cookies }) {
	const code = url.searchParams.get('code');
	// Cancel on Discord's consent screen comes back with `error` and no code.
	// Not to /admin, which would send them straight to Discord again.
	if (!code && url.searchParams.has('error')) redirect(302, '/');
	if (!code) throw error(400, 'Missing authorization code');

	const state = url.searchParams.get('state');
	const expected = cookies.get(ADMIN_STATE_COOKIE);
	cookies.delete(ADMIN_STATE_COOKIE, { path: '/auth/discord' });
	if (!state || !expected || state !== expected) {
		throw error(400, 'Sign-in expired or was not started here. Try again.');
	}

	const clientId = platform?.env?.DISCORD_CLIENT_ID;
	const clientSecret = platform?.env?.DISCORD_CLIENT_SECRET;
	if (!clientId || !clientSecret) {
		throw error(500, 'Discord OAuth not configured');
	}

	const redirectUri = `${url.origin}/auth/discord/callback`;

	// Exchange authorization code for access token
	const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
		method: 'POST',
		signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
		headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({
			client_id: clientId,
			client_secret: clientSecret,
			grant_type: 'authorization_code',
			code,
			redirect_uri: redirectUri
		})
	});

	if (!tokenRes.ok) {
		console.error('Discord token exchange failed:', tokenRes.status, await tokenRes.text());
		throw error(401, 'Failed to authenticate with Discord');
	}

	const tokenData = await tokenRes.json();

	// Fetch the authenticated user's profile
	const userRes = await fetch('https://discord.com/api/users/@me', {
		headers: { Authorization: `Bearer ${tokenData.access_token}` },
		signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS)
	});

	if (!userRes.ok) {
		throw error(401, 'Failed to fetch Discord user');
	}

	const user = await userRes.json();

	// Only allow the designated admin
	if (user.username !== ALLOWED_USER) {
		throw error(403, `Access denied. You are not ${ALLOWED_USER}.`);
	}

	// Not httpOnly, on purpose: +layout.svelte and admin/+page.svelte copy the
	// value to localStorage and write it back whenever the cookie is missing.
	// That means script on this origin can read the session; see CLAUDE.md
	// before changing either side.
	const session = await createSession(user.username, clientSecret);
	cookies.set(COOKIE_NAME, session, {
		path: '/',
		httpOnly: false,
		secure: url.protocol === 'https:',
		sameSite: 'lax',
		maxAge: 7 * 24 * 60 * 60 // 7 days
	});

	redirect(302, '/admin');
}
