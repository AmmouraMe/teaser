import { redirect, fail } from '@sveltejs/kit';
import { deletePerson } from '$lib/waitlist.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals, platform }) {
	if (!locals.user) {
		redirect(302, '/auth/discord');
	}

	const kv = platform?.env?.WAITLIST;
	// `name`, `insecurity` and `discord` only exist on entries from the first form.
	/** @type {Array<{ email: string; ts: string; source?: string; provider?: { id?: string; username?: string }; name?: string; insecurity?: string; archived?: boolean; discord?: { id: string; username: string; globalName?: string; linkedAt: string }; server?: Record<string, any>; client?: Record<string, any> }>} */
	const allEntries = [];

	if (kv) {
		let cursor = undefined;
		// Paginate through all KV keys
		do {
			/** @type {KVNamespaceListResult<unknown>} */
			const list = await kv.list({ prefix: 'entry:', cursor });
			for (const key of list.keys) {
				const value = await kv.get(key.name);
				if (value) {
					try {
						const parsed = JSON.parse(value);
						parsed._kvKey = key.name;
						allEntries.push(parsed);
					} catch {
						// skip malformed entries
					}
				}
			}
			cursor = list.list_complete ? undefined : list.cursor;
		} while (cursor);

		// Newest first
		allEntries.sort((a, b) => new Date(b.ts).getTime() - new Date(a.ts).getTime());
	}

	const entries = allEntries.filter((e) => !e.archived);
	const archivedEntries = allEntries.filter((e) => e.archived);

	// Compute stats from active (non-archived) entries only
	const emails = new Set(entries.map((e) => e.email?.toLowerCase()).filter(Boolean));
	// A Discord account reaches an entry two ways: the Discord join button, or the
	// old link flow's `discord` field.
	const discords = new Set(
		entries
			.map((e) => (e.source === 'discord' ? e.provider?.id : e.discord?.id))
			.filter(Boolean)
	);
	const uniqueEmails = emails.size;
	const uniqueDiscords = discords.size;

	return { entries, archivedEntries, user: locals.user, uniqueEmails, uniqueDiscords };
}

/**
 * Archive actions may only touch waitlist entries. Without this the admin form
 * could be pointed at `seen_email:*` or a counter and rewrite it as JSON.
 * @param {FormDataEntryValue | null} key
 * @returns {key is string}
 */
function isEntryKey(key) {
	return typeof key === 'string' && key.startsWith('entry:') && key.length > 'entry:'.length;
}

/** @type {import('./$types').Actions} */
export const actions = {
	archive: async ({ request, locals, platform }) => {
		if (!locals.user) return fail(401);
		const kv = platform?.env?.WAITLIST;
		if (!kv) return fail(500, { error: 'KV not available' });

		const formData = await request.formData();
		const kvKey = formData.get('kvKey');
		if (!isEntryKey(kvKey)) return fail(400, { error: 'Missing key' });

		const raw = await kv.get(kvKey);
		if (!raw) return fail(404, { error: 'Entry not found' });

		try {
			const entry = JSON.parse(raw);
			entry.archived = true;
			await kv.put(kvKey, JSON.stringify(entry));
		} catch {
			return fail(500, { error: 'Failed to archive entry' });
		}
	},

	unarchive: async ({ request, locals, platform }) => {
		if (!locals.user) return fail(401);
		const kv = platform?.env?.WAITLIST;
		if (!kv) return fail(500, { error: 'KV not available' });

		const formData = await request.formData();
		const kvKey = formData.get('kvKey');
		if (!isEntryKey(kvKey)) return fail(400, { error: 'Missing key' });

		const raw = await kv.get(kvKey);
		if (!raw) return fail(404, { error: 'Entry not found' });

		try {
			const entry = JSON.parse(raw);
			delete entry.archived;
			await kv.put(kvKey, JSON.stringify(entry));
		} catch {
			return fail(500, { error: 'Failed to unarchive entry' });
		}
	},

	// Permanent, for deletion requests. Archived entries only, so one stray
	// click on the live list cannot destroy a signup.
	delete: async ({ request, locals, platform }) => {
		if (!locals.user) return fail(401);
		const kv = platform?.env?.WAITLIST;
		if (!kv) return fail(500, { error: 'KV not available' });

		const formData = await request.formData();
		const kvKey = formData.get('kvKey');
		if (!isEntryKey(kvKey)) return fail(400, { error: 'Missing key' });

		const raw = await kv.get(kvKey);
		if (!raw) return fail(404, { error: 'Entry not found' });

		try {
			const entry = JSON.parse(raw);
			if (!entry.archived) return fail(400, { error: 'Archive the entry first' });
			await deletePerson(kv, kvKey, entry.email);
		} catch (err) {
			console.error('admin: delete failed', err);
			return fail(500, { error: 'Failed to delete. Try again.' });
		}
	}
};
