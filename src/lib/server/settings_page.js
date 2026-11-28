// @ts-check
/** @typedef {InstanceType<typeof import('better-sqlite3')>} Db */
/**
 * The Settings page's saves, as functions with tests (readme_ai.md rule 3: no queries in route actions).
 */
import { set_setting, get_settings } from './settings.js';
import { check_password, set_password, password_problem } from './auth.js';

/**
 * E-mail alerts and the default channels.
 * @param {Db} db @param {{ email_enabled: boolean, alert_email_to: string, default_email: boolean, default_telegram: boolean }} v
 */
export function save_alert_settings(db, v) {
	const to = String(v.alert_email_to || '').trim();
	if (to && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) throw Object.assign(new Error('Not an e-mail address'), { status: 400 });
	set_setting(db, 'email_enabled', !!v.email_enabled);
	set_setting(db, 'alert_email_to', to);
	set_setting(db, 'alert_channels', { app: true, email: !!v.default_email, telegram: !!v.default_telegram });
}

/** Telegram on / off (it's off until the user turns it on). @param {Db} db @param {boolean} on */
export function set_telegram_enabled(db, on) {
	set_setting(db, 'telegram_enabled', !!on);
}

/** @param {Db} db @param {string} tz */
export function save_time_zone(db, tz) {
	try {
		new Intl.DateTimeFormat('en', { timeZone: tz });
	} catch {
		throw Object.assign(new Error('Not a time zone'), { status: 400 });
	}
	set_setting(db, 'time_zone', tz);
}

/**
 * A new password (the current one first). Signs every browser out, this one is signed in again by the action.
 * @param {Db} db @param {string} current @param {string} next @param {string} again
 */
export function change_password(db, current, next, again) {
	if (!check_password(db, current)) throw Object.assign(new Error('The current password is not right'), { status: 400 });
	const problem = password_problem(next);
	if (problem) throw Object.assign(new Error(problem), { status: 400 });
	if (next !== again) throw Object.assign(new Error('The two new passwords are not the same'), { status: 400 });
	set_password(db, next);
}

/** @param {Db} db */
export function symbol_counts(db) {
	const rows = /** @type {{ status: string, n: number }[]} */ (db.prepare('SELECT status, COUNT(*) n FROM symbols GROUP BY status').all());
	return Object.fromEntries(rows.map((r) => [r.status, r.n]));
}

export { get_settings };
