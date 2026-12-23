import { redirect } from '@sveltejs/kit';
import { readEntries } from '$lib/waitlist.js';
import { waitlistCsv } from '$lib/export.js';

/**
 * Download the active waitlist. Endpoints get no layout guard, so this checks
 * the admin session itself.
 * @type {import('./$types').RequestHandler}
 */
export async function GET({ locals, platform }) {
	if (!locals.user) redirect(302, '/auth/discord');
	const kv = platform?.env?.WAITLIST;
	// An empty file would read as "nobody signed up".
	if (!kv) return new Response('KV not available', { status: 500 });

	const day = new Date().toISOString().slice(0, 10);
	return new Response(waitlistCsv(await readEntries(kv)), {
		headers: {
			'content-type': 'text/csv; charset=utf-8',
			'content-disposition': `attachment; filename="ammoura-waitlist-${day}.csv"`
		}
	});
}
