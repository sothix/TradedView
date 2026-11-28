// @ts-nocheck
// Lets a test load the app's REAL route files (src/routes/**/+page.server.js, +server.js, hooks.server.js)
// and run their loads, actions and API handlers - the code between the browser and the tested server
// functions. (A query typed inside a route can name a column that doesn't exist and no
// unit test sees it - readme_ai.md rule 3.)
//
// How: the routes import `$lib/...` (SvelteKit's alias, which plain node doesn't know). A resolve hook sends
// `$lib/server/db` to an in-memory database (helpers/route_db.js - NEVER the real one) and the rest to
// src/lib. `$app/...` and `@sveltejs/kit` are SvelteKit's: `@sveltejs/kit` loads from node_modules, and
// `$app/environment` is stood in for.
import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const lib = path.resolve(here, '../../src/lib');
const routes = path.resolve(here, '../../src/routes');
const test_db = pathToFileURL(path.join(here, 'route_db.js')).href;
const app_env = pathToFileURL(path.join(here, 'app_environment.js')).href;

registerHooks({
	resolve(specifier, context, next) {
		if (specifier === '$lib/server/db' || specifier === '$lib/server/db.js') return { url: test_db, shortCircuit: true };
		if (specifier === '$app/environment') return { url: app_env, shortCircuit: true };
		if (specifier.startsWith('$lib/')) {
			const file = path.join(lib, specifier.slice(5));
			const found = [file, `${file}.js`, path.join(file, 'index.js')].find((f) => existsSync(f) && path.extname(f));
			if (!found) throw new Error(`routes helper: ${specifier} is not in src/lib`);
			return { url: pathToFileURL(found).href, shortCircuit: true };
		}
		return next(specifier, context);
	}
});

/** The in-memory database every route loaded here is using. */
export const db = (await import('./route_db.js')).default;

/** @param {string} file under src/routes, e.g. '+page.server.js' or 'api/bars/+server.js' ('../hooks.server.js' for the hook) */
export async function route(file) {
	return import(pathToFileURL(path.join(routes, file)).href);
}

/** A FormData from plain fields (objects and arrays are sent as JSON, as the pages do). */
export function form(fields = {}) {
	const f = new FormData();
	for (const [k, v] of Object.entries(fields)) f.set(k, typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v));
	return f;
}

const cookie_jar = (start = {}) => {
	const jar = new Map(Object.entries(start));
	return {
		get: (n) => jar.get(n),
		set: (n, v) => jar.set(n, v),
		delete: (n) => jar.delete(n),
		getAll: () => [...jar].map(([name, value]) => ({ name, value })),
		jar
	};
};

/**
 * What SvelteKit hands a load, an action or an API handler. Signed in unless `signed_in: false`.
 * @param {{ url?: string, method?: string, form?: Record<string, any>, json?: any, params?: Record<string, string>, headers?: Record<string, string>, cookies?: Record<string, string>, address?: string, signed_in?: boolean }} [o]
 */
export function event(o = {}) {
	const url = new URL(o.url || '/', 'http://localhost');
	const has_body = o.form !== undefined || o.json !== undefined;
	const method = o.method || (has_body ? 'POST' : 'GET');
	const headers = { ...(o.json !== undefined ? { 'content-type': 'application/json' } : {}), ...(o.headers || {}) };
	const body = o.json !== undefined ? JSON.stringify(o.json) : o.form !== undefined ? form(o.form) : undefined;
	return {
		url,
		params: o.params || {},
		locals: { signed_in: o.signed_in ?? true, session_id: o.signed_in === false ? '' : 'test-session' },
		request: new Request(url, { method, headers, body }),
		cookies: cookie_jar(o.cookies),
		fetch: () => {
			throw new Error('a route under test tried to fetch - not in a test');
		},
		setHeaders: () => {},
		getClientAddress: () => o.address ?? '10.0.0.50',
		depends: () => {},
		parent: async () => ({})
	};
}

/**
 * Runs a form action the way the page does. A `fail(...)` comes back as { failed: status, ...its data }; a
 * `redirect(...)` as { redirect: status, location }.
 * @param {any} mod the route module @param {string} name the action @param {Record<string, any>} [fields] @param {object} [o] more for event()
 */
export async function act(mod, name, fields = {}, o = {}) {
	if (!mod.actions?.[name]) throw new Error(`no action ${name}`);
	const e = event({ form: fields, ...o });
	let res;
	try {
		res = await mod.actions[name](e);
	} catch (err) {
		if (err && typeof err === 'object' && 'location' in err && 'status' in err) return { redirect: err.status, location: err.location, event: e };
		throw err;
	}
	if (res && typeof res === 'object' && 'status' in res && 'data' in res && Object.keys(res).length === 2) return { failed: res.status, ...res.data, event: e };
	return res;
}

/**
 * Calls an API handler (GET / POST / ...). Returns { status, body } - body is the JSON, or the text.
 * A thrown `error(...)` / `redirect(...)` comes back as its status.
 */
export async function call(mod, method, o = {}) {
	let res;
	try {
		res = await mod[method](event({ ...o, method }));
	} catch (e) {
		if (e && typeof e === 'object' && 'status' in e) return { status: e.status, body: e.body ?? null, location: e.location };
		throw e;
	}
	const text = await res.text();
	let body = text;
	try {
		body = JSON.parse(text);
	} catch {
		/* not JSON */
	}
	return { status: res.status, body, headers: res.headers };
}

/** Runs hooks.server.js `handle` on a request. `reached`: the page behind it was run. */
export async function through(o = {}) {
	const { handle } = await route('../hooks.server.js');
	const e = event({ ...o, signed_in: false });
	e.locals = {};
	let reached = false;
	const res = await handle({
		event: e,
		resolve: async () => {
			reached = true;
			return new Response('ok');
		}
	});
	return { status: res.status, reached, signed_in: e.locals.signed_in, location: res.headers.get('location'), body: reached ? null : await res.text() };
}
