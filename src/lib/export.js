/**
 * The waitlist as a CSV file, for sending the launch mail.
 */

/** @typedef {Partial<import('./waitlist.js').WaitlistEntry> & { archived?: boolean }} Row */

const HEADER = ['email', 'joined', 'source', 'account', 'country'];

/**
 * One CSV cell. A spreadsheet runs a cell that starts with = + - @ (or a tab or
 * return) as a formula, and both the email field and a provider's display name
 * are text a stranger chose, so those get a leading apostrophe.
 * @param {unknown} value
 */
export function csvCell(value) {
	let s = String(value ?? '');
	if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
	return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

/**
 * One row per address (any letter case), from its earliest active signup,
 * oldest first. Archived entries and entries without an email are left out.
 * The leading byte-order mark makes Excel read the file as UTF-8.
 * @param {Row[]} entries
 * @returns {string}
 */
export function waitlistCsv(entries) {
	const time = (/** @type {Row} */ e) => Date.parse(e.ts ?? '') || 0;
	const seen = new Set();
	const rows = [HEADER];
	for (const e of [...entries].sort((a, b) => time(a) - time(b))) {
		const email = String(e.email ?? '');
		const key = email.toLowerCase();
		if (e.archived || !email || seen.has(key)) continue;
		seen.add(key);
		rows.push([email, e.ts ?? '', e.source ?? '', e.provider?.username ?? '', e.server?.country ?? '']);
	}
	return '\uFEFF' + rows.map((r) => r.map(csvCell).join(',') + '\r\n').join('');
}
