// @ts-check
/** @typedef {InstanceType<typeof import('better-sqlite3')>} Db */
/**
 * The Holdings watchlist (the user, 24 Nov 2026: "We could put my current stocks in a watch list and have the
 * bought lines already plotted"): the IBKR account's positions, each with a horizontal line at its average
 * cost ("Bought 10000 Average Cost" - the user's wording, 24 Nov 2026), solid orange as the user's own
 * TradingView Bought / Sold lines were - those are not used now ("just use ibkrs bought or sold lines"):
 * a "Sold N" line is drawn for each day IBKR reported sales. Made again whenever asked - positions that are
 * gone leave the list and their line goes.
 *
 * Each line has a hand on the days it was bought (`buy_days`: the user's TradingView hands, and IBKR's fills as
 * the gateway reports them - only the day's, so a buy is caught while the app runs that day).
 *
 * And: when IB Gateway connects, the symbols that need it (the FINRA bonds, by ISIN) get their contract id.
 *
 * IBKR's average cost is in pounds for London (checked 24 Nov 2026), while its prices are in pence (the
 * contract's priceMagnifier 100) - so prices are divided, average costs are not.
 */
import { ensure_symbol, resolve_symbol } from './symbols.js';
import * as yahoo from './sources/yahoo.js';
import { find_contract, ibkr_positions, ibkr_executions, on_ibkr_status, is_connected } from './ibkr.js';
import { register_service } from './services.js';
import { get_setting } from './settings.js';
import { star_watchlist } from './watchlists.js';
import { send_live } from './live.js';
import { refresh } from './bars.js';

/** IBKR primary exchange -> TradingView's */
const TV_EXCHANGE = { NYSE: 'NYSE', NASDAQ: 'NASDAQ', ISLAND: 'NASDAQ', AMEX: 'AMEX', ARCA: 'AMEX', BATS: 'BATS', LSE: 'LSE', LSEETF: 'LSE', ASX: 'ASX', TSE: 'TSX', VENTURE: 'TSXV', PINK: 'OTC', SEHK: 'HKEX' };

/**
 * The symbol a position is: by its contract id, else (a stock) by its ticker on its exchange; a bond nobody has
 * yet becomes an IBKR-only symbol.
 * @param {Db} db @param {{ con_id: number, symbol: string, sec_type: string, exchange: string, currency: string }} p
 */
export function symbol_for_position(db, p) {
	/** @type {any} */
	const by_id = db.prepare('SELECT id FROM symbols WHERE ibkr_con_id = ?').get(p.con_id);
	if (by_id) return by_id.id;
	if (p.sec_type === 'STK') {
		const ex = /** @type {any} */ (TV_EXCHANGE)[p.exchange] || p.exchange;
		const ticker = String(p.symbol).replace(/ PR([A-Z])$/, '/P$1').replace(/ /g, '.');
		const id = ensure_symbol(db, `${ex}:${ticker}`);
		db.prepare('UPDATE symbols SET ibkr_con_id = COALESCE(ibkr_con_id, ?) WHERE id = ?').run(p.con_id, id);
		return id;
	}
	const id = ensure_symbol(db, `IBKR:${p.con_id}`, { name: p.symbol });
	db.prepare("UPDATE symbols SET source = 'ibkr', sec_type = ?, ibkr_con_id = ?, currency = ?, quote_currency = ?, status = 'ok', status_note = NULL WHERE id = ?").run(
		p.sec_type === 'BOND' ? 'bond' : String(p.sec_type).toLowerCase(),
		p.con_id,
		p.currency,
		p.currency,
		id
	);
	return id;
}

/**
 * The day (00:00 UTC) of an IBKR fill's time ("20261124  10:15:30 US/Eastern", "20261124-15:15:30").
 * @param {string} time @returns {number | null}
 */
export function exec_day(time) {
	const m = /^(\d{4})(\d{2})(\d{2})/.exec(String(time || '').trim());
	return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 1000 : null;
}

/**
 * A fill's price in the main currency. A London fill may come in pence like IBKR's prices (not yet seen - no
 * fill came while this was written, 24 Nov 2026), so for a pence symbol the one of price and price / 100 nearer
 * the average cost is taken. (Pure - tested.)
 * @param {number} raw @param {number} avg_cost main currency @param {boolean} pence
 */
export function fill_price(raw, avg_cost, pence) {
	if (!pence || !(raw > 0) || !(avg_cost > 0)) return raw;
	return Math.abs(Math.log(raw / 100 / avg_cost)) < Math.abs(Math.log(raw / avg_cost)) ? raw / 100 : raw;
}

/**
 * IBKR's fills (it gives only the day's, so they are kept): each kept in `fills`, and a day that added to a
 * position (a buy for a holding, a sale for a short one) becomes a buy day - a hand on the line.
 * @param {Db} db @param {{ con_id: number, symbol: string, sec_type: string, exchange: string, currency: string, position: number, avg_cost?: number }[]} positions
 * @param {{ exec_id?: string, con_id: number, side: string, time: string, shares?: number, price?: number }[]} executions
 * @returns {number} how many buy days are new
 */
export function record_fills(db, positions, executions) {
	let n = 0;
	const add_day = db.prepare("INSERT OR IGNORE INTO buy_days (symbol_id, day, source) VALUES (?, ?, 'ibkr')");
	const add_fill = db.prepare('INSERT OR IGNORE INTO fills (exec_id, symbol_id, time, side, shares, price) VALUES (?, ?, ?, ?, ?, ?)');
	for (const x of executions) {
		const day = exec_day(x.time);
		if (day == null || !['BOT', 'SLD'].includes(x.side)) continue;
		const p = positions.find((q) => q.con_id === x.con_id && q.position);
		/** @type {any} */
		const known = p ? null : db.prepare('SELECT id FROM symbols WHERE ibkr_con_id = ?').get(x.con_id);
		const sid = p ? symbol_for_position(db, p) : known?.id;
		if (!sid) continue;
		if (x.exec_id && x.shares) {
			/** @type {any} */
			const sym = db.prepare('SELECT price_div, ibkr_contract FROM symbols WHERE id = ?').get(sid);
			const pence = sym.price_div === 100 || /"magnifier":100/.test(sym.ibkr_contract || '');
			/** @type {any} */
			const held = db.prepare('SELECT avg_cost FROM positions WHERE symbol_id = ?').get(sid);
			const price = Math.round(fill_price(Number(x.price), Number(p?.avg_cost ?? held?.avg_cost), pence) * 1e8) / 1e8;
			add_fill.run(x.exec_id, sid, day, x.side, Math.abs(x.shares), price);
		}
		if (p && x.side === (p.position > 0 ? 'BOT' : 'SLD')) n += add_day.run(sid, day).changes;
	}
	return n;
}

/**
 * What the details panel shows for a symbol held: the position, its buy days, the fills kept.
 * @param {Db} db @param {number} symbol_id
 */
export function position_of(db, symbol_id) {
	/** @type {any} */
	const p = db.prepare('SELECT position, avg_cost, updated_at FROM positions WHERE symbol_id = ?').get(symbol_id);
	const buys = /** @type {any[]} */ (db.prepare('SELECT day, source FROM buy_days WHERE symbol_id = ? ORDER BY day DESC').all(symbol_id));
	const fills = /** @type {any[]} */ (db.prepare('SELECT time, side, shares, price FROM fills WHERE symbol_id = ? ORDER BY time DESC, exec_id DESC LIMIT 20').all(symbol_id));
	if (!p && !fills.length) return null;
	return { position: p?.position ?? 0, avg_cost: p?.avg_cost ?? null, updated_at: p?.updated_at ?? null, buys, fills };
}

/**
 * Makes the Holdings list from positions (tested with stand-in positions).
 * @param {Db} db @param {{ con_id: number, symbol: string, sec_type: string, exchange: string, currency: string, position: number, avg_cost: number }[]} positions
 * @param {number} [now]
 * @returns {{ id: number, count: number }}
 */
export function build_holdings(db, positions, now = Date.now()) {
	let list = /** @type {any} */ (db.prepare("SELECT id FROM watchlists WHERE name = 'Holdings' AND tv_id IS NULL").get())?.id;
	db.transaction(() => {
		if (!list) {
			const sort = /** @type {any} */ (db.prepare('SELECT COALESCE(MIN(sort), 0) - 1 AS s FROM watchlists').get()).s;
			list = Number(db.prepare("INSERT INTO watchlists (name, sort, created_at) VALUES ('Holdings', ?, ?)").run(sort, now).lastInsertRowid);
		}
		db.prepare('DELETE FROM watchlist_items WHERE watchlist_id = ?').run(list);
		db.prepare("DELETE FROM drawings WHERE id LIKE 'hold_%'").run();
		db.prepare('DELETE FROM positions').run();
		const keep = db.prepare('INSERT OR REPLACE INTO positions (symbol_id, con_id, position, avg_cost, updated_at) VALUES (?, ?, ?, ?, ?)');
		const add = db.prepare("INSERT INTO watchlist_items (watchlist_id, kind, symbol_id, sort) VALUES (?, 'symbol', ?, ?)");
		const held = positions.filter((p) => p.position).sort((a, b) => String(a.symbol).localeCompare(String(b.symbol)));
		held.forEach((p, i) => {
			const sid = symbol_for_position(db, p);
			add.run(list, sid, i);
			keep.run(sid, p.con_id, p.position, p.avg_cost, now);
			// IBKR's average cost is in the main currency already - pounds for London, NOT pence (checked
			// 24 Nov 2026: KDNC 0.021222 = the user's Bought line at 2.12p), so it is not divided like a price.
			// A bond's is per bond (1000 face) and was turned into % of par by ibkr_positions.
			const price = Math.round(p.avg_cost * 1e8) / 1e8;
			if (!(price > 0)) return;
			const marks = /** @type {any[]} */ (db.prepare('SELECT day FROM buy_days WHERE symbol_id = ? ORDER BY day').all(sid)).map((r) => r.day);
			db.prepare(
				`INSERT INTO drawings (id, symbol_id, kind, points, style, created_at, updated_at) VALUES (?, ?, 'horizontal_line', ?, ?, ?, ?)
				ON CONFLICT(id) DO UPDATE SET points = excluded.points, style = excluded.style, updated_at = excluded.updated_at`
			).run(`hold_${sid}`, sid, JSON.stringify([{ time: Math.floor(now / 1000), price }]), JSON.stringify({ color: '#FFB74D', width: 2, line_style: 0, text: `${p.position > 0 ? 'Bought' : 'Short'} ${Math.abs(p.position)} Average Cost`, extend_left: false, extend_right: false, marks }), now, now);
		});
		// a Sold line for each day IBKR reported sales: the shares and their average price, a hand on the day
		db.prepare("DELETE FROM drawings WHERE id LIKE 'sold_%'").run();
		const sales = /** @type {any[]} */ (db.prepare("SELECT symbol_id, time, SUM(shares) AS shares, SUM(shares * price) / SUM(shares) AS price FROM fills WHERE side = 'SLD' GROUP BY symbol_id, time").all());
		for (const x of sales) {
			db.prepare("INSERT INTO drawings (id, symbol_id, kind, points, style, created_at, updated_at) VALUES (?, ?, 'horizontal_line', ?, ?, ?, ?)").run(
				`sold_${x.symbol_id}_${x.time}`,
				x.symbol_id,
				JSON.stringify([{ time: x.time, price: Math.round(x.price * 1e8) / 1e8 }]),
				JSON.stringify({ color: '#FFB74D', width: 2, line_style: 0, text: `Sold ${x.shares}`, extend_left: false, extend_right: false, marks: [x.time], mark_down: true }),
				now,
				now
			);
		}
	})();
	// the Holdings list is always starred - the first circle (the user, 24 Nov 2026: "I would like a list
	// that just tracks what stocks/bonds I have bought in ibkr too")
	if (!get_setting(db, 'starred_watchlists').includes(list)) star_watchlist(db, list, true, 0);
	return { id: list, count: positions.filter((p) => p.position).length };
}

/** Asks IBKR for the positions and makes the list (the watchlist menu's "Holdings from IBKR"). @param {Db} db */
export async function holdings_from_ibkr(db) {
	const positions = await ibkr_positions();
	return build_holdings(db, positions);
}

/**
 * The symbols waiting for IBKR (bonds by ISIN; stocks streamed by IBKR need their contract id): looked up once
 * the gateway is connected. @param {Db} db
 */
export async function resolve_ibkr_symbols(db) {
	// bonds waiting for their contract, and IBKR symbols whose price magnifier isn't known yet
	const waiting = /** @type {any[]} */ (
		db.prepare("SELECT * FROM symbols WHERE status = 'needs_ibkr' OR (source = 'ibkr' AND (ibkr_con_id IS NULL OR ibkr_contract IS NULL OR json_extract(ibkr_contract, '$.magnifier') IS NULL))").all()
	);
	let found = 0;
	for (const s of waiting) {
		try {
			const c = await find_contract(s);
			if (!c) continue;
			const hint = s.ibkr_contract ? JSON.parse(s.ibkr_contract) : {};
			db.prepare("UPDATE symbols SET ibkr_con_id = ?, ibkr_contract = ?, name = COALESCE(name, ?), status = 'ok', status_note = NULL, updated_at = ? WHERE id = ?").run(
				c.con_id,
				JSON.stringify({ ...hint, magnifier: c.magnifier }),
				c.name || null,
				Date.now(),
				s.id
			);
			found++;
		} catch (e) {
			console.error(`IBKR contract for ${s.tv_symbol}:`, /** @type {any} */ (e).message);
		}
	}
	return found;
}

/**
 * The Holdings' symbols priced by IBKR (the bonds) with no daily bars saved: their history fetched now, one at
 * a time, in the background - IBKR takes 20 to 70 seconds for a bond's first (measured 25 Nov 2026; the user:
 * "yes prefetch it"), so a bond just bought opens at once when it's clicked.
 * @param {Db} db @param {number} list_id @param {{ refresh?: (db: Db, sym: any, base: string) => Promise<void> }} [o]
 * @returns {Promise<number>} how many were fetched
 */
export async function prefetch_history(db, list_id, o = {}) {
	const todo = /** @type {any[]} */ (
		db
			.prepare(
				"SELECT s.* FROM watchlist_items i JOIN symbols s ON s.id = i.symbol_id WHERE i.watchlist_id = ? AND s.source = 'ibkr' AND s.status = 'ok' AND NOT EXISTS (SELECT 1 FROM bars b WHERE b.symbol_id = s.id AND b.tf = '1D') ORDER BY i.sort"
			)
			.all(list_id)
	);
	let n = 0;
	for (const s of todo) {
		if (!is_connected() && !o.refresh) break;
		try {
			await (o.refresh || refresh)(db, s, '1D');
			n++;
		} catch (/** @type {any} */ e) {
			console.warn(`${s.tv_symbol} history:`, e?.message);
		}
	}
	return n;
}

/**
 * Keeps Holdings in step with the account: made again when the gateway connects and every 10 minutes while
 * it is (a bought or sold position shows up by itself). Only when something changed are pages told.
 * @param {Db} db
 */
export async function sync_holdings(db) {
	if (!is_connected()) return null;
	const positions = await ibkr_positions();
	// nothing came back (the gateway still starting): keep the list as it is rather than empty it
	if (!positions.length) return null;
	record_fills(db, positions, await ibkr_executions().catch(() => []));
	const days = /** @type {any} */ (db.prepare('SELECT COUNT(*) AS n FROM buy_days').get()).n;
	const key = JSON.stringify([positions.map((p) => [p.con_id, p.position, p.avg_cost]).sort(), days]);
	const g = /** @type {any} */ (globalThis);
	if (g.__tdv_holdings_key === key) return null;
	g.__tdv_holdings_key = key;
	const r = build_holdings(db, positions);
	// a stock bought that no list had: matched with Yahoo now, so it has prices
	const fresh = /** @type {any[]} */ (db.prepare("SELECT s.* FROM watchlist_items i JOIN symbols s ON s.id = i.symbol_id WHERE i.watchlist_id = ? AND s.status = 'new'").all(r.id));
	for (const s of fresh) await resolve_symbol(db, s, { yahoo_meta: yahoo.meta, yahoo_search: yahoo.search }).catch(() => {});
	send_live({ type: 'changed', what: 'watchlists' });
	// a bond just bought (or one never opened): its history now, not when it's first clicked
	prefetch_history(db, r.id).catch((e) => console.warn('prefetching history:', e?.message));
	return r;
}

register_service('ibkr_symbols', (db) => {
	const g = /** @type {any} */ (globalThis);
	on_ibkr_status((s) => {
		if (s.state !== 'connected') return;
		resolve_ibkr_symbols(db)
			.then(() => sync_holdings(db))
			.catch((e) => console.error('IBKR symbols / holdings:', e));
	});
	if (!g.__tdv_holdings_timer) {
		g.__tdv_holdings_timer = setInterval(() => sync_holdings(db).catch((e) => console.error('holdings:', e)), 10 * 60_000);
		g.__tdv_holdings_timer.unref?.();
	}
});
