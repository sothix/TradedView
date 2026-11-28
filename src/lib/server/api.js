// @ts-check
/**
 * The JSON API's plumbing: every handler is wrapped so a thrown error with a `status` comes back as that
 * status and { error } (anything else is a 500, logged). Routes stay thin: they read the request and call a
 * tested server function (readme_ai.md rule 3).
 */
import { json } from '@sveltejs/kit';

/**
 * @param {(event: import('@sveltejs/kit').RequestEvent) => Promise<any> | any} fn
 * @returns {import('@sveltejs/kit').RequestHandler}
 */
export function api(fn) {
	return async (event) => {
		try {
			const out = await fn(event);
			return out instanceof Response ? out : json(out ?? { ok: true });
		} catch (/** @type {any} */ e) {
			const status = Number(e?.status) || 500;
			if (status >= 500) console.error(`${event.request.method} ${event.url.pathname}:`, e);
			return json({ error: String(e?.message || e) }, { status });
		}
	};
}

/** The JSON body of a POST (or {} when there's none). @param {Request} request */
export async function body_of(request) {
	try {
		return await request.json();
	} catch {
		return {};
	}
}

/** @param {string} what */
export const bad = (what) => Object.assign(new Error(what), { status: 400 });
/** @param {string} what */
export const not_found = (what) => Object.assign(new Error(what), { status: 404 });

/** A whole number from a value, or throws 400. @param {any} v @param {string} name */
export function int(v, name) {
	const n = Number(v);
	if (!Number.isInteger(n)) throw bad(`${name} must be a number`);
	return n;
}
