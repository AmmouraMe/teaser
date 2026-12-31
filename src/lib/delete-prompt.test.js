import { describe, it, expect } from 'vitest';
import { deletePrompt } from './delete-prompt.js';

const entries = [
	{ _kvKey: 'entry:1', email: 'alice@x.co' },
	{ _kvKey: 'entry:2', email: 'bob@x.co' },
	{ _kvKey: 'entry:3' }
];

describe('deletePrompt', () => {
	it('names the person whose key is posted', () => {
		expect(deletePrompt(entries, 'entry:2')).toContain('for bob@x.co?');
		expect(deletePrompt(entries, 'entry:1')).toContain('for alice@x.co?');
	});

	// The list is shorter after a delete, so positions shift; the key does not.
	it('still names the right person after an earlier entry is gone', () => {
		expect(deletePrompt(entries.slice(1), 'entry:2')).toContain('for bob@x.co?');
	});

	it('names nobody when the entry has no address or is not listed', () => {
		for (const key of ['entry:3', 'entry:9', null]) {
			expect(deletePrompt(entries, key)).toContain('for this entry?');
		}
	});
});
