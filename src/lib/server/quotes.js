// @ts-check
/** @typedef {InstanceType<typeof import('better-sqlite3')>} Db */
/**
 * Latest prices (the watchlist's Last / Chg / Chg%, and what the alerts check). Every 30 seconds the server
 * asks for the symbols that matter right now - the chart's, the open watchlist's and every symbol with an
 * active alert - Yahoo 20 at a time, the Moscow Exchange one by one; IBKR symbols stream while the gateway is
 * connected. Each new price goes into `quotes`, today's bar, the live feed and the alert engine.
 */
import { market_open } from './market_hours.js';
import { on_pause_change } from './sources/http.js';
import * as yahoo from './sources/yahoo.js';
import * as moex from './sources/moex.js';
import * as ibkr from './ibkr.js';
import { apply_price } from './bars.js';
import { send_live } from './live.js';
import { get_settings } from './settings.js';
import { register_service } from './services.js';

const g = /** @type {any} */ (globalThis);
/** @type {{ timer: any, streams: Map<number, () => void>, listeners: Set<(q: any[]) => void>, asked: Map<number, number> }} asked: when each symbol's price was last asked for */
const state = g.__tdv_quotes || (g.__tdv_quotes = { timer: null, streams: new Map(), listeners: new Set(), asked: new Map() });
// (a server started before `asked` was added)
if (!state.asked) state.asked = new Map();

/** A closed market's prices are asked for this often (an open one's every round: 30 s) */
export const CLOSED_EVERY_MS = 30 * 60_000;

/** Something that wants every new price (the alert engine). @param {(q: any[]) => void} fn */
export function on_quotes(fn) {
	state.listeners.add(fn);
	return () => state.listeners.delete(fn);
}

/**
 * Stores new quotes, moves today's bars, and tells the pages and the alert engine. (Tested.)
 * @param {Db} db @param {{ symbol_id: number, price: number, prev_close?: number | null, change?: number | null, change_pct?: number | null, volume?: number | null, at?: number, source: string, delayed?: boolean, open?: number | null, high?: number | null, low?: number | null }[]} list
 * @param {number} [now]
 */
export function record_quotes(db, list, now = Date.now()) {
	if (!list.length) return [];
	/** @type {any[]} */
	const out = [];
	db.transaction(() => {
		for (const q of list) {
			if (!(q.price > 0)) continue;
			/** @type {any} */
			const before = db.prepare('SELECT price, prev_close FROM quotes WHERE symbol_id = ?').get(q.symbol_id);
			const prev_close = q.prev_close ?? before?.prev_close ?? null;
			const change = q.change ?? (prev_close != null ? q.price - prev_close : null);
			const change_pct = q.change_pct ?? (prev_close ? ((q.price - prev_close) / prev_close) * 100 : null);
			const row = { symbol_id: q.symbol_id, price: q.price, prev_close, change, change_pct, volume: q.volume ?? null, at: q.at || Math.floor(now / 1000), source: q.source, delayed: q.delayed ? 1 : 0 };
			db.prepare(
				`INSERT INTO quotes (symbol_id, price, prev_close, change, change_pct, volume, at, source, delayed) VALUES (@symbol_id, @price, @prev_close, @change, @change_pct, @volume, @at, @source, @delayed)
				ON CONFLICT(symbol_id) DO UPDATE SET price = excluded.price, prev_close = excluded.prev_close, change = excluded.change, change_pct = excluded.change_pct,
				volume = COALESCE(excluded.volume, volume), at = excluded.at, source = excluded.source, delayed = excluded.delayed`
			).run(row);
			apply_price(db, q.symbol_id, q.price, q.at ? q.at * 1000 : now, { open: q.open, high: q.high, low: q.low, volume: q.volume });
			out.push({ ...row, open: q.open ?? null, high: q.high ?? null, low: q.low ?? null, before: before?.price ?? null });
		}
	})();
	if (out.length) {
		send_live({ type: 'quotes', quotes: out.map(({ before, ...q }) => q) });
		for (const fn of state.listeners) {
			try {
				fn(out);
			} catch (e) {
				console.error('quotes listener:', e);
			}
		}
	}
	return out;
}

/**
 * The symbols whose prices are wanted now: the chart's, the open watchlist's, every one with an active alert.
 * @param {Db} db @returns {any[]} symbols rows
 */
export function wanted_symbols(db) {
	const s = get_settings(db);
	return /** @type {any[]} */ (
		db
			.prepare(
				`SELECT DISTINCT s.* FROM symbols s WHERE s.status = 'ok' AND (
					s.tv_symbol = ?
					OR s.id IN (SELECT symbol_id FROM watchlist_items WHERE watchlist_id = ? AND symbol_id IS NOT NULL)
					OR s.id IN (SELECT symbol_id FROM alerts WHERE active = 1)
				)`
			)
			.all(s.chart.tv_symbol, s.active_watchlist_id)
	);
}

/**
 * Is a symbol's price to be asked for now? Its market open (market_hours.js): every round. Closed: once every
 * 30 minutes (the user, 24 Nov 2026: "slow it down when the markets are closed"), and always once after the
 * server starts.
 * @param {any} s a symbols row @param {number} now ms
 */
export function price_due(s, now) {
	if (market_open(s.exchange, now)) return true;
	const last = state.asked.get(s.id);
	return last == null || now - last >= CLOSED_EVERY_MS;
}

/**
 * Asks the sources for these symbols' prices (IBKR-streamed ones are skipped: they arrive by themselves) -
 * those whose turn it is (price_due).
 * @param {Db} db @param {any[]} symbols @param {{ yahoo?: any, moex?: any, now?: number }} [src] (tests)
 */
export async function poll_quotes(db, symbols, src = {}) {
	const y = src.yahoo || yahoo;
	const m = src.moex || moex;
	const now = src.now ?? Date.now();
	symbols = symbols.filter((s) => price_due(s, now));
	for (const s of symbols) state.asked.set(s.id, now);
	const by_yahoo = symbols.filter((s) => s.yahoo_symbol && s.source === 'yahoo' && !state.streams.has(s.id));
	/** @type {any[]} */
	const got = [];
	for (let i = 0; i < by_yahoo.length; i += 20) {
		const chunk = by_yahoo.slice(i, i + 20);
		try {
			const q = await y.quotes(chunk.map((s) => s.yahoo_symbol));
			for (const s of chunk) if (q[s.yahoo_symbol]) got.push({ symbol_id: s.id, ...q[s.yahoo_symbol], source: 'yahoo', delayed: true });
		} catch (/** @type {any} */ e) {
			// while Yahoo is paused (sources/http.js) every round fails at once: said once there, not here
			if (!e?.paused) console.error('Yahoo quotes:', e?.message);
		}
	}
	for (const s of symbols.filter((x) => x.source === 'moex')) {
		try {
			const q = await m.quote(s.moex_secid || s.ticker);
			if (q) got.push({ symbol_id: s.id, ...q, source: 'moex', delayed: true });
		} catch (e) {
			console.error('Moscow Exchange quote:', /** @type {any} */ (e).message);
		}
	}
	return record_quotes(db, got);
}

/** Keeps an IBKR stream open for each wanted symbol IBKR can serve, and closes the rest. @param {Db} db @param {any[]} symbols */
function sync_streams(db, symbols) {
	if (!ibkr.is_connected()) {
		for (const stop of state.streams.values()) stop();
		state.streams.clear();
		return;
	}
	// only what has no other source (the bonds): this IBKR login has delayed data for London (checked 24 Nov
	// 2026), so stocks stay on Yahoo
	const want = new Map(symbols.filter((s) => s.source === 'ibkr' && s.ibkr_con_id).map((s) => [s.id, s]));
	for (const [id, stop] of state.streams) {
		if (!want.has(id)) {
			stop();
			state.streams.delete(id);
		}
	}
	for (const [id, s] of want) {
		if (state.streams.has(id)) continue;
		state.streams.set(
			id,
			ibkr.ibkr_stream(s, (price, prev_close) => record_quotes(db, [{ symbol_id: id, price, prev_close, source: 'ibkr' }]))
		);
	}
}

/** One round: the wanted symbols' prices. @param {Db} db */
export async function quotes_round(db) {
	const symbols = wanted_symbols(db);
	sync_streams(db, symbols);
	await poll_quotes(db, symbols);
}

register_service('quotes', (db) => {
	if (state.timer) return;
	// a source paused / working again: the pages' status bar
	on_pause_change((paused) => send_live({ type: 'sources', paused }));
	const tick = () => quotes_round(db).catch((e) => console.error('quotes:', e));
	setTimeout(tick, 2000);
	state.timer = setInterval(tick, 30000);
	state.timer.unref?.();
});
