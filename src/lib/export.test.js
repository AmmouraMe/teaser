import { describe, it, expect } from 'vitest';
import { csvCell, waitlistCsv } from './export.js';

/** A strict reader for the CSV this module writes. @param {string} text */
function parse(text) {
	const rows = [];
	let row = [];
	let cell = '';
	let quoted = false;
	for (let i = 1; i < text.length; i++) {
		const c = text[i];
		if (quoted) {
			if (c !== '"') cell += c;
			else if (text[i + 1] === '"') cell += text[++i];
			else quoted = false;
		} else if (c === '"') quoted = true;
		else if (c === ',') (row.push(cell), (cell = ''));
		else if (c === '\r' && text[i + 1] === '\n') {
			rows.push([...row, cell]);
			row = [];
			cell = '';
			i++;
		} else cell += c;
	}
	return rows;
}

// Seeded generator (mulberry32), so a failing case repeats on the next run.
let seed = 20261223;
function random() {
	let t = (seed += 0x6d2b79f5);
	t = Math.imul(t ^ (t >>> 15), t | 1);
	t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
/** @param {number} n */
const below = (n) => Math.floor(random() * n);
/** @template T @param {T[]} list */
const pick = (list) => list[below(list.length)];

/** Text weighted toward the characters that matter to CSV and spreadsheets. */
const nasty = () =>
	Array.from({ length: below(8) }, () =>
		pick(['a', 'B', '@', '=', '+', '-', ',', '"', '\r', '\n', '\t', ' ', 'é'])
	).join('');

const entry = () => ({
	email: pick(['', 'a@x.co', 'A@x.co', 'b@x.co', '-c@x.co', 'd@x.co']),
	ts: new Date(Date.UTC(2026, 0, 1) + below(365 * 86400000)).toISOString(),
	source: pick(['email', 'github']),
	provider: { username: nasty() },
	archived: random() < 0.3
});

describe('csvCell', () => {
	it('survives a round trip and never starts a formula', () => {
		for (let run = 0; run < 1000; run++) {
			const values = [nasty(), nasty()];
			const [row] = parse(`\uFEFF${values.map(csvCell).join(',')}\r\n`);
			expect(row).toHaveLength(2);
			for (const [i, raw] of values.entries()) {
				expect(row[i]).not.toMatch(/^[=+\-@\t\r]/);
				expect([raw, `'${raw}`]).toContain(row[i]);
			}
		}
	});
});

describe('waitlistCsv', () => {
	it('lists each active address once, at its earliest signup, oldest first', () => {
		for (let run = 0; run < 500; run++) {
			const entries = Array.from({ length: below(12) }, entry);
			const [header, ...rows] = parse(waitlistCsv(entries));
			expect(header).toEqual(['email', 'joined', 'source', 'account', 'country']);

			const active = entries.filter((e) => !e.archived && e.email);
			const emails = rows.map((r) => r[0].replace(/^'/, '').toLowerCase());
			expect([...emails].sort()).toEqual([...new Set(active.map((e) => e.email.toLowerCase()))].sort());
			for (const [i, r] of rows.entries()) {
				const times = active.filter((e) => e.email.toLowerCase() === emails[i]).map((e) => e.ts);
				expect(r[1]).toBe(times.sort()[0]);
				if (i) expect(r[1] >= rows[i - 1][1]).toBe(true);
			}
		}
	});

	it('starts with a byte-order mark and copes with old entries', () => {
		expect(waitlistCsv([{ email: 'a@x.co' }])).toBe('\uFEFFemail,joined,source,account,country\r\na@x.co,,,,\r\n');
	});
});
