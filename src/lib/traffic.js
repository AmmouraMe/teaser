/**
 * Site traffic for /admin/traffic, read from Cloudflare's own analytics.
 *
 * ammoura.me sits behind Cloudflare, which already counts every request at the
 * edge. Reading those counts costs the visitor nothing and puts nothing on the
 * request path: no tracking script, no KV writes (the free KV plan allows 1,000
 * writes a day, which a launch spike would eat, and the waitlist needs them).
 *
 * It needs two settings, neither of which is in the repo:
 *   CF_API_TOKEN  an API token with "Analytics: Read" on the ammoura.me zone
 *   CF_ZONE_ID    the zone id (Cloudflare dashboard, zone Overview, right side)
 * Without them the page says what to add instead of showing zeros.
 *
 * Cloudflare counts requests, and "visitors" are its unique-IP estimate, so bots
 * and link previews are in those numbers. Read them as traffic, not as people.
 *
 * `human` is a second, stricter view of the same traffic. The free plan has no
 * bot score, so it is a rule of thumb, not a verdict: a real page load, from a
 * browser-looking user agent that is not a known bot or scanner, from an address
 * that also fetched the site's own JavaScript at some point in the window (a
 * scanner reads the HTML and leaves). It is still an estimate and says so.
 */

const GRAPHQL = 'https://api.cloudflare.com/client/v4/graphql';

/** @typedef {{ date: string, requests: number, pageViews: number, visitors: number }} TrafficDay */
/**
 * @typedef {{
 *   configured: boolean,
 *   error?: string,
 *   days: TrafficDay[],
 *   countries: Array<{ name: string, requests: number }>,
 *   topPaths: Array<{ path: string, views: number }> | null,
 *   totals: { pageViews7: number, pageViews30: number, visitors7: number, visitors30: number, requests30: number },
 *   human: Human | null
 * }} Traffic
 */
/**
 * @typedef {{
 *   timeZone: string,
 *   days: Array<{ date: string, visitors: number, pageViews: number }>,
 *   countries: Array<{ name: string, visitors: number }>,
 *   topPaths: Array<{ path: string, views: number }>,
 *   totals: { visitors7: number, visitors30: number, pageViews7: number, pageViews30: number }
 * }} Human
 */

/** @param {Date} d */
function isoDate(d) {
	return d.toISOString().slice(0, 10);
}

/**
 * Minutes the zone is ahead of UTC at an instant.
 * @param {string} timeZone @param {number} ms
 */
function offsetMinutes(timeZone, ms) {
	const p = Object.fromEntries(
		new Intl.DateTimeFormat('en-US', {
			timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
		}).formatToParts(new Date(ms)).map((x) => [x.type, x.value])
	);
	return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000) / 60000;
}

/**
 * The last `count` calendar days in a time zone, each with the UTC instants it
 * starts and ends at. An unknown zone falls back to UTC.
 * @param {Date} now @param {number} count @param {string} timeZone
 * @returns {Array<{ date: string, start: string, end: string }>}
 */
export function localDays(now, count, timeZone) {
	try {
		new Intl.DateTimeFormat('en-US', { timeZone });
	} catch {
		timeZone = 'UTC';
	}
	const fmt = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
	const startOf = (/** @type {string} */ date) => {
		const g = Date.parse(`${date}T00:00:00Z`);
		return g - offsetMinutes(timeZone, g - offsetMinutes(timeZone, g) * 60000) * 60000;
	};
	// Step back through the calendar, not in 24-hour steps from `now`: a clock
	// change makes a day 23 or 25 hours long, and those steps then skip a date.
	const today = Date.parse(`${fmt.format(now)}T00:00:00Z`);
	const dates = Array.from({ length: count }, (_, i) => isoDate(new Date(today - (count - 1 - i) * 86400000)));
	return dates.map((date) => {
		const next = fmt.format(new Date(Date.parse(`${date}T12:00:00Z`) + 86400000));
		return { date, start: new Date(startOf(date)).toISOString(), end: new Date(startOf(next) - 1000).toISOString() };
	});
}

/** @returns {Traffic} */
export function emptyTraffic() {
	return {
		configured: false,
		days: [],
		countries: [],
		topPaths: null,
		totals: { pageViews7: 0, pageViews30: 0, visitors7: 0, visitors30: 0, requests30: 0 },
		human: null
	};
}

/** User agents that announce a bot, a scanner, a link preview or a script. */
const BOT_UA =
	/bot|crawl|spider|scan|curl|wget|python|go-http|java|okhttp|headless|axios|fetch|monitor|preview|slurp|palo alto|censys|expanse|shodan|http-client|libwww|ahrefs|semrush|uptime|lighthouse|pingdom|facebookexternalhit|embedly|whatsapp|telegram|discord|slack|checker/i;

/** @param {string} ua A browser-looking user agent that does not announce itself as a bot. */
export function looksLikeBrowser(ua) {
	return /^Mozilla\//.test(ua) && !BOT_UA.test(ua);
}

/** How long one analytics request may take, the reply body included. */
export const ANALYTICS_TIMEOUT_MS = 10_000;

/**
 * One GraphQL call. Throws with a readable message on a transport or API error,
 * and gives up on a Cloudflare that never answers, which would otherwise leave
 * /admin/traffic loading for good.
 * @param {typeof fetch} fetchImpl
 * @param {string} token
 * @param {string} query
 * @param {Record<string, unknown>} variables
 */
async function gql(fetchImpl, token, query, variables) {
	const signal = AbortSignal.timeout(ANALYTICS_TIMEOUT_MS);
	let body;
	try {
		const res = await fetchImpl(GRAPHQL, {
			method: 'POST',
			headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
			body: JSON.stringify({ query, variables }),
			signal
		});
		if (res.status === 401 || res.status === 403) {
			throw new Error('Cloudflare refused the API token. Check that it has Analytics: Read on this zone.');
		}
		if (!res.ok) throw new Error(`Cloudflare analytics answered ${res.status}.`);
		body = await res.json();
	} catch (err) {
		if (!signal.aborted) throw err;
		throw new Error(`Cloudflare analytics did not answer in ${ANALYTICS_TIMEOUT_MS / 1000} seconds.`);
	}
	if (body.errors?.length) throw new Error(String(body.errors[0]?.message ?? 'Cloudflare analytics error.'));
	return body.data;
}

const DAILY = `
query Daily($zone: String!, $since: Date!, $until: Date!) {
  viewer {
    zones(filter: { zoneTag: $zone }) {
      series: httpRequests1dGroups(
        limit: 40
        filter: { date_geq: $since, date_leq: $until }
        orderBy: [date_ASC]
      ) {
        dimensions { date }
        sum { requests pageViews countryMap { clientCountryName requests } }
        uniq { uniques }
      }
    }
  }
}`;

const PATHS = `
query Paths($zone: String!, $since: Time!, $until: Time!) {
  viewer {
    zones(filter: { zoneTag: $zone }) {
      pages: httpRequestsAdaptiveGroups(
        limit: 60
        filter: { datetime_geq: $since, datetime_leq: $until, requestSource: "eyeball" }
        orderBy: [count_DESC]
      ) {
        count
        dimensions { clientRequestPath }
      }
    }
  }
}`;

/** A path worth listing: a page, not an asset, and not the admin. */
function isPagePath(/** @type {string} */ p) {
	if (!p.startsWith('/')) return false;
	if (p.startsWith('/_app/') || p.startsWith('/admin') || p.startsWith('/auth/')) return false;
	return !/\.[a-z0-9]{2,5}$/i.test(p);
}

/**
 * Page loads and JS fetches for a run of days, one alias pair per day. Single
 * days come back exact; a month in one query is sampled into rounded counts, and
 * Cloudflare refuses more than about ten days of aliases at once.
 * @param {Array<{ start: string, end: string }>} dates
 */
function dayQuery(dates) {
	const parts = dates.map((d, i) => {
		const w = `datetime_geq: "${d.start}", datetime_leq: "${d.end}", requestSource: "eyeball"`;
		return `h${i}: httpRequestsAdaptiveGroups(limit: 10000, filter: { ${w}, edgeResponseStatus: 200, edgeResponseContentTypeName: "html" }) { count dimensions { clientIP userAgent clientRequestPath clientCountryName verifiedBotCategory } }
		a${i}: httpRequestsAdaptiveGroups(limit: 10000, filter: { ${w}, clientRequestPath_like: "/_app/%" }) { dimensions { clientIP } }`;
	});
	return `query Day($zone: String!) { viewer { zones(filter: { zoneTag: $zone }) { ${parts.join('\n')} } } }`;
}

/**
 * @param {typeof fetch} fetchImpl
 * @param {string} token
 * @param {string} zoneId
 * @param {Array<{ date: string, start: string, end: string }>} dates
 * @param {string} timeZone
 * @returns {Promise<Human>}
 */
async function fetchHuman(fetchImpl, token, zoneId, dates, timeZone) {
	/** @type {Record<string, any[]>} */
	const pages = {};
	/** @type {Set<string>} */
	const jsIps = new Set();
	for (let i = 0; i < dates.length; i += 10) {
		const chunk = dates.slice(i, i + 10);
		const data = await gql(fetchImpl, token, dayQuery(chunk), { zone: zoneId });
		const z = data?.viewer?.zones?.[0] ?? {};
		chunk.forEach((d, j) => {
			pages[d.date] = z[`h${j}`] ?? [];
			for (const r of z[`a${j}`] ?? []) jsIps.add(r.dimensions.clientIP);
		});
	}

	/** @type {Human} */
	const human = { timeZone, days: [], countries: [], topPaths: [], totals: { visitors7: 0, visitors30: 0, pageViews7: 0, pageViews30: 0 } };
	/** @type {Map<string, number>} */
	const paths = new Map();
	/** @type {Map<string, Set<string>>} */
	const countries = new Map();
	const all = new Set();
	const last7 = new Set();
	const recent = new Set(dates.slice(-7).map((d) => d.date));
	for (const { date } of dates) {
		const ips = new Set();
		let views = 0;
		for (const r of pages[date]) {
			const d = r.dimensions;
			if (d.verifiedBotCategory || !looksLikeBrowser(d.userAgent) || !jsIps.has(d.clientIP)) continue;
			if (!isPagePath(d.clientRequestPath)) continue;
			views += r.count;
			ips.add(d.clientIP);
			paths.set(d.clientRequestPath, (paths.get(d.clientRequestPath) ?? 0) + r.count);
			if (!countries.has(d.clientCountryName)) countries.set(d.clientCountryName, new Set());
			countries.get(d.clientCountryName)?.add(d.clientIP);
		}
		human.days.push({ date, visitors: ips.size, pageViews: views });
		human.totals.pageViews30 += views;
		if (recent.has(date)) human.totals.pageViews7 += views;
		for (const ip of ips) {
			all.add(ip);
			if (recent.has(date)) last7.add(ip);
		}
	}
	// Distinct addresses over the whole window, so a person who comes back on
	// five days is one visitor, not five.
	human.totals.visitors30 = all.size;
	human.totals.visitors7 = last7.size;
	human.countries = [...countries]
		.map(([name, ips]) => ({ name, visitors: ips.size }))
		.sort((a, b) => b.visitors - a.visitors)
		.slice(0, 10);
	human.topPaths = [...paths]
		.map(([path, views]) => ({ path, views }))
		.sort((a, b) => b.views - a.views)
		.slice(0, 10);
	return human;
}

/**
 * @param {{ token?: string, zoneId?: string, days?: number, now?: Date, timeZone?: string, fetchImpl?: typeof fetch }} opts
 * @returns {Promise<Traffic>}
 */
export async function fetchTraffic({ token, zoneId, days = 30, now = new Date(), timeZone = 'UTC', fetchImpl = fetch }) {
	const out = emptyTraffic();
	if (!token || !zoneId) return out;
	out.configured = true;

	const until = isoDate(now);
	const since = isoDate(new Date(now.getTime() - (days - 1) * 86400000));

	try {
		const data = await gql(fetchImpl, token, DAILY, { zone: zoneId, since, until });
		const rows = data?.viewer?.zones?.[0]?.series ?? [];
		/** @type {Map<string, number>} */
		const countries = new Map();
		for (const r of rows) {
			out.days.push({
				date: r.dimensions.date,
				requests: r.sum?.requests ?? 0,
				pageViews: r.sum?.pageViews ?? 0,
				visitors: r.uniq?.uniques ?? 0
			});
			for (const c of r.sum?.countryMap ?? []) {
				countries.set(c.clientCountryName, (countries.get(c.clientCountryName) ?? 0) + c.requests);
			}
		}
		out.countries = [...countries]
			.map(([name, requests]) => ({ name, requests }))
			.sort((a, b) => b.requests - a.requests)
			.slice(0, 10);
	} catch (err) {
		out.error = err instanceof Error ? err.message : 'Could not read Cloudflare analytics.';
		return out;
	}

	const last7 = out.days.slice(-7);
	const sum = (/** @type {TrafficDay[]} */ ds, /** @type {keyof TrafficDay} */ k) =>
		ds.reduce((n, d) => n + Number(d[k]), 0);
	out.totals = {
		pageViews7: sum(last7, 'pageViews'),
		pageViews30: sum(out.days, 'pageViews'),
		visitors7: sum(last7, 'visitors'),
		visitors30: sum(out.days, 'visitors'),
		requests30: sum(out.days, 'requests')
	};

	// Top pages come from a dataset with short retention, and the plan may not
	// include it. It is a nice-to-have, so a failure hides the table rather than
	// the whole page.
	try {
		const data = await gql(fetchImpl, token, PATHS, {
			zone: zoneId,
			since: new Date(now.getTime() - 86400000).toISOString(),
			until: now.toISOString()
		});
		const rows = data?.viewer?.zones?.[0]?.pages ?? [];
		out.topPaths = rows
			.map((/** @type {any} */ r) => ({ path: String(r.dimensions.clientRequestPath), views: Number(r.count) }))
			.filter((/** @type {{ path: string }} */ r) => isPagePath(r.path))
			.slice(0, 10);
	} catch {
		out.topPaths = null;
	}

	// The stricter view. Optional for the same reason: if it fails, the raw
	// numbers above still show.
	try {
		const dates = localDays(now, days, timeZone);
		out.human = await fetchHuman(fetchImpl, token, zoneId, dates, dates.length ? timeZone : 'UTC');
	} catch {
		out.human = null;
	}

	return out;
}
