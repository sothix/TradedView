// @ts-nocheck
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { memory_db } from '../src/lib/server/schema.js';
import {
	hash_password,
	verify_password,
	set_password,
	check_password,
	has_password,
	create_session,
	session_of,
	end_session,
	prune_sessions,
	login_allowed,
	note_failed_login,
	clear_failed_logins,
	reset_login_limits,
	password_problem
} from '../src/lib/server/auth.js';

describe('passwords', () => {
	it('a hash checks the right password and refuses a wrong one', () => {
		const h = hash_password('correct horse battery');
		assert.match(h, /^scrypt\$32768\$8\$1\$/);
		assert.equal(verify_password('correct horse battery', h), true);
		assert.equal(verify_password('correct horse batterY', h), false);
		assert.equal(verify_password('', h), false);
		assert.equal(verify_password('x', 'not a hash'), false);
		assert.notEqual(hash_password('same'), hash_password('same'), 'each hash has its own salt');
	});

	it('the rules for a new one', () => {
		assert.equal(password_problem('short'), 'At least 10 characters');
		assert.equal(password_problem('long enough now'), '');
	});

	it('setting it stores only a hash and signs every browser out', async () => {
		const db = await memory_db();
		assert.equal(has_password(db), false);
		const token = create_session(db);
		set_password(db, 'first password here');
		assert.equal(has_password(db), true);
		assert.equal(session_of(db, token), null, 'the old session is gone');
		const stored = db.prepare("SELECT value FROM options WHERE key = 'password'").get().value;
		assert.ok(!stored.includes('first password'), 'never the password itself');
		assert.equal(check_password(db, 'first password here'), true);
		assert.equal(check_password(db, 'another password'), false);
		set_password(db, 'second password here');
		assert.equal(check_password(db, 'first password here'), false);
		assert.throws(() => set_password(db, 'short'), /At least 10/);
	});
});

describe('sessions', () => {
	it('a token signs in; the database keeps only its hash', async () => {
		const db = await memory_db();
		const token = create_session(db, { user_agent: 'test', address: '10.0.0.5' }, 1000);
		assert.ok(token.length >= 40);
		const s = session_of(db, token, 2000);
		assert.ok(s);
		assert.notEqual(s.id, token);
		assert.equal(db.prepare('SELECT COUNT(*) n FROM sessions WHERE id = ?').get(token).n, 0);
		assert.equal(session_of(db, 'made up', 2000), null);
		assert.equal(session_of(db, '', 2000), null);
	});

	it('runs out after 30 days unused, and is kept going while used', async () => {
		const db = await memory_db();
		const DAY = 86400000;
		const t0 = 1_000_000;
		const token = create_session(db, {}, t0);
		assert.ok(session_of(db, token, t0 + 20 * DAY), 'used on day 20');
		assert.ok(session_of(db, token, t0 + 45 * DAY), 'still there on day 45 - day 20 moved it on');
		assert.equal(session_of(db, token, t0 + 80 * DAY), null, 'gone after 30 days unused');
		assert.equal(db.prepare('SELECT COUNT(*) n FROM sessions').get().n, 0, 'and deleted');
	});

	it('signing out ends it; old ones are pruned', async () => {
		const db = await memory_db();
		const a = create_session(db, {}, 0);
		const b = create_session(db, {}, Date.now());
		end_session(db, b);
		assert.equal(session_of(db, b), null);
		prune_sessions(db, 40 * 86400000);
		assert.equal(db.prepare('SELECT COUNT(*) n FROM sessions').get().n, 0);
		assert.equal(session_of(db, a), null);
	});
});

describe('wrong passwords are limited', () => {
	beforeEach(() => reset_login_limits());

	it('5 per address in 15 minutes', () => {
		const now = 10_000_000;
		for (let i = 0; i < 5; i++) {
			assert.equal(login_allowed('1.1.1.1', now), true);
			note_failed_login('1.1.1.1', now);
		}
		assert.equal(login_allowed('1.1.1.1', now), false);
		assert.equal(login_allowed('2.2.2.2', now), true, 'another address still may');
		assert.equal(login_allowed('1.1.1.1', now + 16 * 60 * 1000), true, 'after 15 minutes');
		clear_failed_logins('1.1.1.1');
	});

	it('20 in all, from anywhere', () => {
		const now = 10_000_000;
		for (let i = 0; i < 20; i++) note_failed_login(`10.0.0.${i}`, now);
		assert.equal(login_allowed('10.0.0.99', now), false);
	});
});
