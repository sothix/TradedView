// @ts-nocheck
// The joins between the pages and the server, checked for EVERY route file:
//  - each route file loads: every function it imports exists (a renamed or deleted one fails here, not when the
//    button is pressed);
//  - every form action a page posts to (`?/name`) is an action of that page's route;
//  - every API address a page fetches (`/api/...`) has a route, and every API route answers to something.
// Nothing is called here - loading a route runs nothing of its own.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { route } from './helpers/routes.js';

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
const routes_dir = path.join(src, 'routes');
/** @returns {string[]} every file under dir, with forward slashes */
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name).replace(/\\/g, '/')]));
const rel = (f) => path.relative(routes_dir, f).replace(/\\/g, '/');
const route_files = walk(routes_dir).filter((f) => /\+(page\.server|layout\.server|server)\.js$/.test(f)).map(rel).sort();
const pages = walk(src).filter((f) => /\.(svelte|js)$/.test(f) && !/\+(page\.server|layout\.server|server)\.js$/.test(f));

describe('Routes: every route file', () => {
	it('loads - everything it imports exists - and has something to run', async () => {
		assert.ok(route_files.includes('+page.server.js') && route_files.includes('login/+page.server.js'));
		for (const file of route_files) {
			let mod;
			try {
				mod = await route(file);
			} catch (e) {
				assert.fail(`${file} does not load: ${e.message}`);
			}
			if (file.endsWith('+server.js')) {
				const verbs = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'].filter((v) => typeof mod[v] === 'function');
				assert.ok(verbs.length > 0, `${file} answers to nothing`);
			} else {
				assert.ok(typeof mod.load === 'function' || mod.actions, `${file} has no load and no actions`);
				for (const [name, action] of Object.entries(mod.actions || {})) assert.equal(typeof action, 'function', `${file} action ${name}`);
			}
		}
	});

	it('the hook loads', async () => {
		const hooks = await route('../hooks.server.js');
		assert.equal(typeof hooks.handle, 'function');
		assert.equal(typeof hooks.init, 'function');
	});
});

describe('Routes: what the pages call is there', () => {
	it('every form action a page posts to is an action of that route', async () => {
		/** @type {Map<string, Set<string>>} route dir ('' = the chart page) -> its actions */
		const actions = new Map();
		for (const file of route_files.filter((f) => f.endsWith('+page.server.js'))) {
			actions.set(path.posix.dirname(file) === '.' ? '' : path.posix.dirname(file), new Set(Object.keys((await route(file)).actions || {})));
		}
		const everywhere = new Set([...actions.values()].flatMap((s) => [...s]));
		let seen = 0;
		for (const file of pages) {
			const text = fs.readFileSync(file, 'utf8');
			for (const m of text.matchAll(/["'`]([a-z_/]*)\?\/([a-z_]+)/g)) {
				seen++;
				const [, at, name] = m;
				const where = `${path.relative(src, file).replace(/\\/g, '/')} posts to ${at}?/${name}`;
				if (at) {
					const dir = at.replace(/^\/|\/$/g, '');
					assert.ok(actions.has(dir), `${where} - there is no such page`);
					assert.ok(actions.get(dir).has(name), `${where} - that page has no such action`);
				} else if (file.startsWith(routes_dir.replace(/\\/g, '/') + '/')) {
					const dir = path.posix.dirname(rel(file)) === '.' ? '' : path.posix.dirname(rel(file));
					assert.ok(actions.get(dir)?.has(name), `${where} - its own route has no such action`);
				} else {
					assert.ok(everywhere.has(name), `${where} - no page has such an action`);
				}
			}
		}
		assert.ok(seen >= 2, `${seen} form actions found in the pages`);
	});

	it('no page posts to an action through a variable (this test could not see it)', () => {
		const dynamic = pages.filter((f) => /\?\/\$\{/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(src, f).replace(/\\/g, '/'));
		assert.deepEqual(dynamic, []);
	});

	it('every /api/ address a page fetches has a route', () => {
		const api = route_files.filter((f) => f.startsWith('api/') && f.endsWith('+server.js')).map((f) => `/${path.posix.dirname(f)}`);
		// a route with a [parameter] answers to anything in that place
		const matches = (address) => api.some((r) => new RegExp(`^${r.replace(/\[[^\]]+\]/g, '[^/]*')}/?$`).test(address) || (address.endsWith('/') && r.startsWith(address)));
		for (const file of pages) {
			const text = fs.readFileSync(file, 'utf8');
			for (const m of text.matchAll(/["'`](\/api\/[a-z_/]+)/g)) {
				assert.ok(matches(m[1]), `${path.relative(src, file).replace(/\\/g, '/')} calls ${m[1]} - there is no such route`);
			}
		}
	});
});
