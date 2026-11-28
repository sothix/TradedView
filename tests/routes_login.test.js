// @ts-nocheck
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { db, route, act, event, through } from './helpers/routes.js';
import { set_password, create_session, session_of, reset_login_limits, SESSION_COOKIE } from '../src/lib/server/auth.js';

describe('every request (hooks.server.js)', () => {
	it('a page without a session goes to the login page, and back afterwards', async () => {
		const r = await through({ url: '/' });
		assert.deepEqual([r.status, r.reached, r.location], [303, false, '/login']);
		const r2 = await through({ url: '/settings?tab=alerts' });
		assert.equal(r2.location, '/login?next=%2Fsettings%3Ftab%3Dalerts');
	});

	it('an /api call without a session gets 401', async () => {
		const r = await through({ url: '/api/bars?symbol=1' });
		assert.equal(r.status, 401);
		assert.equal(r.reached, false);
		assert.match(r.body, /Not signed in/);
	});

	it('the login page itself is open', async () => {
		assert.equal((await through({ url: '/login' })).reached, true);
		assert.equal((await through({ url: '/login/' })).reached, true);
		assert.equal((await through({ url: '/loginx' })).reached, false);
	});

	it('a real session gets through; a made-up one does not', async () => {
		const token = create_session(db);
		const ok = await through({ url: '/', cookies: { [SESSION_COOKIE]: token } });
		assert.equal(ok.reached, true);
		assert.equal(ok.signed_in, true);
		assert.equal((await through({ url: '/', cookies: { [SESSION_COOKIE]: 'nope' } })).reached, false);
	});

	it('"no login in development" is never on outside npm run dev, even from this computer', async () => {
		process.env.TDV_DEV_NO_LOGIN = '1';
		const r = await through({ url: '/', address: '127.0.0.1' });
		assert.equal(r.reached, false);
	});
});

describe('the login page', () => {
	beforeEach(() => {
		reset_login_limits();
		db.prepare('DELETE FROM options').run();
		db.prepare('DELETE FROM sessions').run();
	});

	it('the first password cannot be set from the page outside npm run dev', async () => {
		const mod = await route('login/+page.server.js');
		const r = await act(mod, 'set_first', { password: 'a good long password', again: 'a good long password' }, { address: '127.0.0.1' });
		assert.equal(r.failed, 403);
		assert.equal(db.prepare('SELECT COUNT(*) n FROM options').get().n, 0);
		const page = await mod.load(event({ url: '/login', signed_in: false }));
		assert.deepEqual(page, { has_password: false, may_set_first: false });
	});

	it('the right password signs in and goes where it was going', async () => {
		set_password(db, 'the right password');
		const mod = await route('login/+page.server.js');
		const r = await act(mod, 'login', { password: 'the right password', next: '/settings' }, { signed_in: false });
		assert.equal(r.redirect, 303);
		assert.equal(r.location, '/settings');
		const token = r.event.cookies.get(SESSION_COOKIE);
		assert.ok(session_of(db, token), 'the cookie is a real session');
	});

	it('only goes back somewhere inside the app', async () => {
		set_password(db, 'the right password');
		const mod = await route('login/+page.server.js');
		for (const next of ['//evil.example', 'https://evil.example', '/login?next=/', '/\\evil.example', '/x\\..\\..\\evil']) {
			const r = await act(mod, 'login', { password: 'the right password', next }, { signed_in: false });
			assert.equal(r.location, '/', next);
		}
	});

	it('a wrong password is refused, and the sixth try waits', async () => {
		set_password(db, 'the right password');
		const mod = await route('login/+page.server.js');
		for (let i = 0; i < 5; i++) {
			const r = await act(mod, 'login', { password: 'wrong' }, { signed_in: false, address: '9.9.9.9' });
			assert.equal(r.failed, 400);
		}
		const r = await act(mod, 'login', { password: 'the right password' }, { signed_in: false, address: '9.9.9.9' });
		assert.equal(r.failed, 429, 'even the right one, until the 15 minutes are up');
	});

	it('signing out ends the session', async () => {
		const token = create_session(db);
		const mod = await route('login/+page.server.js');
		const r = await act(mod, 'logout', {}, { cookies: { [SESSION_COOKIE]: token } });
		assert.equal(r.location, '/login');
		assert.equal(session_of(db, token), null);
	});
});
