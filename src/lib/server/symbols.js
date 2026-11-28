// @ts-check
/** @typedef {InstanceType<typeof import('better-sqlite3')>} Db */
/**
 * Symbols: one row per TradingView name (`NYSE:DEC`, `LSE:DEC`, `FINRA:IEP5906695`...), with where its prices
 * come from. Matching an imported TradingView name to a source:
 *  - stocks, ETFs, indices, futures, FX, crypto -> Yahoo (a candidate built from the exchange, checked with
 *    Yahoo; else Yahoo's search, matched on the exchange)
 *  - RUS:SBER -> the Moscow Exchange; FRED:* -> FRED
 *  - FINRA bonds -> IBKR only (by ISIN; the contract id is looked up when IB Gateway is connected)
 * Every stock also gets an IBKR contract hint (symbol, exchange, currency) for live prices when the gateway is
 * there. What nothing can serve is 'unmatched' and shows on the Fix symbols screen.
 */
import { main_currency } from './sources/units.js';

/**
 * TradingView exchange -> Yahoo suffix, Yahoo's exchange codes (for search), and IBKR's primary exchange +
 * currency. `null` yahoo = Yahoo doesn't carry it.
 * @type {Record<string, { yahoo: string | null, yahoo_codes?: string[], ibkr?: { exchange: string, currency: string }, type?: string }>}
 */
export const EXCHANGES = {
	NYSE: { yahoo: '', yahoo_codes: ['NYQ', 'PCX', 'ASE', 'BTS'], ibkr: { exchange: 'NYSE', currency: 'USD' } },
	NASDAQ: { yahoo: '', yahoo_codes: ['NMS', 'NGM', 'NCM', 'NAS'], ibkr: { exchange: 'NASDAQ', currency: 'USD' } },
	AMEX: { yahoo: '', yahoo_codes: ['ASE', 'PCX', 'BTS'], ibkr: { exchange: 'AMEX', currency: 'USD' } },
	BATS: { yahoo: '', yahoo_codes: ['BTS', 'NYQ', 'NMS', 'PCX'], ibkr: { exchange: 'BATS', currency: 'USD' } },
	OTC: { yahoo: '', yahoo_codes: ['PNK', 'OQB', 'OQX', 'OEM', 'OBB'], ibkr: { exchange: 'PINK', currency: 'USD' } },
	LSE: { yahoo: '.L', yahoo_codes: ['LSE', 'IOB'], ibkr: { exchange: 'LSE', currency: 'GBP' } },
	TURQUOISE: { yahoo: '.L', yahoo_codes: ['LSE', 'IOB'] },
	ASX: { yahoo: '.AX', yahoo_codes: ['ASX'], ibkr: { exchange: 'ASX', currency: 'AUD' } },
	TSX: { yahoo: '.TO', yahoo_codes: ['TOR'], ibkr: { exchange: 'TSE', currency: 'CAD' } },
	TSXV: { yahoo: '.V', yahoo_codes: ['VAN'], ibkr: { exchange: 'VENTURE', currency: 'CAD' } },
	CSE: { yahoo: '.CN', yahoo_codes: ['CNQ'], ibkr: { exchange: 'PURE', currency: 'CAD' } },
	NEO: { yahoo: '.NE', yahoo_codes: ['NEO'], ibkr: { exchange: 'CHIXCA', currency: 'CAD' } },
	HKEX: { yahoo: '.HK', yahoo_codes: ['HKG'], ibkr: { exchange: 'SEHK', currency: 'HKD' } },
	FWB: { yahoo: '.F', yahoo_codes: ['FRA'], ibkr: { exchange: 'FWB', currency: 'EUR' } },
	XETR: { yahoo: '.DE', yahoo_codes: ['GER'], ibkr: { exchange: 'IBIS', currency: 'EUR' } },
	EURONEXT: { yahoo: '.AS', yahoo_codes: ['AMS', 'PAR', 'BRU', 'LIS'], ibkr: { exchange: 'AEB', currency: 'EUR' } },
	OSL: { yahoo: '.OL', yahoo_codes: ['OSL'], ibkr: { exchange: 'OSE', currency: 'NOK' } },
	BME: { yahoo: '.MC', yahoo_codes: ['MCE'], ibkr: { exchange: 'BM', currency: 'EUR' } },
	BIST: { yahoo: '.IS', yahoo_codes: ['IST'] },
	SSE: { yahoo: '.SS', yahoo_codes: ['SHH'] },
	NSE: { yahoo: '.NS', yahoo_codes: ['NSI'] },
	TADAWUL: { yahoo: '.SR', yahoo_codes: ['SAU'] },
	RUS: { yahoo: null, type: 'moex' },
	FINRA: { yahoo: null, type: 'bond' },
	FRED: { yahoo: null, type: 'fred' },
	ECONOMICS: { yahoo: null, type: 'none' }
};

/**
 * Names that aren't on an exchange: indices, continuous futures, FX, crypto, yields (TradingView name ->
 * Yahoo). The user's 24 Nov 2026 watchlists.
 * @type {Record<string, { yahoo: string, sec_type: string, name?: string }>}
 */
export const SPECIAL = {
	'TVC:DJI': { yahoo: '^DJI', sec_type: 'index', name: 'Dow Jones Industrial Average' },
	'SP:SPX': { yahoo: '^GSPC', sec_type: 'index', name: 'S&P 500' },
	'TVC:NDQ': { yahoo: '^NDX', sec_type: 'index', name: 'Nasdaq 100' },
	'CBOE:VIX': { yahoo: '^VIX', sec_type: 'index', name: 'CBOE Volatility Index' },
	'TVC:US10Y': { yahoo: '^TNX', sec_type: 'yield', name: 'US 10 Year Treasury Yield' },
	'TVC:US03M': { yahoo: '^IRX', sec_type: 'yield', name: 'US 3 Month Treasury Bill' },
	'TVC:DXY': { yahoo: 'DX-Y.NYB', sec_type: 'index', name: 'US Dollar Index' },
	'TVC:USOIL': { yahoo: 'CL=F', sec_type: 'future', name: 'Crude Oil (WTI)' },
	'TVC:GOLD': { yahoo: 'GC=F', sec_type: 'future', name: 'Gold' },
	'TVC:SILVER': { yahoo: 'SI=F', sec_type: 'future', name: 'Silver' },
	'NYMEX:CL1!': { yahoo: 'CL=F', sec_type: 'future', name: 'Crude Oil (WTI) continuous' },
	'NYMEX:NG1!': { yahoo: 'NG=F', sec_type: 'future', name: 'Natural Gas continuous' },
	'NYMEX:TTF1!': { yahoo: 'TTF=F', sec_type: 'future', name: 'Dutch TTF Natural Gas continuous' },
	'ICEEUR:BRN1!': { yahoo: 'BZ=F', sec_type: 'future', name: 'Brent Crude continuous' },
	'FX:EURUSD': { yahoo: 'EURUSD=X', sec_type: 'fx', name: 'EUR / USD' },
	'FX:GBPUSD': { yahoo: 'GBPUSD=X', sec_type: 'fx', name: 'GBP / USD' },
	'FX:USDJPY': { yahoo: 'JPY=X', sec_type: 'fx', name: 'USD / JPY' },
	'BITSTAMP:BTCUSD': { yahoo: 'BTC-USD', sec_type: 'crypto', name: 'Bitcoin / USD' },
	'BITSTAMP:ETHUSD': { yahoo: 'ETH-USD', sec_type: 'crypto', name: 'Ethereum / USD' },
	'BINANCE:BTCUSDT': { yahoo: 'BTC-USD', sec_type: 'crypto', name: 'Bitcoin / USDT (Yahoo BTC-USD)' }
};

/** @param {string} tv_symbol @returns {{ exchange: string, ticker: string }} */
export function parse_tv_symbol(tv_symbol) {
	const s = String(tv_symbol || '').trim();
	const i = s.indexOf(':');
	if (i <= 0) return { exchange: '', ticker: s.toUpperCase() };
	return { exchange: s.slice(0, i).toUpperCase(), ticker: s.slice(i + 1).toUpperCase() };
}

/**
 * Yahoo names to try, best first (pure - tested).
 * - US: a class or preferred share's dot / slash becomes a dash (PBR.A -> PBR-A, ABR/PD -> ABR-PD)
 * - London: a trailing dot goes (AT. -> AT.L), an inner one becomes a dash (RE.B -> RE-B.L)
 * - Hong Kong: 4 digits (700 -> 0700.HK)
 * @param {string} exchange @param {string} ticker @returns {string[]}
 */
export function yahoo_candidates(exchange, ticker) {
	const ex = EXCHANGES[exchange];
	if (!ex || ex.yahoo === null) return [];
	const suffix = ex.yahoo;
	if (exchange === 'HKEX') return [`${ticker.padStart(4, '0')}${suffix}`];
	if (suffix === '') {
		const dashed = ticker.replace(/[./]/g, '-');
		return [...new Set([dashed, ticker])];
	}
	const base = ticker.replace(/\.$/, '');
	return [...new Set([`${base.replace(/[./]/g, '-')}${suffix}`, `${base}${suffix}`])];
}

/**
 * IBKR contract hint for a stock (resolved to a contract id when the gateway is connected).
 * @param {string} exchange @param {string} ticker
 */
export function ibkr_hint(exchange, ticker) {
	const ex = EXCHANGES[exchange]?.ibkr;
	if (!ex) return null;
	// IBKR writes class / preferred shares with a space: PBR A, ABR PRD
	let symbol = ticker.replace(/\.$/, '');
	if (/\/P[A-Z]$/.test(symbol)) symbol = symbol.replace(/\/P([A-Z])$/, ' PR$1');
	symbol = symbol.replace(/[./]/g, ' ');
	if (exchange === 'HKEX') symbol = String(Number(ticker));
	return { symbol, sec_type: 'STK', exchange: 'SMART', primary_exchange: ex.exchange, currency: ex.currency };
}

/** @param {Db} db @param {number} id */
export function symbol_by_id(db, id) {
	return /** @type {any} */ (db.prepare('SELECT * FROM symbols WHERE id = ?').get(id)) || null;
}

/** @param {Db} db @param {string} tv_symbol */
export function symbol_by_tv(db, tv_symbol) {
	return /** @type {any} */ (db.prepare('SELECT * FROM symbols WHERE tv_symbol = ?').get(String(tv_symbol).toUpperCase())) || null;
}

/**
 * The symbol's row, made if it isn't there yet (with its first guesses at a source - status 'new' until
 * `resolve_symbol` has checked them).
 * @param {Db} db @param {string} tv_symbol @param {{ name?: string, isin?: string, con_id?: number | null }} [extra]
 * @param {number} [now]
 * @returns {number} its id
 */
export function ensure_symbol(db, tv_symbol, extra = {}, now = Date.now()) {
	const tv = String(tv_symbol).trim().toUpperCase();
	const found = symbol_by_tv(db, tv);
	if (found) return found.id;
	const { exchange, ticker } = parse_tv_symbol(tv);
	const special = SPECIAL[tv];
	const kind = EXCHANGES[exchange]?.type;
	/** @type {Record<string, any>} */
	const row = { tv_symbol: tv, exchange, ticker, name: extra.name || special?.name || null, sec_type: 'stock', source: 'none', status: 'new', created_at: now, updated_at: now };
	if (special) Object.assign(row, { sec_type: special.sec_type, source: 'yahoo', yahoo_symbol: special.yahoo });
	else if (kind === 'moex') Object.assign(row, { source: 'moex', moex_secid: ticker, currency: 'RUB', quote_currency: 'RUB' });
	else if (kind === 'fred') Object.assign(row, { sec_type: 'economic', source: 'fred' });
	else if (kind === 'bond')
		Object.assign(row, {
			sec_type: 'bond',
			source: 'ibkr',
			currency: 'USD',
			quote_currency: 'USD',
			isin: extra.isin || null,
			ibkr_con_id: extra.con_id || null,
			status: extra.con_id ? 'ok' : 'needs_ibkr',
			status_note: extra.con_id ? null : 'The IBKR contract is looked up by ISIN when IB Gateway is connected'
		});
	else if (kind === 'none') Object.assign(row, { sec_type: 'economic', status: 'unmatched', status_note: 'No free source for this series' });
	else {
		const hint = ibkr_hint(exchange, ticker);
		if (hint) row.ibkr_contract = JSON.stringify(hint);
		row.source = 'yahoo';
	}
	const cols = Object.keys(row);
	const info = db.prepare(`INSERT INTO symbols (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((c) => row[c]));
	return Number(info.lastInsertRowid);
}

/**
 * Takes what a source said about a symbol: its quote currency (-> main currency + divisor), name, Yahoo name.
 * @param {Db} db @param {number} id
 * @param {{ yahoo_symbol?: string, quote_currency?: string, name?: string, status?: string, status_note?: string | null, source?: string, meta?: object }} found
 * @param {number} [now]
 */
export function update_symbol(db, id, found, now = Date.now()) {
	/** @type {Record<string, any>} */
	const set = { updated_at: now };
	if (found.yahoo_symbol !== undefined) set.yahoo_symbol = found.yahoo_symbol;
	if (found.quote_currency !== undefined) {
		const { currency, div } = main_currency(found.quote_currency);
		Object.assign(set, { quote_currency: found.quote_currency, currency, price_div: div });
	}
	if (found.name) set.name = found.name;
	if (found.status) set.status = found.status;
	if (found.status_note !== undefined) set.status_note = found.status_note;
	if (found.source) set.source = found.source;
	if (found.meta) set.meta = JSON.stringify(found.meta);
	const cols = Object.keys(set);
	db.prepare(`UPDATE symbols SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((c) => set[c]), id);
}

/**
 * Checks a 'new' (or 'unmatched') symbol with its source and records what was found.
 * @param {Db} db @param {any} row the symbols row
 * @param {{ yahoo_meta: (s: string) => Promise<any>, yahoo_search: (q: string) => Promise<{ symbol: string, exchange: string, name: string }[]> }} deps
 * @returns {Promise<string>} the status it ends with
 */
export async function resolve_symbol(db, row, deps) {
	if (row.source === 'moex' || row.source === 'fred') {
		update_symbol(db, row.id, { status: 'ok', status_note: null });
		return 'ok';
	}
	if (row.source !== 'yahoo') return row.status;
	const tries = row.yahoo_symbol ? [row.yahoo_symbol] : yahoo_candidates(row.exchange, row.ticker);
	for (const y of tries) {
		const m = await deps.yahoo_meta(y);
		if (m) {
			update_symbol(db, row.id, { yahoo_symbol: y, quote_currency: m.quote_currency, name: row.name || m.name, status: 'ok', status_note: null, meta: { exchange: m.exchange, instrument: m.instrument, time_zone: m.time_zone } });
			return 'ok';
		}
	}
	// Yahoo's search, on the same exchange
	const codes = EXCHANGES[row.exchange]?.yahoo_codes || [];
	if (codes.length) {
		const base = row.ticker.replace(/\.$/, '');
		const hits = await deps.yahoo_search(base);
		const hit = hits.find((h) => codes.includes(h.exchange) && h.symbol.replace(/\.[A-Z]+$/, '').replace(/-/g, '.').toUpperCase() === base.replace(/\//g, '.'));
		if (hit) {
			const m = await deps.yahoo_meta(hit.symbol);
			if (m) {
				update_symbol(db, row.id, { yahoo_symbol: hit.symbol, quote_currency: m.quote_currency, name: row.name || m.name, status: 'ok', status_note: null, meta: { exchange: m.exchange, instrument: m.instrument, time_zone: m.time_zone } });
				return 'ok';
			}
		}
	}
	update_symbol(db, row.id, { status: 'unmatched', status_note: `Yahoo has none of ${tries.join(', ') || 'its names'}` });
	return 'unmatched';
}

/** Every symbol a screen lists, with its latest quote. @param {Db} db */
export function list_symbols(db) {
	return /** @type {any[]} */ (
		db
			.prepare(
				`SELECT s.id, s.tv_symbol, s.exchange, s.ticker, s.name, s.sec_type, s.currency, s.source, s.yahoo_symbol, s.status, s.status_note,
				q.price, q.change, q.change_pct, q.at AS quote_at
				FROM symbols s LEFT JOIN quotes q ON q.symbol_id = s.id ORDER BY s.tv_symbol`
			)
			.all()
	);
}

/** what a user makes on a symbol: kept on a merge (one a symbol: `into`'s own wins) */
const ONE_EACH = ['symbol_flags', 'notes', 'positions'];
const MANY = ['alerts', 'alert_events', 'drawings', 'fills'];
/** a symbol's price cache: the merged-away one's goes (`into` has, or fetches, its own) */
const CACHE = ['bars', 'bar_fetches', 'dividends', 'splits', 'quotes', 'earnings', 'dividend_dates', 'event_fetches', 'fundamentals', 'found_splits', 'split_checks'];

/**
 * One stock saved under two names (the user, 25 Nov 2026: "Yes, merge TRIN" - NASDAQ:TRIN in two lists with an
 * alert, NYSE:TRIN unused; it moved to the NYSE): everything made on `from` moves to `into` - its places in lists
 * (not twice in one list), flag, note, alerts and their history, drawings, buy days, position, fills - its price
 * cache goes, the chart left on it moves, and `from` is removed. All or nothing.
 * @param {Db} db @param {number} from_id @param {number} into_id
 */
export function merge_symbols(db, from_id, into_id) {
	if (from_id === into_id) throw Object.assign(new Error('The same symbol'), { status: 400 });
	const from = symbol_by_id(db, from_id);
	const into = symbol_by_id(db, into_id);
	if (!from || !into) throw Object.assign(new Error('No such symbol'), { status: 404 });
	db.transaction(() => {
		db.prepare('DELETE FROM watchlist_items WHERE symbol_id = ? AND watchlist_id IN (SELECT watchlist_id FROM watchlist_items WHERE symbol_id = ?)').run(from_id, into_id);
		db.prepare('UPDATE watchlist_items SET symbol_id = ? WHERE symbol_id = ?').run(into_id, from_id);
		for (const t of ONE_EACH) {
			db.prepare(`UPDATE OR IGNORE ${t} SET symbol_id = ? WHERE symbol_id = ?`).run(into_id, from_id);
			db.prepare(`DELETE FROM ${t} WHERE symbol_id = ?`).run(from_id);
		}
		for (const t of MANY) db.prepare(`UPDATE ${t} SET symbol_id = ? WHERE symbol_id = ?`).run(into_id, from_id);
		db.prepare('UPDATE OR IGNORE buy_days SET symbol_id = ? WHERE symbol_id = ?').run(into_id, from_id);
		db.prepare('DELETE FROM buy_days WHERE symbol_id = ?').run(from_id);
		for (const t of CACHE) db.prepare(`DELETE FROM ${t} WHERE symbol_id = ?`).run(from_id);
		/** @type {any} */
		const chart = db.prepare("SELECT value FROM settings WHERE key = 'chart'").get();
		if (chart) {
			const c = JSON.parse(chart.value);
			if (c.tv_symbol === from.tv_symbol) db.prepare("UPDATE settings SET value = ? WHERE key = 'chart'").run(JSON.stringify({ ...c, tv_symbol: into.tv_symbol }));
		}
		db.prepare('DELETE FROM symbols WHERE id = ?').run(from_id);
	})();
	return symbol_by_id(db, into_id);
}

