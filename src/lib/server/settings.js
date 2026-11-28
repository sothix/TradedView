// @ts-check
/** @typedef {InstanceType<typeof import('better-sqlite3')>} Db */
/**
 * Settings: rows of the `settings` table, each a JSON value, with the defaults here. (Connections and secrets
 * are in `options` instead - never sent to a page.)
 */

export const DEFAULTS = {
	/** the time zone times are shown in: the computer's own until one is picked in Settings */
	time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
	/** where an alert goes when it's made (each alert can change it) */
	alert_channels: { app: true, email: false, telegram: false },
	/** Telegram is written but OFF until the user turns it on (the user, 24 Nov 2026) */
	telegram_enabled: false,
	/** e-mail alerts: on once Gmail is connected and this is ticked */
	email_enabled: false,
	/** the address e-mail alerts are sent to */
	alert_email_to: '',
	/** the chart as last left: symbol, timeframe, indicators */
	chart: {
		tv_symbol: 'NASDAQ:AAPL',
		tf: '1D',
		chart_type: 'candles',
		indicators: [
			{ id: 'vol', type: 'volume', inputs: { ma_length: 20, show_ma: false }, visible: true },
			{
				id: 'dy',
				type: 'dividend_yield',
				inputs: { c_switch: false, current_div_amount: 16, dividend_frequency_switch: false, dividend_frequency_lock: 2, ttm_switch: false, median_switch: true },
				visible: true
			}
		]
	},
	/** the watchlist open on the right */
	active_watchlist_id: 0,
	/** starred watchlists, in order: circles under the list's name, one click to open (TradingView's) */
	starred_watchlists: /** @type {number[]} */ ([]),
	/** how much of the right-hand panel the watchlist has, the symbol's details the rest (the line between them
	 * is dragged - the user, 24 Nov 2026: "make sure there is at last 20% showing of each") */
	watch_split: 0.6,
	/** the right-hand panel: 'watchlist' | 'alerts' | '' (closed) */
	right_panel: 'watchlist'
};

/** @typedef {typeof DEFAULTS} Settings */

/** @param {Db} db @returns {Settings} */
export function get_settings(db) {
	/** @type {any} */
	const out = structuredClone(DEFAULTS);
	for (const row of /** @type {{ key: string, value: string }[]} */ (db.prepare('SELECT key, value FROM settings').all())) {
		if (!(row.key in DEFAULTS)) continue;
		try {
			out[row.key] = JSON.parse(row.value);
		} catch {
			// a broken value: the default
		}
	}
	return out;
}

/**
 * @template {keyof Settings} K
 * @param {Db} db @param {K} key @returns {Settings[K]}
 */
export function get_setting(db, key) {
	return get_settings(db)[key];
}

/**
 * @template {keyof Settings} K
 * @param {Db} db @param {K} key @param {Settings[K]} value
 */
export function set_setting(db, key, value) {
	if (!(key in DEFAULTS)) throw new Error(`no such setting: ${String(key)}`);
	db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(String(key), JSON.stringify(value));
}

/** A secret / connection from `options` (JSON), or the fallback. @param {Db} db @param {string} key @param {any} [fallback] */
export function get_option(db, key, fallback = null) {
	/** @type {any} */
	const row = db.prepare('SELECT value FROM options WHERE key = ?').get(key);
	if (!row) return fallback;
	try {
		return JSON.parse(row.value);
	} catch {
		return fallback;
	}
}

/** @param {Db} db @param {string} key @param {any} value (null deletes it) */
export function set_option(db, key, value) {
	if (value === null || value === undefined) db.prepare('DELETE FROM options WHERE key = ?').run(key);
	else db.prepare('INSERT INTO options (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));
}

/** The watchlist's share of the right-hand panel: 20% to 80%, so each part keeps a fifth. @param {any} v */
export function clean_split(v) {
	const x = Number(v);
	return Number.isFinite(x) ? Math.round(Math.min(0.8, Math.max(0.2, x)) * 1000) / 1000 : 0.6;
}
