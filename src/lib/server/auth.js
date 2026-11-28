// @ts-check
/** @typedef {InstanceType<typeof import('better-sqlite3')>} Db */
/**
 * The login: one user, one password, stored as a scrypt hash in
 * `options` (never sent to a page). A signed-in browser holds a random session token in an httpOnly cookie;
 * the database keeps only its sha256, so a copy of the database can't be used to sign in.
 *
 * The first password is set with `npm run set-password` on the server. In development (npm run dev) it can
 * also be set on the login page from this computer itself - never in the built app, where every request
 * through nginx / cloudflared comes from 127.0.0.1 and anyone could set it first.
 */
import crypto from 'node:crypto';

export const SESSION_COOKIE = 'tdv_session';
const DAY = 24 * 60 * 60 * 1000;
export const SESSION_DAYS = 30;

const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

/** @param {string} password @returns {string} "scrypt$N$r$p$salt$hash" */
export function hash_password(password) {
	const salt = crypto.randomBytes(16);
	const hash = crypto.scryptSync(password.normalize('NFKC'), salt, 32, SCRYPT);
	return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), hash.toString('base64')].join('$');
}

/** @param {string} password @param {string} stored @returns {boolean} */
export function verify_password(password, stored) {
	const [kind, n, r, p, salt, hash] = String(stored || '').split('$');
	if (kind !== 'scrypt' || !salt || !hash) return false;
	const want = Buffer.from(hash, 'base64');
	const got = crypto.scryptSync(String(password).normalize('NFKC'), Buffer.from(salt, 'base64'), want.length, {
		N: Number(n),
		r: Number(r),
		p: Number(p),
		maxmem: SCRYPT.maxmem
	});
	return got.length === want.length && crypto.timingSafeEqual(got, want);
}

/** @param {Db} db */
export function has_password(db) {
	return !!db.prepare("SELECT 1 FROM options WHERE key = 'password'").get();
}

/** The rules for a new password (kept short: a long passphrase is better than odd characters). @param {string} pw */
export function password_problem(pw) {
	if (typeof pw !== 'string' || pw.length < 10) return 'At least 10 characters';
	if (pw.length > 200) return 'At most 200 characters';
	return '';
}

/**
 * Sets (or changes) the password. Every session is ended: a changed password signs everything out.
 * @param {Db} db @param {string} password
 */
export function set_password(db, password) {
	const problem = password_problem(password);
	if (problem) throw new Error(problem);
	db.transaction(() => {
		db.prepare("INSERT INTO options (key, value) VALUES ('password', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(hash_password(password));
		db.prepare('DELETE FROM sessions').run();
	})();
}

/** @param {Db} db @param {string} password */
export function check_password(db, password) {
	/** @type {any} */
	const row = db.prepare("SELECT value FROM options WHERE key = 'password'").get();
	return !!row && verify_password(password, row.value);
}

/** @param {string} token */
const id_of = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

/**
 * A new session. Returns the token for the cookie (only its sha256 is stored).
 * @param {Db} db @param {{ user_agent?: string, address?: string }} [who] @param {number} [now]
 */
export function create_session(db, who = {}, now = Date.now()) {
	const token = crypto.randomBytes(32).toString('base64url');
	db.prepare('INSERT INTO sessions (id, created_at, last_seen, expires_at, user_agent, address) VALUES (?, ?, ?, ?, ?, ?)').run(
		id_of(token),
		now,
		now,
		now + SESSION_DAYS * DAY,
		String(who.user_agent || '').slice(0, 300),
		String(who.address || '').slice(0, 64)
	);
	return token;
}

/**
 * The session a cookie belongs to, or null (unknown or expired - an expired one is deleted). A session in use
 * is kept for another 30 days (checked at most hourly, so a page full of requests doesn't write every time).
 * @param {Db} db @param {string} token @param {number} [now]
 * @returns {{ id: string, created_at: number, expires_at: number } | null}
 */
export function session_of(db, token, now = Date.now()) {
	if (!token) return null;
	const id = id_of(token);
	/** @type {any} */
	const row = db.prepare('SELECT id, created_at, last_seen, expires_at FROM sessions WHERE id = ?').get(id);
	if (!row) return null;
	if (row.expires_at <= now) {
		db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
		return null;
	}
	if (now - row.last_seen > 60 * 60 * 1000) {
		db.prepare('UPDATE sessions SET last_seen = ?, expires_at = ? WHERE id = ?').run(now, now + SESSION_DAYS * DAY, id);
		row.expires_at = now + SESSION_DAYS * DAY;
	}
	return { id: row.id, created_at: row.created_at, expires_at: row.expires_at };
}

/** @param {Db} db @param {string} token */
export function end_session(db, token) {
	if (token) db.prepare('DELETE FROM sessions WHERE id = ?').run(id_of(token));
}

/** @param {Db} db @param {number} [now] */
export function prune_sessions(db, now = Date.now()) {
	db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
}

// ---- wrong passwords: at most 5 per address and 20 in all per 15 minutes -------------------------------------
// (behind nginx / cloudflared every request can come from 127.0.0.1: set ADDRESS_HEADER on the server - then
// the per-address limit is real; the overall one holds either way)
const WINDOW = 15 * 60 * 1000;
const PER_ADDRESS = 5;
const OVERALL = 20;
const g = /** @type {any} */ (globalThis);
/** @type {Map<string, number[]>} */
const failures = g.__tdv_login_failures || (g.__tdv_login_failures = new Map());

/** @param {number} now */
function forget_old(now) {
	for (const [k, list] of failures) {
		const kept = list.filter((t) => now - t < WINDOW);
		if (kept.length) failures.set(k, kept);
		else failures.delete(k);
	}
}

/** May this address try a password now? @param {string} address @param {number} [now] */
export function login_allowed(address, now = Date.now()) {
	forget_old(now);
	const all = [...failures.values()].reduce((n, l) => n + l.length, 0);
	return (failures.get(address)?.length || 0) < PER_ADDRESS && all < OVERALL;
}

/** @param {string} address @param {number} [now] */
export function note_failed_login(address, now = Date.now()) {
	failures.set(address, [...(failures.get(address) || []), now]);
}

/** @param {string} address */
export function clear_failed_logins(address) {
	failures.delete(address);
}

/** for tests */
export function reset_login_limits() {
	failures.clear();
}
