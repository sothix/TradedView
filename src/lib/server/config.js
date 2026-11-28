// @ts-check
/**
 * Everything that differs between computers comes from the environment (README.md):
 * no fixed paths in the code. The server's settings are the service's environment; for `npm run dev` they can
 * be in `.env` (read here - a value already in the environment wins). Tests read nothing (`node --test` sets
 * NODE_TEST_CONTEXT).
 */
import fs from 'node:fs';
import path from 'node:path';

if (!process.env.NODE_TEST_CONTEXT && fs.existsSync('.env')) {
	try {
		process.loadEnvFile('.env');
	} catch {
		// a broken .env: the defaults below
	}
}

const env = process.env;

/** where the database, its WAL files and the backups live */
export const DATA_DIR = path.resolve(env.DATA_DIR || './data');
export const DB_PATH = path.join(DATA_DIR, 'tradedview.sqlite');
export const BACKUP_DIR = path.join(DATA_DIR, 'backups');

/** IB Gateway (the ibga container, API on 4003). Read-only - nothing here places an order. */
export const IBKR = {
	enabled: env.IBKR_ENABLED !== '0',
	host: env.IBKR_HOST || '127.0.0.1',
	port: Number(env.IBKR_PORT || 4003),
	// another program on the same gateway needs another id, or IBKR refuses the second connection
	client_id: Number(env.IBKR_CLIENT_ID || 301)
};

/** `npm run dev` on this computer: no login for a browser on the same computer (TDV_DEV_NO_LOGIN=1). */
export const DEV_NO_LOGIN = env.TDV_DEV_NO_LOGIN === '1';
