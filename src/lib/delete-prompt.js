/**
 * The question asked before the permanent delete on /admin. The address comes
 * from the key the form is about to post, read at that moment, so the prompt
 * cannot name one person while the request deletes another.
 *
 * @param {Array<{ _kvKey: string; email?: string }>} entries
 * @param {FormDataEntryValue | null} kvKey  what the submitted form holds
 */
export function deletePrompt(entries, kvKey) {
	const email = entries.find((e) => e._kvKey === kvKey)?.email;
	return `Permanently delete everything stored for ${email || 'this entry'}? This cannot be undone.`;
}
