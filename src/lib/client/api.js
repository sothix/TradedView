// @ts-check
/**
 * The pages' calls to the JSON API. A signed-out browser (401) goes to the login page; any other error is
 * thrown with the server's words.
 */

/** @param {Response} res */
async function read(res) {
	if (res.status === 401) {
		location.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
		throw new Error('Not signed in');
	}
	/** @type {any} */
	let body = null;
	try {
		body = await res.json();
	} catch {
		body = null;
	}
	if (!res.ok) throw Object.assign(new Error(body?.error || `${res.status} ${res.statusText}`), { status: res.status });
	return body;
}

/** @param {string} url @param {AbortSignal} [signal] */
export async function get_json(url, signal) {
	return read(await fetch(url, { signal, headers: { accept: 'application/json' } }));
}

/** @param {string} url @param {any} body */
export async function post_json(url, body) {
	return read(await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) }));
}
