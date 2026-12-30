import { describe, it, expect } from 'vitest';
import { mailtoHref } from './mailto.js';
import { isFakeEmail } from './waitlist.js';

/** Who and what a mail program takes from a mailto link (RFC 6068). */
function read(href) {
	const url = new URL(href);
	return { to: decodeURIComponent(url.pathname), query: url.search, hash: url.hash };
}

describe('mailtoHref', () => {
	it('keeps a normal address readable', () => {
		expect(mailtoHref('maya.rose+news@gmail.com')).toBe('mailto:maya.rose%2Bnews@gmail.com');
		expect(read(mailtoHref('maya.rose+news@gmail.com')).to).toBe('maya.rose+news@gmail.com');
	});

	it('cannot add a hidden recipient from an address the signup form accepts', () => {
		const email = 'x?bcc=spy%40evil.com&body=hi@gmail.com';
		expect(isFakeEmail(email)).toBe(false);
		expect(read(mailtoHref(email))).toEqual({ to: email, query: '', hash: '' });
	});

	it('addresses exactly what was stored, for any local part the form accepts', () => {
		const chars = "abcXYZ019!#$%&'*+/=?^_`{|}~-é";
		for (let run = 0; run < 2000; run++) {
			let local = '';
			const length = 1 + Math.floor(Math.random() * 20);
			for (let i = 0; i < length; i++) local += chars[Math.floor(Math.random() * chars.length)];
			const email = `${local}@gmail.com`;
			expect(read(mailtoHref(email))).toEqual({ to: email, query: '', hash: '' });
		}
	});

	it('does not throw on an entry with no usable address', () => {
		expect(mailtoHref(undefined)).toBe('mailto:');
		expect(mailtoHref('a\uD800@gmail.com')).toBe('mailto:a%EF%BF%BD@gmail.com');
	});
});
