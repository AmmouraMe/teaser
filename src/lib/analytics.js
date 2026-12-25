/**
 * The admin pages show the waitlist and hold a session cookie that scripts can
 * read, so no third-party script may load there. `app.html` marks its analytics
 * tags with these two comments; the server takes the block out for /admin.
 */
const BLOCK = /<!-- analytics:start -->[\s\S]*?<!-- analytics:end -->/;

/** @param {string} html */
export function stripAnalytics(html) {
	return html.replace(BLOCK, '');
}
