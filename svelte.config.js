import adapter from '@sveltejs/adapter-cloudflare';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	kit: {
		adapter: adapter(),
		// Apple answers a sign-in with a form POST from its own origin, which
		// SvelteKit refuses with a 403 unless the origin is trusted. The join
		// callback still checks its own `state` cookie.
		csrf: { trustedOrigins: ['https://appleid.apple.com'] }
	}
};

export default config;
