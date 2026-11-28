// @ts-check
/** @typedef {InstanceType<typeof import('better-sqlite3')>} Db */
/**
 * A symbol's dividends and earnings, for the chart's D and E markers (the user, 24 Nov 2026: "you also see the
 * dividend dates and earning dates when you have zoomed in enough, can you show these"). A dividend: its
 * ex-date and amount (the `dividends` the bars bring, in the main currency) and its payment date where Yahoo
 * has said it (kept in `dividend_dates` - Yahoo only tells the next one, so past ones show none until the app
 * has seen them). Earnings: Yahoo's calendar, and its next date as each is announced.
 */
import * as yahoo from './sources/yahoo.js';
import { dividends_of } from './bars.js';
import { found_splits_of, price_factor } from './splits.js';
import { rns_facts, with_declarations } from './rns.js';
import { symbol_by_id } from './symbols.js';
import { fundamentals_of } from './fundamentals.js';

const STALE_MS = 12 * 3600_000;
const DAY = 86400;

/** @param {number} t unix seconds -> 00:00 UTC of its day */
const day_of = (t) => Math.floor(t / DAY) * DAY;

/**
 * Keeps what Yahoo's calendar says: the next earnings date(s), the next ex-date and its payment date (a payment
 * date belongs to the last ex-date within 90 days before it).
 * @param {Db} db @param {number} symbol_id @param {{ earnings: number[], ex_dividend: number | null, pay_date: number | null }} cal
 */
export function store_calendar(db, symbol_id, cal) {
	db.transaction(() => {
		for (const t of cal.earnings) {
			db.prepare('INSERT INTO earnings (symbol_id, day, time) VALUES (?, ?, ?) ON CONFLICT(symbol_id, day) DO UPDATE SET time = excluded.time').run(symbol_id, day_of(t), t);
		}
		if (cal.ex_dividend != null) db.prepare('INSERT OR IGNORE INTO dividend_dates (symbol_id, ex_day) VALUES (?, ?)').run(symbol_id, day_of(cal.ex_dividend));
		if (cal.pay_date != null) {
			const pay = day_of(cal.pay_date);
			const ex_days = [
				...(/** @type {any[]} */ (db.prepare('SELECT ex_date FROM dividends WHERE symbol_id = ?').all(symbol_id)).map((r) => Date.parse(`${r.ex_date}T00:00:00Z`) / 1000)),
				...(/** @type {any[]} */ (db.prepare('SELECT ex_day FROM dividend_dates WHERE symbol_id = ?').all(symbol_id)).map((r) => r.ex_day))
			].filter((d) => d < pay && pay - d <= 90 * DAY);
			const ex = ex_days.length ? Math.max(...ex_days) : null;
			if (ex != null) db.prepare('INSERT INTO dividend_dates (symbol_id, ex_day, pay_day) VALUES (?, ?, ?) ON CONFLICT(symbol_id, ex_day) DO UPDATE SET pay_day = excluded.pay_day').run(symbol_id, ex, pay);
		}
	})();
}

/** @param {Db} db @param {number} symbol_id @param {{ time: number, eps_estimate: number | null, eps_actual: number | null }[]} rows */
export function store_earnings(db, symbol_id, rows) {
	const put = db.prepare(
		`INSERT INTO earnings (symbol_id, day, time, eps_estimate, eps_actual) VALUES (?, ?, ?, ?, ?)
		ON CONFLICT(symbol_id, day) DO UPDATE SET time = excluded.time, eps_estimate = COALESCE(excluded.eps_estimate, eps_estimate), eps_actual = COALESCE(excluded.eps_actual, eps_actual)`
	);
	db.transaction(() => {
		for (const r of rows) put.run(symbol_id, day_of(r.time), r.time, r.eps_estimate, r.eps_actual);
	})();
}

/** a quarter's label -> its last day (00:00 UTC): "3Q2026" -> 30 Sep 2026 @param {string} p */
const label_end = (p) => {
	const m = /^(\d)Q(\d{4})$/.exec(String(p || ''));
	return m ? Date.UTC(Number(m[2]), Number(m[1]) * 3, 0) / 1000 : null;
};

/**
 * Yahoo's last quarters' EPS (actual against estimate - the details panel's EPS dots) onto the E markers: each
 * quarter on the first results day within 120 days after its end (the user, 25 Nov 2026: "none of the E's have
 * reported eps?"). The quarters' ends come from Yahoo's own quarterly statement when it has as many (a financial
 * year that isn't the calendar's), else from the label. What an E already has is kept. (Pure - tested.)
 * @param {{ day: number, eps_estimate: number | null, eps_actual: number | null, period?: string }[]} earnings
 * @param {{ period: string, actual: number | null, estimate: number | null }[]} eps oldest first
 * @param {string[]} quarter_ends Yahoo's quarterly statement's dates (YYYY-MM-DD), oldest first
 */
export function with_quarterly_eps(earnings, eps, quarter_ends) {
	if (!eps?.length) return earnings;
	const ends = quarter_ends.length >= eps.length ? quarter_ends.slice(-eps.length).map((d) => Date.parse(`${d}T00:00:00Z`) / 1000) : eps.map((q) => label_end(q.period));
	const out = earnings.map((e) => ({ ...e }));
	eps.forEach((q, k) => {
		const end = ends[k];
		if (end == null || (q.actual == null && q.estimate == null)) return;
		const e = out.filter((x) => x.day > end && x.day <= end + 120 * 86400).sort((a, b) => a.day - b.day)[0];
		if (!e) return;
		if (e.eps_actual == null) e.eps_actual = q.actual;
		if (e.eps_estimate == null) e.eps_estimate = q.estimate;
		e.period = e.period || q.period;
	});
	return out;
}

/**
 * What the chart draws. Dividends oldest first: { ex_day, amount (adjusted for later splits; null: announced,
 * not paid yet), paid (what was paid a share then, when a split makes it differ - TradingView's card shows
 * both: DEC 30 Nov 2023 "Amount 0.044, Adjusted amount 0.875"), pay_day }; earnings: { day, time,
 * eps_estimate, eps_actual }; splits: { day, numerator, denominator, source, found } (found: not in the price
 * source's data, so the app adjusts the prices before it).
 * @param {Db} db @param {number} symbol_id
 */
export function events_of(db, symbol_id) {
	const pay = new Map(/** @type {any[]} */ (db.prepare('SELECT ex_day, pay_day FROM dividend_dates WHERE symbol_id = ?').all(symbol_id)).map((r) => [r.ex_day, r.pay_day]));
	const found = found_splits_of(db, symbol_id);
	const splits = [
		...(/** @type {any[]} */ (db.prepare('SELECT date, numerator, denominator FROM splits WHERE symbol_id = ?').all(symbol_id)).map((s) => ({ ...s, source: 'price source', found: false }))),
		...found.map((s) => ({ date: s.date, numerator: s.numerator, denominator: s.denominator, source: s.source || '', found: true }))
	].sort((a, b) => a.date.localeCompare(b.date));
	/** @type {Map<number, { ex_day: number, amount: number | null, paid: number | null, pay_day: number | null }>} */
	const divs = new Map();
	for (const r of dividends_of(db, symbol_id)) {
		const ex_day = Date.parse(`${r.ex_date}T00:00:00Z`) / 1000;
		const f = splits.filter((s) => s.date > r.ex_date).reduce((m, s) => m * price_factor(s), 1);
		divs.set(ex_day, { ex_day, amount: r.amount, paid: f === 1 ? null : Math.round((r.amount / f) * 1e8) / 1e8, pay_day: pay.get(ex_day) ?? null });
	}
	// an ex-date Yahoo has announced whose dividend isn't in the bars yet
	for (const [ex_day, pay_day] of pay) if (!divs.has(ex_day)) divs.set(ex_day, { ex_day, amount: null, paid: null, pay_day: pay_day ?? null });
	// what the London announcements add (rns.js): payment dates, a dividend declared before the data has it,
	// results days (an E with no EPS) where Yahoo has none within 3 days
	const sym = symbol_by_id(db, symbol_id);
	const facts = rns_facts(db, sym);
	const earnings = /** @type {{ day: number, time: number, eps_estimate: number | null, eps_actual: number | null, from?: string, reported?: any, summary?: string | null, url?: string }[]} */ (
		db.prepare('SELECT day, time, eps_estimate, eps_actual FROM earnings WHERE symbol_id = ? ORDER BY day').all(symbol_id)
	);
	for (const r of facts.results) {
		const day = Date.parse(`${r.day}T00:00:00Z`) / 1000;
		// the results announcement itself: what Claude took from it goes on the E card
		const read = r.from === 'results' ? { reported: r.figures || null, summary: r.summary || null, url: r.url } : {};
		const near = earnings.find((e) => Math.abs(e.day - day) <= 3 * 86400);
		if (near) Object.assign(near, read);
		else earnings.push({ day, time: day + 7 * 3600, eps_estimate: null, eps_actual: null, from: 'rns', ...read });
	}
	const f = fundamentals_of(db, symbol_id);
	const quarterly = with_quarterly_eps(earnings.sort((a, b) => a.day - b.day), f?.eps || [], (f?.income?.quarterly || []).map((/** @type {any} */ q) => q.date));
	return {
		splits: splits.map((s) => ({ day: Date.parse(`${s.date}T00:00:00Z`) / 1000, numerator: s.numerator, denominator: s.denominator, source: s.source, found: s.found })),
		dividends: with_declarations([...divs.values()].sort((a, b) => a.ex_day - b.ex_day), facts.declarations, sym?.currency || ''),
		earnings: quarterly
	};
}

/**
 * Asks Yahoo again when the last time is over 12 hours ago (stocks and funds on Yahoo only). A failure is kept,
 * not thrown: the chart shows what is here.
 * @param {Db} db @param {any} sym a symbols row @param {{ calendar?: typeof yahoo.calendar, earnings?: typeof yahoo.earnings, now?: number }} [o]
 */
export async function refresh_events(db, sym, o = {}) {
	const now = o.now ?? Date.now();
	if (sym.source !== 'yahoo' || !sym.yahoo_symbol || !['stock', 'fund', 'etf'].includes(sym.sec_type || 'stock')) return false;
	/** @type {any} */
	const last = db.prepare('SELECT at FROM event_fetches WHERE symbol_id = ?').get(sym.id);
	if (last && now - last.at < STALE_MS) return false;
	let error = null;
	try {
		const [cal, past] = await Promise.all([(o.calendar || yahoo.calendar)(sym.yahoo_symbol), (o.earnings || yahoo.earnings)(sym.yahoo_symbol)]);
		store_earnings(db, sym.id, past);
		store_calendar(db, sym.id, cal);
	} catch (/** @type {any} */ e) {
		// Yahoo said too many requests (or is paused, sources/http.js): asked again next time, not in 12 hours
		if (e?.status === 429) return false;
		error = String(e?.message || e).slice(0, 200);
	}
	db.prepare('INSERT INTO event_fetches (symbol_id, at, error) VALUES (?, ?, ?) ON CONFLICT(symbol_id) DO UPDATE SET at = excluded.at, error = excluded.error').run(sym.id, now, error);
	return !error;
}
