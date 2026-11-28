// @ts-check
/** @typedef {InstanceType<typeof import('better-sqlite3')>} Db */
/**
 * Safe copies of the database: SQLite's online backup,
 * fine while the app is saving - never a plain file copy, which can catch a save half-written.
 *  - `DATA_DIR/backups/tradedview-latest.sqlite`, made again every hour
 *  - `DATA_DIR/backups/tradedview-YYYY-MM-DD.sqlite`, the first copy of each day, kept 14 days
 * Off-computer backups (e.g. restic) are the server's job - README.md "Running it on a server".
 * The live database file and its -wal / -shm are what a backup program must SKIP; these copies are what it takes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { BACKUP_DIR } from './config.js';
import { register_service } from './services.js';
import { set_option, get_option } from './settings.js';

const KEEP_DAYS = 14;

/**
 * A safe copy now (written beside, then put in place - never half a file), and the day's copy if there's none.
 * @param {Db} db @param {{ dir?: string, now?: number }} [o]
 * @returns {Promise<{ ok: boolean, at: string, size?: number, error?: string }>}
 */
export async function backup_now(db, o = {}) {
	const dir = o.dir || BACKUP_DIR;
	const now = o.now ?? Date.now();
	const at = new Date(now).toISOString();
	try {
		fs.mkdirSync(dir, { recursive: true });
		const tmp = path.join(dir, 'tradedview-latest.sqlite.tmp');
		await db.backup(tmp);
		fs.renameSync(tmp, path.join(dir, 'tradedview-latest.sqlite'));
		const day = path.join(dir, `tradedview-${at.slice(0, 10)}.sqlite`);
		if (!fs.existsSync(day)) fs.copyFileSync(path.join(dir, 'tradedview-latest.sqlite'), day);
		prune(dir, now);
		const size = fs.statSync(path.join(dir, 'tradedview-latest.sqlite')).size;
		const res = { ok: true, at, size };
		set_option(db, 'backup', res);
		return res;
	} catch (/** @type {any} */ e) {
		const res = { ok: false, at, error: String(e?.message || e) };
		set_option(db, 'backup', res);
		return res;
	}
}

/** The daily copies older than 14 days go. @param {string} dir @param {number} now */
export function prune(dir, now) {
	const cutoff = new Date(now - KEEP_DAYS * 86400000).toISOString().slice(0, 10);
	for (const f of fs.readdirSync(dir)) {
		const m = /^tradedview-(\d{4}-\d{2}-\d{2})\.sqlite$/.exec(f);
		if (m && m[1] < cutoff) fs.rmSync(path.join(dir, f));
	}
}

/** The last copy (Settings shows it). @param {Db} db */
export const backup_status = (db) => get_option(db, 'backup', null);

register_service('backup', (db) => {
	const g = /** @type {any} */ (globalThis);
	if (g.__tdv_backup_timer) return;
	setTimeout(() => backup_now(db), 60_000).unref?.();
	g.__tdv_backup_timer = setInterval(() => backup_now(db), 60 * 60_000);
	g.__tdv_backup_timer.unref?.();
});
