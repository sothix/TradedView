// @ts-check
/** @typedef {InstanceType<typeof import('better-sqlite3')>} Db */
/** @typedef {import('./sources/yahoo.js').Bar} Bar */
/**
 * Bars for the chart, cached in the `bars` table: the first time a symbol is opened at a timeframe its whole
 * history (as far as the source goes) is fetched once; after that only the newest bars are asked for, at most
 * every few minutes. 4h bars are built from 1h ones, weekly and monthly from daily ones, so they always agree
 * with each other and the source is asked less.
 *
 * Sources: the symbol's `source` (yahoo / moex / fred / ibkr). A daily Yahoo fetch also brings the
 * dividends and splits (stored, for the dividend yield indicator).
 */
import * as yahoo from './sources/yahoo.js';
import * as moex from './sources/moex.js';
import * as fred from './sources/fred.js';
import * as ibkr from './ibkr.js';
import { adjust_bars, adjust_dividends, found_splits_of, find_missing_splits, splits_checked } from './splits.js';
import { send_live } from './live.js';

/** how long a chart with bars cached waits for the source before it shows them (the source's go on, and the page is told) */
const WAIT_MS = 3000;

/** The timeframes the chart offers (TradingView's names), what each is built from, and its length. */
export const TIMEFRAMES = {
	'1m': { base: '1m', seconds: 60, label: '1m' },
	'5m': { base: '5m', seconds: 300, label: '5m' },
	'15m': { base: '15m', seconds: 900, label: '15m' },
	'30m': { base: '30m', seconds: 1800, label: '30m' },
	'1h': { base: '1h', seconds: 3600, label: '1h' },
	'4h': { base: '1h', seconds: 14400, label: '4h' },
	'1D': { base: '1D', seconds: 86400, label: 'D' },
	'1W': { base: '1D', seconds: 7 * 86400, label: 'W' },
	'1M': { base: '1D', seconds: 30 * 86400, label: 'M' }
};

/** How long a cached timeframe is fresh before the newest bars are asked for again (ms). */
const FRESH_MS = { '1m': 60e3, '5m': 120e3, '15m': 180e3, '30m': 300e3, '1h': 300e3, '1D': 600e3 };

/** what each source can give directly */
const SOURCE_TFS = {
	yahoo: ['1m', '5m', '15m', '30m', '1h', '1D'],
	ibkr: ['1m', '5m', '15m', '30m', '1h', '1D'],
	moex: ['1m', '1h', '1D'],
	fred: ['1D']
};

/**
 * Builds longer bars from shorter ones (pure - tested).
 * - '1W': weeks start on Monday (TradingView's), the bar is at the Monday
 * - '1M': calendar months, the bar is at the 1st
 * - '4h': four 1h bars at a time from the first bar of each day (TradingView's session-based 4h)
 * @param {Bar[]} bars sorted @param {string} tf
 * @returns {Bar[]}
 */
export function aggregate(bars, tf) {
	/** @type {(t: number, i: number) => number} */
	let key;
	if (tf === '1W') key = (t) => t - (((new Date(t * 1000).getUTCDay() + 6) % 7) * 86400);
	else if (tf === '1M') key = (t) => {
		const d = new Date(t * 1000);
		return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000;
	};
	else if (tf === '4h') {
		/** @type {Map<number, number>} the first bar of each day */
		const first = new Map();
		for (const b of bars) {
			const day = Math.floor(b.t / 86400);
			if (!first.has(day)) first.set(day, b.t);
		}
		key = (t) => {
			const start = /** @type {number} */ (first.get(Math.floor(t / 86400)));
			return start + Math.floor((t - start) / 14400) * 14400;
		};
	} else return bars;
	/** @type {Bar[]} */
	const out = [];
	let i = 0;
	for (const b of bars) {
		const k = key(b.t, i++);
		const last = out[out.length - 1];
		if (last && last.t === k) {
			last.h = Math.max(last.h, b.h);
			last.l = Math.min(last.l, b.l);
			last.c = b.c;
			last.v += b.v;
		} else out.push({ t: k, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
	}
	return out;
}

/** @param {Db} db @param {number} symbol_id @param {string} tf @param {Bar[]} bars */
export function store_bars(db, symbol_id, tf, bars) {
	const put = db.prepare('INSERT INTO bars (symbol_id, tf, t, o, h, l, c, v) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(symbol_id, tf, t) DO UPDATE SET o = excluded.o, h = excluded.h, l = excluded.l, c = excluded.c, v = excluded.v');
	db.transaction(() => {
		for (const b of bars) put.run(symbol_id, tf, b.t, b.o, b.h, b.l, b.c, b.v);
	})();
}

/**
 * Dividends and splits as the source has them now (replacing the source's earlier ones).
 * @param {Db} db @param {number} symbol_id @param {{ ex_date: string, amount: number }[]} dividends
 * @param {{ date: string, numerator: number, denominator: number }[]} splits @param {string} source
 */
export function store_events(db, symbol_id, dividends, splits, source) {
	db.transaction(() => {
		for (const d of dividends) db.prepare('INSERT INTO dividends (symbol_id, ex_date, amount, source) VALUES (?, ?, ?, ?) ON CONFLICT(symbol_id, ex_date) DO UPDATE SET amount = excluded.amount, source = excluded.source').run(symbol_id, d.ex_date, d.amount, source);
		for (const s of splits) db.prepare('INSERT INTO splits (symbol_id, date, numerator, denominator) VALUES (?, ?, ?, ?) ON CONFLICT(symbol_id, date) DO UPDATE SET numerator = excluded.numerator, denominator = excluded.denominator').run(symbol_id, s.date, s.numerator, s.denominator);
	})();
}

/**
 * A dividend the source lists twice counts once: the same amount within 7 days (Yahoo's DEC has Aug 2024 and
 * Feb 2025 each twice, a day apart - checked in its own feed, 24 Nov 2026; DEC has two listings). The first
 * is kept. (Pure - tested.)
 * @template {{ ex_date: string, amount: number }} D @param {D[]} list oldest first @returns {D[]}
 */
export function merge_dividends(list) {
	/** @type {D[]} */
	const out = [];
	for (const d of list) {
		const prev = out[out.length - 1];
		const close = prev && Date.parse(d.ex_date) - Date.parse(prev.ex_date) <= 7 * 86400000 && Math.abs(d.amount - prev.amount) <= Math.abs(prev.amount) * 0.005;
		if (!close) out.push(d);
	}
	return out;
}

/**
 * A symbol's dividends, oldest first: duplicates merged, and adjusted for a split found elsewhere whose
 * dividends had not been (splits.js). Amounts in the main currency.
 * @param {Db} db @param {number} symbol_id
 */
export function dividends_of(db, symbol_id) {
	const rows = /** @type {{ ex_date: string, amount: number }[]} */ (db.prepare('SELECT ex_date, amount FROM dividends WHERE symbol_id = ? ORDER BY ex_date').all(symbol_id));
	return adjust_dividends(merge_dividends(rows), found_splits_of(db, symbol_id));
}

/** @param {Db} db @param {number} symbol_id */
export function splits_of(db, symbol_id) {
	return /** @type {{ date: string, numerator: number, denominator: number }[]} */ (db.prepare('SELECT date, numerator, denominator FROM splits WHERE symbol_id = ? ORDER BY date').all(symbol_id));
}

/**
 * Fetches a symbol's bars at a base timeframe from its source.
 * @param {any} sym @param {string} tf @param {number} from @param {number} to
 * @param {{ yahoo?: typeof yahoo, moex?: typeof moex, fred?: typeof fred, ibkr?: typeof ibkr }} [src] (tests)
 * @returns {Promise<{ bars: Bar[], dividends: any[], splits: any[] }>}
 */
export async function fetch_bars(sym, tf, from, to, src = {}) {
	const y = src.yahoo || yahoo;
	const m = src.moex || moex;
	const f = src.fred || fred;
	const i = src.ibkr || ibkr;
	// IBKR first for what only it has (bonds), and for stocks when it's connected and the stock has no Yahoo
	if (sym.source === 'ibkr' || (!sym.yahoo_symbol && i.is_connected() && sym.ibkr_contract)) {
		return { bars: await i.ibkr_bars(sym, tf, from), dividends: [], splits: [] };
	}
	if (sym.source === 'moex') return m.chart(sym.moex_secid || sym.ticker, tf, from, to);
	if (sym.source === 'fred') return f.chart(sym.ticker, from);
	if (sym.yahoo_symbol) return y.chart(sym.yahoo_symbol, tf, from, to);
	throw Object.assign(new Error(`${sym.tv_symbol} has no price source yet`), { status: 404 });
}

/** @param {any} sym */
const source_of = (sym) => (sym.source === 'ibkr' ? 'ibkr' : sym.source === 'moex' ? 'moex' : sym.source === 'fred' ? 'fred' : 'yahoo');

/** in-flight fetches, so two requests for the same bars share one */
const g = /** @type {any} */ (globalThis);
/** @type {Map<string, Promise<void>>} */
const in_flight = g.__tdv_bar_fetches || (g.__tdv_bar_fetches = new Map());

/**
 * Makes sure the cache has a symbol's bars at a base timeframe, fresh enough.
 * @param {Db} db @param {any} sym @param {string} base @param {{ now?: number, force?: boolean, src?: any }} [o]
 */
export async function refresh(db, sym, base, o = {}) {
	const now = o.now ?? Date.now();
	/** @type {any} */
	const f = db.prepare('SELECT * FROM bar_fetches WHERE symbol_id = ? AND tf = ?').get(sym.id, base);
	if (f && !o.force && now - f.fetched_at < (/** @type {any} */ (FRESH_MS)[base] ?? 600e3)) return;
	const key = `${sym.id}:${base}`;
	const running = in_flight.get(key);
	if (running) return running;
	const job = (async () => {
		const to = Math.floor(now / 1000) + 86400;
		// the first time: everything; afterwards: a little before the last bar, so it gets corrected
		const from = f?.last_t ? f.last_t - 10 * (/** @type {any} */ (TIMEFRAMES)[base]?.seconds || 86400) : 0;
		let r = await fetch_bars(sym, base, from, to, o.src);
		// a split the source didn't have before (review, 25 Nov 2026): Yahoo has adjusted its whole history for it,
		// so the bars cached before it are at the old prices (a cliff on the chart, the dividend yield off by the
		// split). Everything is fetched again, and the cache of every timeframe starts afresh.
		const has_split = db.prepare('SELECT 1 FROM splits WHERE symbol_id = ? AND date = ?');
		if (f && base === '1D' && (r.splits || []).some((s) => !has_split.get(sym.id, s.date))) {
			r = await fetch_bars(sym, base, 0, to, o.src);
			db.transaction(() => {
				db.prepare('DELETE FROM bars WHERE symbol_id = ?').run(sym.id);
				db.prepare('DELETE FROM bar_fetches WHERE symbol_id = ? AND tf != ?').run(sym.id, base);
				// one the app had found itself (splits.js) that the source has now: its prices allow for it - not twice
				for (const x of r.splits || []) db.prepare("DELETE FROM found_splits WHERE symbol_id = ? AND ABS(julianday(date) - julianday(?)) <= 7").run(sym.id, x.date);
			})();
		}
		store_bars(db, sym.id, base, r.bars);
		if (base === '1D' && (r.dividends?.length || r.splits?.length)) store_events(db, sym.id, r.dividends || [], r.splits || [], source_of(sym));
		/** @type {any} */
		const span = db.prepare('SELECT MIN(t) first_t, MAX(t) last_t FROM bars WHERE symbol_id = ? AND tf = ?').get(sym.id, base);
		db.prepare(
			`INSERT INTO bar_fetches (symbol_id, tf, source, fetched_at, first_t, last_t) VALUES (?, ?, ?, ?, ?, ?)
			ON CONFLICT(symbol_id, tf) DO UPDATE SET source = excluded.source, fetched_at = excluded.fetched_at, first_t = excluded.first_t, last_t = excluded.last_t`
		).run(sym.id, base, source_of(sym), now, span.first_t, span.last_t);
		// once a symbol's daily bars are here: a split its source's prices miss (splits.js)? A failure (Yahoo
		// paused, offline) leaves it for next time.
		if (base === '1D' && source_of(sym) === 'yahoo' && !splits_checked(db, sym.id)) {
			await find_missing_splits(db, sym).catch((/** @type {any} */ e) => e?.status === 429 || e?.status === 599 || console.warn(`${sym.tv_symbol} splits:`, e?.message));
		}
	})();
	in_flight.set(key, job);
	try {
		await job;
	} finally {
		in_flight.delete(key);
	}
}

/**
 * The chart's bars: from the cache (refreshed first), built up to the timeframe asked for.
 * @param {Db} db @param {any} sym @param {string} tf @param {{ before?: number, limit?: number, now?: number, src?: any, wait_ms?: number }} [o]
 * @returns {Promise<{ bars: Bar[], more: boolean, stale?: string, updating?: boolean }>}
 */
export async function get_bars(db, sym, tf, o = {}) {
	const def = /** @type {any} */ (TIMEFRAMES)[tf];
	if (!def) throw Object.assign(new Error(`No such timeframe: ${tf}`), { status: 400 });
	const base = def.base;
	const can = /** @type {any} */ (SOURCE_TFS)[source_of(sym)] || [];
	if (!can.includes(base)) throw Object.assign(new Error(`${sym.tv_symbol}: ${def.label} bars aren't available from ${source_of(sym)}`), { status: 400 });
	let stale = '';
	let updating = false;
	const have = !!db.prepare('SELECT 1 FROM bars WHERE symbol_id = ? AND tf = ? LIMIT 1').get(sym.id, base);
	const job = refresh(db, sym, base, { now: o.now, src: o.src });
	try {
		if (!have) await job;
		else {
			// bars cached: a slow source (IBKR's history can take a minute) doesn't hold the chart - it shows what's
			// here, and the page is told when the new ones are in (live "changed bars")
			/** @type {any} */
			let timer;
			const late = new Promise((ok) => (timer = setTimeout(() => ok('late'), o.wait_ms ?? WAIT_MS)));
			const r = await Promise.race([job, late]).finally(() => clearTimeout(timer));
			if (r === 'late') {
				updating = true;
				job.then(() => send_live({ type: 'changed', what: 'bars', symbol_id: sym.id, tf: base }), () => {});
			}
		}
	} catch (/** @type {any} */ e) {
		// the source is down: what's cached still shows, with a note
		if (!have) throw e;
		stale = String(e?.message || e);
	}
	const limit = Math.min(o.limit ?? 5000, 20000);
	const before = o.before ?? 4e9;
	// enough base bars for `limit` bars of the timeframe asked for
	const factor = tf === '1W' ? 6 : tf === '1M' ? 23 : tf === '4h' ? 8 : 1;
	// prices before a split the source missed are adjusted here, as read (the cache keeps the source's own)
	const rows = adjust_bars(/** @type {Bar[]} */ (db.prepare('SELECT t, o, h, l, c, v FROM bars WHERE symbol_id = ? AND tf = ? AND t < ? ORDER BY t DESC LIMIT ?').all(sym.id, base, before, limit * factor + factor)).reverse(), found_splits_of(db, sym.id));
	let bars = aggregate(rows, tf);
	// a partly-read first week / month / 4h block would be wrong: drop it unless it's all there is
	const more = rows.length >= limit * factor + factor;
	if (more && bars.length > 1 && tf !== base) bars = bars.slice(1);
	if (bars.length > limit) bars = bars.slice(bars.length - limit);
	return { bars, more, ...(stale ? { stale } : {}), ...(updating ? { updating } : {}) };
}

/**
 * A new price for a symbol: today's bar (at every cached timeframe) takes it as its close, and its high / low.
 * A daily bar for a newer day than the cache has (Yahoo's London bars lag a day behind its quotes) is made
 * from the quote: the day's open / high / low when known. The source's own bar replaces it later.
 * @param {Db} db @param {number} symbol_id @param {number} price @param {number} [now] ms - when the price is from
 * @param {{ open?: number | null, high?: number | null, low?: number | null, volume?: number | null }} [day]
 */
export function apply_price(db, symbol_id, price, now = Date.now(), day = {}) {
	const rows = /** @type {any[]} */ (db.prepare('SELECT tf, MAX(t) t FROM bars WHERE symbol_id = ? GROUP BY tf').all(symbol_id));
	const sec = Math.floor(now / 1000);
	const daily = rows.find((r) => r.tf === '1D');
	const today = Math.floor(sec / 86400) * 86400;
	if (daily && today > daily.t && today - daily.t < 7 * 86400) {
		const o = day.open ?? price;
		db.prepare("INSERT INTO bars (symbol_id, tf, t, o, h, l, c, v) VALUES (?, '1D', ?, ?, ?, ?, ?, ?) ON CONFLICT(symbol_id, tf, t) DO NOTHING").run(
			symbol_id,
			today,
			o,
			Math.max(day.high ?? price, price, o),
			Math.min(day.low ?? price, price, o),
			price,
			day.volume ?? 0
		);
		daily.t = today;
		return apply_rest(db, symbol_id, price, sec, rows.filter((r) => r.tf !== '1D'));
	}
	return apply_rest(db, symbol_id, price, sec, rows);
}

/** @param {Db} db @param {number} symbol_id @param {number} price @param {number} sec @param {any[]} rows */
function apply_rest(db, symbol_id, price, sec, rows) {
	for (const r of rows) {
		const len = /** @type {any} */ (TIMEFRAMES)[r.tf]?.seconds || 86400;
		// only the bar that is still open (the price belongs to it)
		if (sec >= r.t && sec < r.t + len) {
			db.prepare('UPDATE bars SET c = ?, h = MAX(h, ?), l = MIN(l, ?) WHERE symbol_id = ? AND tf = ? AND t = ?').run(price, price, price, symbol_id, r.tf, r.t);
		}
	}
}
