// @ts-check
/** @typedef {InstanceType<typeof import('better-sqlite3')>} Db */
/**
 * The background work of a running server: the IBKR connection, price updates, the alert engine and the
 * hourly safe copy of the database. Started once per server from hooks.server.js `init` (kept on globalThis:
 * a hot reload in development must not start a second set). Never started in tests.
 */
import { prune_sessions } from './auth.js';

const g = /** @type {any} */ (globalThis);

/** @type {{ name: string, start: (db: Db) => (void | (() => void)) }[]} */
const SERVICES = [];

/**
 * Adds a service (each module registers its own, so this file stays a list).
 * @param {string} name @param {(db: Db) => (void | (() => void))} start
 */
export function register_service(name, start) {
	if (!SERVICES.some((s) => s.name === name)) SERVICES.push({ name, start });
}

/** @param {Db} db */
export function start_services(db) {
	if (g.__tdv_services_started) return;
	g.__tdv_services_started = true;
	prune_sessions(db);
	const hourly = setInterval(() => prune_sessions(db), 60 * 60 * 1000);
	hourly.unref?.();
	for (const s of SERVICES) {
		try {
			s.start(db);
		} catch (e) {
			console.error(`service ${s.name} did not start:`, e);
		}
	}
}
