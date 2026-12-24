import { describe, expect, it } from 'vitest';
import { SEND_FAILED, sendFailure } from './signup.js';

describe('sendFailure', () => {
	it('keeps the form for a dropped connection or a server crash', () => {
		expect(sendFailure({ type: 'error' })).toBe(SEND_FAILED);
	});

	it('leaves every answer from the action to the default update', () => {
		for (const type of ['success', 'failure', 'redirect']) {
			expect(sendFailure({ type })).toBe('');
		}
	});
});
