// @ts-check
import fs from 'node:fs';
import Database from 'better-sqlite3';
import { DATA_DIR, DB_PATH } from './config.js';
import { init_schema } from './schema.js';

/**
 * The database: one connection per server, kept on globalThis so Vite's hot reload of this module doesn't open
 * another (readme_ai.md rule). Tests never import this file: tests/helpers/route_db.js stands in for it.
 * @returns {InstanceType<typeof Database>}
 */
function open() {
	fs.mkdirSync(DATA_DIR, { recursive: true });
	const d = new Database(DB_PATH, process.env.SQL_DEBUG ? { verbose: console.log } : {});
	d.pragma('journal_mode = WAL');
	d.pragma('synchronous = NORMAL');
	init_schema(d);
	return d;
}

const g = /** @type {any} */ (globalThis);
/** @type {InstanceType<typeof Database>} */
const db = g.__tdv_db || (g.__tdv_db = open());

export default db;
