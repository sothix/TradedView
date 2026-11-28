// @ts-check
/** @typedef {InstanceType<typeof import('better-sqlite3')>} Db */
/**
 * The symbol details panel's Key stats, EPS, Dividends and Income statement (the user, 24 Nov 2026: "the
 * symbol should have the key stats section, dividends section if applicable and the income staement graph").
 * Key stats, EPS and the income statement are Yahoo's, kept in `fundamentals` and asked again at most once a
 * day, when the symbol's chart opens. The dividend figures are worked out here from the dividends the app has
 * (the same ones its dividend yield indicator uses).
 */
import * as yahoo from './sources/yahoo.js';
import { per_year_from_gaps } from '../indicators/dividend_yield.js';

const STALE_MS = 24 * 3600_000;
const DAY = 86400;

/**
 * The dividend section, from the dividends kept: paid in the last 12 months (TTM), how often (from the gaps
 * between the last ones), indicated = the last one times how often (or Yahoo's yearly rate when it has one) -
 * none when the next one is overdue by half a gap again (stopped? SEIT's last was in March 2026) - and the
 * next one where Yahoo has announced its ex-date. null when nothing was paid in two years. (Pure -
 * tested.) Amounts in the main currency; the page divides by the price for the yields.
 * @param {{ ex_day: number, amount: number | null, pay_day: number | null }[]} dividends oldest first
 * @param {number} now unix seconds @param {number | null} [yearly_rate] Yahoo's dividendRate
 */
export function dividend_stats(dividends, now, yearly_rate = null) {
	const paid = dividends.filter((d) => d.amount != null && d.ex_day <= now);
	if (!paid.length || now - paid[paid.length - 1].ex_day > 2 * 365 * DAY) return null;
	const ttm = paid.filter((d) => d.ex_day > now - 365 * DAY).reduce((a, d) => a + /** @type {number} */ (d.amount), 0);
	// the same rule as the dividend yield indicator's Smooth
	const per_year = per_year_from_gaps(paid.map((d) => d.ex_day)) ?? 1;
	const last_amount = /** @type {number} */ (paid[paid.length - 1].amount);
	const next = dividends.find((d) => d.ex_day > now) || null;
	const overdue = !next && now - paid[paid.length - 1].ex_day > 1.5 * (365 / per_year) * DAY;
	return {
		ttm: Math.round(ttm * 1e8) / 1e8,
		per_year,
		indicated: overdue ? null : Math.round((yearly_rate ?? last_amount * per_year) * 1e8) / 1e8,
		last_amount,
		last_ex_day: paid[paid.length - 1].ex_day,
		last_pay_day: paid[paid.length - 1].pay_day ?? null,
		next_amount: next ? (next.amount ?? Math.round(((yearly_rate ? yearly_rate / per_year : last_amount)) * 1e8) / 1e8) : null,
		next_ex_day: next?.ex_day ?? null,
		next_pay_day: next?.pay_day ?? null
	};
}

/**
 * Asks Yahoo again when the last time is over a day ago (stocks and funds on Yahoo only). A failure is kept,
 * not thrown; what was had before stays.
 * @param {Db} db @param {any} sym a symbols row @param {{ fetch?: typeof yahoo.fundamentals, now?: number, force?: boolean }} [o]
 */
export async function refresh_fundamentals(db, sym, o = {}) {
	const now = o.now ?? Date.now();
	if (sym.source !== 'yahoo' || !sym.yahoo_symbol || !['stock', 'fund', 'etf'].includes(sym.sec_type || 'stock')) return false;
	/** @type {any} */
	const last = db.prepare('SELECT fetched_at FROM fundamentals WHERE symbol_id = ?').get(sym.id);
	if (last && !o.force && now - last.fetched_at < STALE_MS) return false;
	try {
		const data = await (o.fetch || yahoo.fundamentals)(sym.yahoo_symbol);
		db.prepare('INSERT INTO fundamentals (symbol_id, data, fetched_at, error) VALUES (?, ?, ?, NULL) ON CONFLICT(symbol_id) DO UPDATE SET data = excluded.data, fetched_at = excluded.fetched_at, error = NULL').run(sym.id, JSON.stringify(data), now);
		return true;
	} catch (/** @type {any} */ e) {
		// Yahoo said too many requests (or is paused, sources/http.js): asked again next time, not in a day
		if (e?.status === 429) return false;
		db.prepare('INSERT INTO fundamentals (symbol_id, data, fetched_at, error) VALUES (?, NULL, ?, ?) ON CONFLICT(symbol_id) DO UPDATE SET fetched_at = excluded.fetched_at, error = excluded.error').run(sym.id, now, String(e?.message || e).slice(0, 200));
		return false;
	}
}

/** What was kept from Yahoo (null when nothing yet). @param {Db} db @param {number} symbol_id */
export function fundamentals_of(db, symbol_id) {
	/** @type {any} */
	const row = db.prepare('SELECT data, fetched_at FROM fundamentals WHERE symbol_id = ?').get(symbol_id);
	return row?.data ? { ...JSON.parse(row.data), fetched_at: row.fetched_at } : null;
}
