/** In-memory stand-in for a Cloudflare KV namespace, for unit tests. */
export function memoryKV() {
	/** @type {Map<string, string>} */
	const store = new Map();
	return {
		store,
		/**
		 * One key, or up to 100 at once as a Map, as the real binding does.
		 * @param {string | string[]} k
		 * @returns {Promise<any>}
		 */
		async get(k) {
			if (Array.isArray(k)) {
				if (k.length > 100) throw new Error('KV bulk get takes at most 100 keys');
				return new Map(k.map((name) => [name, store.get(name) ?? null]));
			}
			return store.has(k) ? store.get(k) : null;
		},
		/** @param {string} k @param {string} v */
		async put(k, v) {
			store.set(k, v);
		},
		/** @param {string} k */
		async delete(k) {
			store.delete(k);
		},
		/** @param {{ prefix?: string }} [opts] */
		async list(opts = {}) {
			const keys = [...store.keys()]
				.filter((k) => k.startsWith(opts.prefix ?? ''))
				.map((name) => ({ name }));
			return { keys, list_complete: true, cursor: undefined };
		}
	};
}
