/**
 * For `use:enhance` on a settings form, whose fields show what is saved.
 *
 * SvelteKit's default resets a form after a successful action. Svelte fills
 * inputs by property, so a reset goes back to nothing: the URL empties, every
 * box unticks, and the next save stores that. Keep the fields, and clear only
 * the password fields, so a stored secret does not stay in the page.
 *
 * @type {import('@sveltejs/kit').SubmitFunction}
 */
export function keepFields({ formElement }) {
	return async ({ result, update }) => {
		await update({ reset: false });
		if (result.type !== 'success') return;
		for (const input of formElement.querySelectorAll('input[type="password"]')) {
			/** @type {HTMLInputElement} */ (input).value = '';
		}
	};
}
