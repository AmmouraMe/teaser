import { describe, it, expect } from 'vitest';
import { looksAutofilled } from './autofill.js';

const GROUNDS = ['rgb(0, 0, 0)', 'rgb(255, 255, 255)'];

describe('looksAutofilled', () => {
	// The email field's own fill at rest and focused, in both themes.
	it('leaves a see-through field alone', () => {
		for (const ground of GROUNDS) {
			for (const panel of ['10, 12, 16', '255, 255, 255']) {
				for (let alpha = 0; alpha < 100; alpha += 5) {
					expect(looksAutofilled(`rgba(${panel}, ${alpha / 100})`, ground)).toBe(false);
				}
			}
			expect(looksAutofilled('transparent', ground)).toBe(false);
		}
	});

	it('catches the solid colours Chrome and Safari paint on autofill', () => {
		for (const ground of GROUNDS) {
			expect(looksAutofilled('rgb(232, 240, 254)', ground)).toBe(true);
			expect(looksAutofilled('rgb(250, 255, 189)', ground)).toBe(true);
		}
	});

	it('leaves a field already painted the page colour alone', () => {
		for (const ground of GROUNDS) expect(looksAutofilled(ground, ground)).toBe(false);
	});
});
