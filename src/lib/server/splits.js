// @ts-check
/** @typedef {InstanceType<typeof import('better-sqlite3')>} Db */
/**
 * Splits the price source doesn't allow for (the user, 24 Nov 2026: "can we find splits elsewhere?"). Yahoo's
 * DEC (New York) has no split, but its prices jump from 0.85 to 17.10 on 5 Dec 2023 - DEC's 1-for-20 share
 * consolidation, which Yahoo's London listing DEC.L has (and TradingView: "Split: 1/20, Tue 05 Dec '23").
 *
 * Looked for once per symbol, the first time its daily bars are here (split_checks):
 *  1. an overnight jump of 4x (or a fall to a quarter) that holds the next day, with no split the source knows
 *  2. the company's other listings on Yahoo (by its name): a split within a week of the jump -> that one
 *  3. else a jump within 6% of a usual ratio (5, 10, 20 ...) -> that ratio, from the "price jump"
 * Prices before a found split are multiplied by denominator / numerator when read (bars.js get_bars); dividends
 * too, when they jumped with the prices (DEC's had already been adjusted: 0.88 before, 0.875 after).
 * Yahoo's own splits need nothing: its prices already allow for them.
 */
import * as yahoo from './sources/yahoo.js';

const DAY = 86400;
const RATIOS = [2, 3, 4, 5, 8, 10, 15, 20, 25, 30, 40, 50, 100, 200];

/** @typedef {{ date: string, numerator: number, denominator: number, source?: string, adjust_dividends?: number }} Split */

/** The price before a split times this = the price after it. @param {{ numerator: number, denominator: number }} s */
export const price_factor = (s) => s.denominator / s.numerator;

/** @param {string} ymd @returns {number} unix seconds */
const t_of = (ymd) => Date.parse(`${ymd}T00:00:00Z`) / 1000;
/** @param {number} t */
const ymd_of = (t) => new Date(t * 1000).toISOString().slice(0, 10);

/**
 * Overnight jumps that hold: close x4 or more (or a quarter or less) from one bar to the next, the bar after
 * within 2x of the new level and the bar before within 2x of the old. (Pure - tested.)
 * @param {{ t: number, c: number }[]} bars daily, oldest first @returns {{ t: number, ratio: number }[]}
 */
export function price_jumps(bars) {
	const out = [];
	for (let i = 1; i < bars.length; i++) {
		const a = bars[i - 1].c;
		const b = bars[i].c;
		if (!(a > 0 && b > 0)) continue;
		const r = b / a;
		if (r < 4 && r > 0.25) continue;
		// it holds the next day, and the day before wasn't itself a one-day spike (this the fall back from it)
		const next = bars[i + 1]?.c;
		if (next != null && (next / b > 2 || next / b < 0.5)) continue;
		const before = bars[i - 2]?.c;
		if (before != null && (a / before > 2 || a / before < 0.5)) continue;
		out.push({ t: bars[i].t, ratio: r });
	}
	return out;
}

/** A jump close to a usual split ratio -> that split, else null. (Pure - tested.) @param {number} r new price / old */
export function usual_split(r) {
	const k = r >= 1 ? r : 1 / r;
	const near = RATIOS.find((x) => Math.abs(k / x - 1) <= 0.06);
	if (!near) return null;
	// up = a consolidation (1 new for `near` old); down = a split (`near` new for 1)
	return r >= 1 ? { numerator: 1, denominator: near } : { numerator: near, denominator: 1 };
}

/**
 * Bars with the prices before each split adjusted (volume the other way). (Pure - tested.)
 * @template {{ t: number, o: number, h: number, l: number, c: number, v: number }} B
 * @param {B[]} bars @param {Split[]} splits @returns {B[]}
 */
export function adjust_bars(bars, splits) {
	if (!splits.length) return bars;
	const cuts = splits.map((s) => ({ t: t_of(s.date), f: price_factor(s) }));
	return bars.map((b) => {
		const f = cuts.reduce((m, c) => (b.t < c.t ? m * c.f : m), 1);
		return f === 1 ? b : { ...b, o: b.o * f, h: b.h * f, l: b.l * f, c: b.c * f, v: b.v / f };
	});
}

/**
 * Dividends before a split, adjusted as the prices are - only for a split whose dividends jumped with the
 * prices. (Pure - tested.)
 * @template {{ ex_date: string, amount: number }} D
 * @param {D[]} dividends @param {Split[]} splits @returns {D[]}
 */
export function adjust_dividends(dividends, splits) {
	const cuts = splits.filter((s) => s.adjust_dividends).map((s) => ({ d: s.date, f: price_factor(s) }));
	if (!cuts.length) return dividends;
	return dividends.map((x) => {
		const f = cuts.reduce((m, c) => (x.ex_date < c.d ? m * c.f : m), 1);
		return f === 1 ? x : { ...x, amount: Math.round(x.amount * f * 1e8) / 1e8 };
	});
}

/** @param {Db} db @param {number} symbol_id @returns {Split[]} */
export function found_splits_of(db, symbol_id) {
	return /** @type {Split[]} */ (db.prepare('SELECT date, numerator, denominator, source, adjust_dividends FROM found_splits WHERE symbol_id = ? ORDER BY date').all(symbol_id));
}

/** a company's name, plain, for matching its other listings @param {string} s */
const plain = (s) =>
	String(s || '')
		.toLowerCase()
		.replace(/\b(plc|inc|ltd|limited|corp|corporation|co|company|sa|ag|nv|group|holdings?)\b\.?/g, '')
		.replace(/[^a-z0-9]+/g, ' ')
		.trim();

/**
 * Looks for splits the source's prices miss, and keeps them. Once per symbol; a source saying "too many
 * requests" (status 429) throws, so it is tried again next time.
 * @param {Db} db @param {any} sym a symbols row
 * @param {{ search?: (q: string) => Promise<any[]>, chart?: (symbol: string, tf: string, from: number, to: number) => Promise<any>, now?: number }} [deps]
 * @returns {Promise<Split[]>} the ones found now
 */
export async function find_missing_splits(db, sym, deps = {}) {
	const search = deps.search || yahoo.search;
	const chart = deps.chart || yahoo.chart;
	const bars = /** @type {{ t: number, c: number }[]} */ (db.prepare("SELECT t, c FROM bars WHERE symbol_id = ? AND tf = '1D' ORDER BY t").all(sym.id));
	const known = /** @type {any[]} */ (db.prepare('SELECT date FROM splits WHERE symbol_id = ? UNION SELECT date FROM found_splits WHERE symbol_id = ?').all(sym.id, sym.id)).map((r) => t_of(r.date));
	const jumps = price_jumps(bars).filter((j) => !known.some((k) => Math.abs(k - j.t) <= 7 * DAY));
	/** @type {Split[]} */
	const found = [];
	/** @type {any[] | null} the company's other listings */
	let others = null;
	for (const j of jumps.slice(0, 5)) {
		/** @type {Split | null} */
		let s = null;
		if (others == null) {
			const name = plain(sym.name || '');
			const first = name.split(' ').slice(0, 2).join(' ');
			const hits = name ? await search(sym.name) : [];
			others = hits.filter((h) => h.symbol !== sym.yahoo_symbol && /equity|etf/i.test(h.type || '') && plain(h.name).startsWith(first)).slice(0, 4);
		}
		for (const o of others) {
			const r = await chart(o.symbol, '1D', j.t - 10 * DAY, j.t + 10 * DAY);
			const hit = (r.splits || []).find((/** @type {any} */ x) => Math.abs(t_of(x.date) - j.t) <= 7 * DAY);
			if (hit) {
				s = { date: ymd_of(j.t), numerator: hit.numerator, denominator: hit.denominator, source: o.symbol };
				break;
			}
		}
		if (!s) {
			const u = usual_split(j.ratio);
			if (u) s = { date: ymd_of(j.t), ...u, source: 'price jump' };
		}
		if (!s) continue;
		// dividends that jumped with the prices need adjusting too; already-adjusted ones (DEC's) don't
		/** @type {any} */
		const before = db.prepare('SELECT amount FROM dividends WHERE symbol_id = ? AND ex_date < ? ORDER BY ex_date DESC LIMIT 1').get(sym.id, s.date);
		/** @type {any} */
		const after = db.prepare('SELECT amount FROM dividends WHERE symbol_id = ? AND ex_date >= ? ORDER BY ex_date LIMIT 1').get(sym.id, s.date);
		const q = before?.amount > 0 && after?.amount > 0 ? after.amount / before.amount : 1;
		s.adjust_dividends = Math.abs(Math.log(q / price_factor(s))) < Math.abs(Math.log(q)) ? 1 : 0;
		found.push(s);
	}
	db.transaction(() => {
		for (const s of found)
			db.prepare('INSERT OR REPLACE INTO found_splits (symbol_id, date, numerator, denominator, source, adjust_dividends) VALUES (?, ?, ?, ?, ?, ?)').run(sym.id, s.date, s.numerator, s.denominator, s.source, s.adjust_dividends);
		db.prepare('INSERT INTO split_checks (symbol_id, checked_at, found) VALUES (?, ?, ?) ON CONFLICT(symbol_id) DO UPDATE SET checked_at = excluded.checked_at, found = excluded.found').run(sym.id, deps.now ?? Date.now(), found.length);
	})();
	return found;
}

/** Has this symbol been looked at? @param {Db} db @param {number} symbol_id */
export const splits_checked = (db, symbol_id) => !!db.prepare('SELECT 1 FROM split_checks WHERE symbol_id = ?').get(symbol_id);
