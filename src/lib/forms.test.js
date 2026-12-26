import { readFileSync } from 'node:fs';
import { describe, it, expect, vi } from 'vitest';
import { keepFields } from './forms.js';

/** Run the enhance callback for one result against a stand-in form. */
async function submit(type) {
	const secret = { value: 'sbw_typed' };
	const formElement = { querySelectorAll: vi.fn(() => [secret]) };
	const update = vi.fn(async () => {});
	const done = await keepFields(/** @type {any} */ ({ formElement }));
	await /** @type {any} */ (done)({ result: { type }, update });
	return { secret, formElement, update };
}

describe('keepFields', () => {
	it('never lets SvelteKit reset the form', async () => {
		for (const type of ['success', 'failure', 'error', 'redirect']) {
			const { update } = await submit(type);
			expect(update).toHaveBeenCalledExactlyOnceWith({ reset: false });
		}
	});

	it('clears the typed secret once it is saved', async () => {
		const { secret, formElement } = await submit('success');
		expect(formElement.querySelectorAll).toHaveBeenCalledWith('input[type="password"]');
		expect(secret.value).toBe('');
	});

	it('keeps the typed secret when the save is refused', async () => {
		const { secret } = await submit('failure');
		expect(secret.value).toBe('sbw_typed');
	});

	it('is used by every form on the SpaceBot page', () => {
		const page = readFileSync('src/routes/admin/spacebot/+page.svelte', 'utf8');
		const forms = page.match(/<form [^>]*>/g) ?? [];
		expect(forms.length).toBeGreaterThan(0);
		for (const form of forms) expect(form).toContain('use:enhance={keepFields}');
	});
});
