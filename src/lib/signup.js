/** Shown in the form when the signup request itself did not come back. */
export const SEND_FAILED = "That didn't go through. Check your connection and try again.";

/**
 * What the signup form says instead of running SvelteKit's default update. An
 * `error` result is a dropped connection or a server crash, and the default
 * swaps the whole page for the error page, losing the typed address. Every
 * other result returns '' and takes the default.
 *
 * @param {{ type: string }} result  a SvelteKit ActionResult
 */
export function sendFailure(result) {
	return result.type === 'error' ? SEND_FAILED : '';
}
