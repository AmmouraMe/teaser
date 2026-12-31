/**
 * Waitlist storage, shared by the email form and every OAuth join route.
 *
 * Both paths must write the same shape or /admin stops being able to read the
 * list. Keys:
 *   entry:<uid>             one submission
 *   seen_email:<email>      dedupe marker
 *   counter:unique_emails   running count of distinct emails
 */

/**
 * @typedef {object} WaitlistEntry
 * @property {string} email
 * @property {string} ts
 * @property {string} source          'email' or the provider id
 * @property {string} [name]
 * @property {string} [insecurity]
 * @property {object} [provider]      { id, username, email, verified }
 * @property {Record<string, any>} [server]
 * @property {Record<string, any>} [client]
 */

/**
 * Persist an entry. Returns whether this email had been seen before.
 *
 * A duplicate is still written — repeat signups are history, not errors — but
 * the unique counter only moves the first time.
 *
 * Throws only if the entry itself cannot be written. The marker and the counter
 * are bookkeeping: KV takes one write a second per key, so two signups in the
 * same second can be refused the counter, and that must not fail a signup that
 * is already stored.
 *
 * @param {any} kv
 * @param {WaitlistEntry} entry
 * @returns {Promise<{ stored: boolean; duplicate: boolean }>}
 */
export async function saveEntry(kv, entry) {
	if (!kv) {
		console.warn('WAITLIST KV namespace not available (local dev?)');
		return { stored: false, duplicate: false };
	}

	const uid = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
	await kv.put(`entry:${uid}`, JSON.stringify(entry));

	const emailKey = `seen_email:${entry.email.toLowerCase()}`;
	let alreadySeen;
	try {
		alreadySeen = await kv.get(emailKey);
		if (!alreadySeen) {
			await kv.put(emailKey, '1');
			const current = parseInt((await kv.get('counter:unique_emails')) || '0', 10);
			await kv.put('counter:unique_emails', String(current + 1));
		}
	} catch (err) {
		console.error('waitlist: entry saved, bookkeeping failed', err);
	}

	return { stored: true, duplicate: Boolean(alreadySeen) };
}

/** The most keys KV takes in one bulk read. */
const BULK_READ = 100;

/**
 * Every `entry:` key and its raw value, in key order. Read in bulk: one Worker
 * invocation gets 1,000 KV operations and a bulk read counts as one, so a read
 * per entry stops working near 1,000 signups.
 *
 * @param {any} kv
 * @returns {AsyncGenerator<[string, string | null]>}
 */
export async function* entryValues(kv) {
	let cursor;
	do {
		const list = await kv.list({ prefix: 'entry:', cursor });
		for (let i = 0; i < list.keys.length; i += BULK_READ) {
			const names = list.keys.slice(i, i + BULK_READ).map((/** @type {any} */ k) => k.name);
			const values = await kv.get(names);
			for (const name of names) yield [name, values.get(name) ?? null];
		}
		cursor = list.list_complete ? undefined : list.cursor;
	} while (cursor);
}

/**
 * Every stored entry, in key order, with its KV key as `_kvKey`. Malformed
 * values are skipped.
 *
 * @param {any} kv
 * @returns {Promise<Array<any>>}
 */
export async function readEntries(kv) {
	const entries = [];
	if (!kv) return entries;
	for await (const [name, value] of entryValues(kv)) {
		if (!value) continue;
		try {
			const parsed = JSON.parse(value);
			parsed._kvKey = name;
			entries.push(parsed);
		} catch {
			// skip malformed entries
		}
	}
	return entries;
}

/**
 * Has this email already been recorded? One KV read, no writes.
 * @param {any} kv
 * @param {string} email
 */
export async function hasSeenEmail(kv, email) {
	if (!kv) return false;
	return Boolean(await kv.get(`seen_email:${email.toLowerCase()}`));
}

/**
 * Remove everything stored about one person, for a deletion request: every
 * entry with their email (any letter case), the dedupe marker (its key is the
 * address itself) and their place in the unique counter. `entryKey` is removed
 * last, so a run that fails part way can be repeated from the same row.
 *
 * @param {any} kv
 * @param {string} entryKey  an `entry:` key belonging to the person
 * @param {string | undefined} email
 */
export async function deletePerson(kv, entryKey, email) {
	const target = email?.toLowerCase();
	if (target) {
		for await (const [name, value] of entryValues(kv)) {
			if (name === entryKey) continue;
			let other;
			try {
				other = JSON.parse(value || 'null');
			} catch {
				continue; // malformed: no email to match
			}
			if (String(other?.email ?? '').toLowerCase() === target) await kv.delete(name);
		}

		const marker = `seen_email:${target}`;
		if (await kv.get(marker)) {
			await kv.delete(marker);
			const current = parseInt((await kv.get('counter:unique_emails')) || '0', 10);
			await kv.put('counter:unique_emails', String(Math.max(0, current - 1)));
		}
	}
	await kv.delete(entryKey);
}

// ── Per-IP rate limit ────────────────────────────────────────────────────────

/** Accepted signups allowed per address in one window. */
export const RATE_LIMIT_MAX = 5;
/** Window length in seconds. */
export const RATE_LIMIT_WINDOW = 3600;

/**
 * What the limit counts for an address. One IPv6 connection normally holds a
 * whole /64, so it is counted by that prefix: per full address, a script could
 * take a new one for every signup. An IPv4 address, also when written as IPv6
 * (`::ffff:a.b.c.d`), and anything that does not parse, is counted as it is.
 *
 * @param {string} ip
 * @returns {string}
 */
export function rateLimitKey(ip) {
	const address = ip.split('%')[0];
	// Only address characters, so nothing can close the bracket below early.
	if (!address.includes(':') || !/^[0-9a-f:.]+$/i.test(address)) return `rl:${ip}`;
	let canonical;
	try {
		// The URL parser accepts every way of writing an address and gives back one.
		canonical = new URL(`http://[${address}]`).hostname.slice(1, -1);
	} catch {
		return `rl:${ip}`;
	}
	const [head, tail] = canonical.split('::').map((part) => (part ? part.split(':') : []));
	const groups = tail ? [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail] : head;
	if (groups[5] === 'ffff' && groups.slice(0, 5).every((g) => g === '0')) {
		const bytes = groups.slice(6).flatMap((g) => [parseInt(g, 16) >> 8, parseInt(g, 16) & 255]);
		return `rl:${bytes.join('.')}`;
	}
	return `rl:${groups.slice(0, 4).join(':')}::/64`;
}

/**
 * Read the fixed-window counter for an address. One KV read, no writes.
 * The value is `<count>:<windowStartMs>`.
 *
 * @param {any} kv
 * @param {string | null | undefined} ip
 * @returns {Promise<{ limited: boolean; count: number; start: number }>}
 */
export async function checkRateLimit(kv, ip) {
	if (!kv || !ip) return { limited: false, count: 0, start: Date.now() };
	const raw = await kv.get(rateLimitKey(ip));
	const [n, s] = (raw || '').split(':').map(Number);
	const start = s && Date.now() - s < RATE_LIMIT_WINDOW * 1000 ? s : Date.now();
	const count = s && start === s ? n || 0 : 0;
	return { limited: count >= RATE_LIMIT_MAX, count, start };
}

/**
 * Record one accepted signup against the window. One KV write. The TTL runs to
 * the end of the original window, so the window stays fixed. Never throws: it
 * runs after the entry is stored.
 *
 * @param {any} kv
 * @param {string | null | undefined} ip
 * @param {{ count: number; start: number }} state  from checkRateLimit
 */
export async function recordRateLimit(kv, ip, state) {
	if (!kv || !ip) return;
	const left = Math.ceil((state.start + RATE_LIMIT_WINDOW * 1000 - Date.now()) / 1000);
	// KV refuses a TTL under 60 seconds.
	try {
		await kv.put(rateLimitKey(ip), `${state.count + 1}:${state.start}`, {
			expirationTtl: Math.max(60, left)
		});
	} catch (err) {
		console.error('waitlist: rate-limit write failed', err);
	}
}

// ── Email-form helpers ───────────────────────────────────────────────────────

const FAKE_DOMAINS = [
	'test.com', 'fake.com', 'example.com', 'mailinator.com', 'throwaway.email',
	'guerrillamail.com', 'yopmail.com', 'tempmail.com', 'trashmail.com',
	'disposable.com', 'sharklasers.com', 'guerrillamailblock.com', 'grr.la',
	'spam4.me', 'noemail.com', 'nomail.com', 'nomail.org', 'aol.com.invalid'
];

/** Top-level names that RFC 2606 and RFC 6761 reserve: no mail ever reaches them. */
const RESERVED_TLDS = ['test', 'example', 'invalid', 'localhost', 'local', 'onion'];
const RESERVED_EXAMPLE = ['example.com', 'example.net', 'example.org'];

/**
 * Is the part after the last "@" shaped like a real hostname? Every label is
 * non-empty letters, digits or inner hyphens (Unicode allowed, for IDN), and the
 * last label is at least two characters and not all digits. This turns away
 * `a@b.`, `a@.com`, `a@b..com`, `a@1.2.3.4` and a label over 63 characters, which pass a bare "has a dot"
 * test but can never receive mail.
 * @param {string} email
 */
function hasDeliverableDomain(email) {
	const domain = email.slice(email.lastIndexOf('@') + 1);
	const labels = domain.split('.');
	if (labels.length < 2) return false;
	// DNS caps a label at 63 characters.
	if (labels.some((l) => l.length > 63)) return false;
	if (!labels.every((l) => /^[\p{L}\p{N}]([\p{L}\p{N}-]*[\p{L}\p{N}])?$/u.test(l))) return false;
	const tld = /** @type {string} */ (labels.at(-1)).toLowerCase();
	if (RESERVED_TLDS.includes(tld)) return false;
	// example.net and example.org are reserved the same way as example.com.
	if (RESERVED_EXAMPLE.includes(labels.slice(-2).join('.').toLowerCase())) return false;
	return tld.length >= 2 && !/^\d+$/.test(tld);
}

/**
 * Is the part before the last "@" a plain dot-atom (RFC 5322) of at most 64
 * characters? No second "@", no comma, bracket, quote or other separator, and no
 * leading, trailing or doubled dot. Unicode letters are allowed (EAI). This turns
 * away `a@b@c.com`, `a,b@c.com`, `<a>@c.com` and `a..b@c.com`.
 * @param {string} email
 */
function hasDeliverableLocal(email) {
	const local = email.slice(0, email.lastIndexOf('@'));
	if (local.length > 64) return false;
	return /^[\p{L}\p{N}!#$%&'*+/=?^_`{|}~-]+(\.[\p{L}\p{N}!#$%&'*+/=?^_`{|}~-]+)*$/u.test(local);
}

/**
 * Obviously fake or disposable addresses. The OAuth routes never call this —
 * a provider-verified email is real by definition.
 * @param {string} email
 */
export function isFakeEmail(email) {
	if (!hasDeliverableDomain(email)) return true;
	if (!hasDeliverableLocal(email)) return true;
	// RFC 5321 caps a forward-path at 254 characters; anything longer is not
	// deliverable and would only bloat the KV entry and the dedupe key.
	if (email.length > 254) return true;
	const at = email.lastIndexOf('@');
	if (at < 1) return true;
	const local = email.slice(0, at).toLowerCase();
	const domain = email.slice(at + 1).toLowerCase();
	return (
		!domain ||
		!domain.includes('.') ||
		/\s/.test(email) ||
		FAKE_DOMAINS.includes(domain) ||
		// The whole local part, optionally with a +tag. Unanchored, this used to
		// turn away noah@, nora@, tessa@ … anyone whose name began with "no" or
		// "test".
		/^(test|fake|asdf|nope|no|none|null)(\+.*)?$/.test(local)
	);
}

const CREDENTIAL_HEADERS = ['cookie', 'authorization', 'proxy-authorization', 'cf-access-jwt-assertion'];

/** Upper bound on the browser-supplied `_clientData` blob, in characters. */
export const MAX_CLIENT_DATA = 16 * 1024;

/**
 * Parse the form's `_clientData` field. It is whatever the browser sent, so
 * anything that is not a plain JSON object of reasonable size is dropped.
 * @param {FormDataEntryValue | null} raw
 * @returns {Record<string, any>}
 */
export function parseClientData(raw) {
	if (typeof raw !== 'string' || !raw || raw.length > MAX_CLIENT_DATA) return {};
	try {
		const parsed = JSON.parse(raw);
		return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
	} catch {
		return {};
	}
}

/**
 * Everything the request and Cloudflare's `cf` object say about the visitor.
 * Stored on the entry as `server`; /admin renders it.
 *
 * @param {Request} request
 * @param {{ getClientAddress?: () => string }} [event]
 * @returns {Record<string, any>}
 */
export function collectServerData(request, event) {
	const headers = Object.fromEntries(request.headers.entries());
	// Credentials never go into the waitlist. `cookie` carries admin_session
	// when the admin submits the form, and the entry is rendered on /admin.
	for (const h of CREDENTIAL_HEADERS) delete headers[h];

	// Cloudflare-specific headers & properties
	const cf = /** @type {any} */ (request).cf || {};

	// Try multiple sources for client IP
	let clientIp = headers['cf-connecting-ip'] || headers['x-forwarded-for'] || headers['x-real-ip'] || null;
	if (!clientIp && event?.getClientAddress) {
		try { clientIp = event.getClientAddress(); } catch { /* may throw if unavailable */ }
	}

	return {
		// IP & network
		ip: clientIp,
		// Geo (from Cloudflare)
		country: headers['cf-ipcountry'] || cf.country || null,
		city: cf.city || null,
		region: cf.region || null,
		regionCode: cf.regionCode || null,
		continent: cf.continent || null,
		postalCode: cf.postalCode || null,
		latitude: cf.latitude || null,
		longitude: cf.longitude || null,
		timezone: cf.timezone || null,
		metroCode: cf.metroCode || null,
		// Network info
		asn: cf.asn || null,
		asOrganization: cf.asOrganization || null,
		// TLS / security
		tlsVersion: cf.tlsVersion || null,
		tlsCipher: cf.tlsCipher || null,
		httpProtocol: cf.httpProtocol || null,
		// Bot detection
		botManagement: cf.botManagement || null,
		// Request info
		userAgent: headers['user-agent'] || null,
		acceptLanguage: headers['accept-language'] || null,
		referer: headers['referer'] || null,
		origin: headers['origin'] || null,
		secFetchDest: headers['sec-fetch-dest'] || null,
		secFetchMode: headers['sec-fetch-mode'] || null,
		secFetchSite: headers['sec-fetch-site'] || null,
		secChUa: headers['sec-ch-ua'] || null,
		secChUaMobile: headers['sec-ch-ua-mobile'] || null,
		secChUaPlatform: headers['sec-ch-ua-platform'] || null,
		secChUaPlatformVersion: headers['sec-ch-ua-platform-version'] || null,
		secChUaArch: headers['sec-ch-ua-arch'] || null,
		secChUaModel: headers['sec-ch-ua-model'] || null,
		secChUaFullVersion: headers['sec-ch-ua-full-version'] || null,
		dnt: headers['dnt'] || null,
		cfRay: headers['cf-ray'] || null,
		cfVisitor: headers['cf-visitor'] || null,
		// All raw headers (for anything we may have missed)
		rawHeaders: headers
	};
}

/**
 * Make a visitor's text show as typed in a Discord message. The address and the
 * provider account name are strangers' text: unescaped, a display name such as
 * `[Review](https://…)` renders as a disguised link, and underscores in an
 * address vanish into italics.
 *
 * @param {string} text
 */
export function escapeDiscord(text) {
	return text.replace(/[\\*_~`|[\]<>]/g, '\\$&');
}

/**
 * Announce a signup to Discord. Never let this fail a signup — the entry is
 * already in KV by the time we get here. Gives up after 5 s; callers hand it to
 * `waitUntil` so the visitor does not wait for Discord at all.
 *
 * @param {string | undefined} webhookUrl
 * @param {WaitlistEntry} entry
 */
export async function notifyJoin(webhookUrl, entry) {
	if (!webhookUrl) return;

	const fields = [{ name: 'Email', value: escapeDiscord(entry.email), inline: true }];
	fields.push({ name: 'Via', value: entry.source, inline: true });
	if (entry.provider?.username) {
		fields.push({ name: 'Account', value: escapeDiscord(String(entry.provider.username)), inline: true });
	}
	if (entry.server?.country) {
		fields.push({ name: 'Country', value: entry.server.country, inline: true });
	}

	try {
		const res = await fetch(webhookUrl, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			signal: AbortSignal.timeout(5000),
			body: JSON.stringify({
				embeds: [{ color: 0xff6a3d, title: '📥 New waitlist signup', fields }]
			})
		});
		if (!res.ok) {
			console.error('Discord webhook failed:', res.status);
		}
	} catch (err) {
		console.error('Discord webhook threw:', err);
	}
}
