// @ts-check
/** @typedef {InstanceType<typeof import('better-sqlite3')>} Db */
/**
 * Loads what was read from the user's TradingView on 24 Nov 2026 (`import/tradingview/*.json`) into the
 * database. Re-runnable: watchlists, alerts and drawings are matched on TradingView's own ids and replaced, so
 * running it again gives the same result (a list changed here since is put back to TradingView's).
 *
 * Order matters: symbols first, then `resolve_symbol` (network - scripts/import_tradingview.js) so each symbol
 * knows its quote currency, THEN drawings and alerts, whose TradingView values are in the quote currency
 * (pence for London) and are divided by the symbol's `price_div` here (readme_ai.md rule 13).
 */
import crypto from 'node:crypto';
import { ensure_symbol, symbol_by_id } from './symbols.js';
import { set_setting, get_setting } from './settings.js';

/**
 * TradingView follows renamed tickers by itself (opening LSE:SQZ showed LSE:SER - drawings.json 'shown').
 * The old name is imported as the new one.
 */
export const RENAMES = { 'NASDAQ:FB': 'NASDAQ:META', 'LSE:SQZ': 'LSE:SER', 'NASDAQ:TRIN': 'NYSE:TRIN' };

/** @param {string} tv */
export const renamed = (tv) => /** @type {any} */ (RENAMES)[String(tv).toUpperCase()] || String(tv).toUpperCase();

/** @param {string} iso */
const ms = (iso) => {
	const t = Date.parse(iso);
	return Number.isFinite(t) ? t : Date.now();
};

/**
 * The watchlists (custom lists, in TradingView's order, with their ### sections) and the colour flags.
 * @param {Db} db @param {any[]} lists watchlists.json
 * @returns {{ lists: number, items: number, flags: number, symbols: number }}
 */
export function import_watchlists(db, lists) {
	const before = /** @type {any} */ (db.prepare('SELECT COUNT(*) n FROM symbols').get()).n;
	let items = 0;
	let flags = 0;
	let active_id = 0;
	const custom = lists.filter((l) => l.type === 'custom').sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
	db.transaction(() => {
		custom.forEach((l, i) => {
			db.prepare('INSERT INTO watchlists (name, sort, tv_id, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(tv_id) DO UPDATE SET name = excluded.name, sort = excluded.sort').run(l.name, i, l.id, ms(l.created));
			const id = /** @type {any} */ (db.prepare('SELECT id FROM watchlists WHERE tv_id = ?').get(l.id)).id;
			if (l.active) active_id = id;
			db.prepare('DELETE FROM watchlist_items WHERE watchlist_id = ?').run(id);
			const add = db.prepare('INSERT INTO watchlist_items (watchlist_id, kind, symbol_id, title, sort) VALUES (?, ?, ?, ?, ?)');
			const seen = new Set();
			l.symbols.forEach((/** @type {string} */ s, /** @type {number} */ j) => {
				if (s.startsWith('###')) {
					add.run(id, 'section', null, s.slice(3).trim(), j);
				} else {
					const sid = ensure_symbol(db, renamed(s));
					if (seen.has(sid)) return; // a rename can make two rows one
					seen.add(sid);
					add.run(id, 'symbol', sid, null, j);
				}
				items++;
			});
		});
		for (const l of lists.filter((x) => x.type === 'colored' && x.color)) {
			for (const s of l.symbols) {
				const sid = ensure_symbol(db, renamed(s));
				db.prepare('INSERT INTO symbol_flags (symbol_id, flag) VALUES (?, ?) ON CONFLICT(symbol_id) DO UPDATE SET flag = excluded.flag').run(sid, l.color);
				flags++;
			}
		}
		if (active_id) set_setting(db, 'active_watchlist_id', active_id);
	})();
	const after = /** @type {any} */ (db.prepare('SELECT COUNT(*) n FROM symbols').get()).n;
	return { lists: custom.length, items, flags, symbols: after - before };
}

/**
 * The FINRA bonds (ISIN, name, IBKR contract id where known - bonds.json).
 * @param {Db} db @param {{ bonds: Record<string, { isin: string, name: string, con_id: number | null }> }} file
 */
export function import_bonds(db, file) {
	let n = 0;
	for (const [tv, b] of Object.entries(file.bonds || {})) {
		const id = ensure_symbol(db, tv, { isin: b.isin, name: b.name, con_id: b.con_id });
		// already there (from the watchlists): fill in what the watchlists didn't know
		db.prepare(
			`UPDATE symbols SET isin = COALESCE(isin, ?), name = COALESCE(name, ?), ibkr_con_id = COALESCE(ibkr_con_id, ?),
			status = CASE WHEN COALESCE(ibkr_con_id, ?) IS NOT NULL THEN 'ok' ELSE status END,
			status_note = CASE WHEN COALESCE(ibkr_con_id, ?) IS NOT NULL THEN NULL ELSE status_note END WHERE id = ?`
		).run(b.isin, b.name, b.con_id, b.con_id, b.con_id, id);
		n++;
	}
	return n;
}

/** TradingView colour -> hex. @param {string | undefined} c */
function hex(c) {
	if (!c) return undefined;
	const m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(c);
	if (!m) return c;
	return '#' + [m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** @param {number} x @param {number} div */
const in_main = (x, div) => (div === 1 ? x : Math.round((x / div) * 1e8) / 1e8);

/**
 * The drawings: trend, horizontal and vertical lines (emoji stickers and the one date-and-price range are not
 * brought over). Prices in pence become pounds.
 * @param {Db} db @param {{ out: Record<string, { shapes: any[] }> }} file drawings.json
 * @param {number} [now]
 */
export function import_drawings(db, file, now = Date.now()) {
	let n = 0;
	let skipped = 0;
	let trade_lines = 0;
	db.transaction(() => {
		for (const [tv, v] of Object.entries(file.out || {})) {
			const sid = ensure_symbol(db, renamed(tv));
			const div = symbol_by_id(db, sid).price_div || 1;
			for (const s of v.shapes || []) {
				const kind = { horizontal_line: 'horizontal_line', trend_line: 'trend_line', vertical_line: 'vertical_line' }[/** @type {string} */ (s.name)];
				// (a hand is a buy day - import_buy_days)
				if (!kind) {
					skipped++;
					continue;
				}
				// the user's own Bought / Sold lines are not brought over: IBKR's lines are used (holdings.js)
				if (kind === 'horizontal_line' && TRADE_LINE.test(String(s.text || '').trim())) {
					trade_lines++;
					continue;
				}
				const points = (s.points || []).map((/** @type {any} */ p) => ({ time: p.time, price: in_main(p.price, div) }));
				const style = { color: hex(s.color) || '#2962FF', width: s.width || 2, line_style: s.style || 0, text: s.text || '', extend_left: !!s.extendLeft, extend_right: !!s.extendRight };
				const id = `tv_${s.id}`;
				db.prepare(
					`INSERT INTO drawings (id, symbol_id, kind, points, style, tv_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
					ON CONFLICT(id) DO UPDATE SET symbol_id = excluded.symbol_id, kind = excluded.kind, points = excluded.points, style = excluded.style, updated_at = excluded.updated_at`
				).run(id, sid, kind, JSON.stringify(points), JSON.stringify(style), s.id, now, now);
				n++;
			}
		}
	})();
	return { drawings: n, skipped, trade_lines };
}

/**
 * The user's own Bought / Sold lines (the user, 24 Nov 2026: "remove my lines, just use ibkrs bought or sold
 * lines"): the Holdings lines from IBKR take their place. Their text is all they are known by.
 */
export const TRADE_LINE = /^(bought|sold)$/i;

/** Deletes the Bought / Sold lines brought over from TradingView (once, 24 Nov 2026). @param {Db} db */
export function delete_trade_lines(db) {
	const ids = /** @type {any[]} */ (db.prepare("SELECT id, style FROM drawings WHERE id LIKE 'tv_%' AND kind = 'horizontal_line'").all())
		.filter((d) => TRADE_LINE.test(String(JSON.parse(d.style || '{}').text || '').trim()))
		.map((d) => d.id);
	db.transaction(() => {
		for (const id of ids) db.prepare('DELETE FROM drawings WHERE id = ? AND NOT EXISTS (SELECT 1 FROM alerts WHERE drawing_id = ?)').run(id, id);
	})();
	return ids.length;
}

/**
 * The user's hands (TradingView's "emoji" drawings) are the days they bought (the user, 24 Nov 2026: "put a
 * marker on the day when it was bought ... mine is usually the hand"). They become buy days - a hand on the
 * Holdings line - not drawings of their own, which would sit beside it on the same day.
 * @param {Db} db @param {{ out: Record<string, { shapes: any[] }> }} file drawings.json
 */
export function import_buy_days(db, file) {
	let n = 0;
	const add = db.prepare("INSERT OR IGNORE INTO buy_days (symbol_id, day, source) VALUES (?, ?, 'tradingview')");
	db.transaction(() => {
		for (const [tv, v] of Object.entries(file.out || {})) {
			const hands = (v.shapes || []).filter((/** @type {any} */ s) => s.name === 'emoji' && Number.isFinite(s.points?.[0]?.time));
			if (!hands.length) continue;
			const sid = ensure_symbol(db, renamed(tv));
			for (const h of hands) n += add.run(sid, Math.floor(h.points[0].time / 86400) * 86400).changes;
		}
	})();
	return { buy_days: n };
}

/** TradingView's own wording of an alert ("THX Crossing 43.0") - rewritten with the value in pounds. */
const AUTO_MESSAGE = /^(.+) Crossing [\d,.]+%?$/;

/** @param {number} v */
const show = (v) => String(Math.round(v * 1e6) / 1e6);

/**
 * The alerts: all 80, the 20 active ones stay on (when their symbol is matched), the rest kept as history.
 * - a price "Crossing" alert -> crossing, once; e-mail -> e-mail, phone push -> Telegram
 * - an alert on a horizontal line -> a price alert at the line's price (the same thing)
 * - an alert on a trend line -> kept, off, noted (TradingView stores its ends in bars, not dates)
 * @param {Db} db @param {{ rows: any[] }} file alerts.json @param {number} [now]
 */
export function import_alerts(db, file, now = Date.now()) {
	let n = 0;
	let active = 0;
	db.transaction(() => {
		for (const a of file.rows || []) {
			const sid = ensure_symbol(db, renamed(a.symbol));
			const sym = symbol_by_id(db, sid);
			const div = sym.price_div || 1;
			let value = a.value != null ? in_main(a.value, div) : null;
			let kind = 'price';
			let note = null;
			let on = !!a.active;
			if (a.kind === 'drawing') {
				if (a.line?.tool === 'LineToolHorzLine') value = in_main(a.line.price1, div);
				else {
					kind = 'drawing';
					on = false;
					note = 'From TradingView: an alert on a trend line - draw the line again here and add the alert to it';
				}
			}
			if (on && sym.status !== 'ok') {
				on = false;
				note = `Off: ${sym.tv_symbol} has no price source yet (Fix symbols)`;
			}
			const auto = AUTO_MESSAGE.exec(a.message || '');
			const message = auto && value != null ? `${auto[1]} Crossing ${show(value)}` : a.message || '';
			const stop = !a.active ? { auto: 'Fired (TradingView)', error: 'Stopped by an error (TradingView)', old_open_ended: 'Ran out (TradingView)' }[/** @type {string} */ (a.stop)] || 'Off (TradingView)' : note;
			const channels = { app: true, email: !!a.email, telegram: !!a.push };
			const id = `tv_${a.id}`;
			db.prepare(
				`INSERT INTO alerts (id, symbol_id, kind, condition, value, trigger, expires_at, message, channels, active, last_fired_at, stop_reason, tv_id, tv_raw, created_at, updated_at)
				VALUES (?, ?, ?, 'crossing', ?, 'once', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
				ON CONFLICT(id) DO UPDATE SET symbol_id = excluded.symbol_id, kind = excluded.kind, value = excluded.value, message = excluded.message,
				channels = excluded.channels, active = excluded.active, last_fired_at = excluded.last_fired_at, stop_reason = excluded.stop_reason,
				tv_raw = excluded.tv_raw, updated_at = excluded.updated_at`
			).run(
				id,
				sid,
				kind,
				value,
				a.expires ? ms(a.expires) : null,
				message,
				JSON.stringify(channels),
				on ? 1 : 0,
				a.last_fired ? ms(a.last_fired) : null,
				on ? null : stop,
				a.id,
				JSON.stringify(a),
				ms(a.created),
				now
			);
			n++;
			if (on) active++;
		}
	})();
	return { alerts: n, active };
}

/**
 * The lists starred on TradingView (starred.json), as circles in the same order. Lists starred here that
 * weren't TradingView's (Holdings) keep their stars, in front.
 * @param {Db} db @param {{ starred: string[] }} file
 */
export function import_starred(db, file) {
	const by_name = new Map(/** @type {{ id: number, name: string }[]} */ (db.prepare('SELECT id, name FROM watchlists WHERE tv_id IS NOT NULL').all()).map((r) => [r.name, r.id]));
	const from_tv = (file.starred || []).map((n) => by_name.get(n)).filter((x) => x != null);
	const tv_ids = new Set(by_name.values());
	const own = get_setting(db, 'starred_watchlists').filter((id) => !tv_ids.has(id));
	set_setting(db, 'starred_watchlists', [...own, ...from_tv]);
	return from_tv.length;
}

/** A new id for something made here (drawings, alerts). */
export const new_id = () => crypto.randomBytes(9).toString('base64url');
