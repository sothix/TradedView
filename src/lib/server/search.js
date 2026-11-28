// @ts-check
/** @typedef {InstanceType<typeof import('better-sqlite3')>} Db */
/**
 * Symbol search (the chart's search box, TradingView-style: start typing anywhere). Symbols already here come
 * first; then Yahoo's search, turned into TradingView-style names (DEC.L -> LSE:DEC) so a pick can be added.
 */
import * as yahoo from './sources/yahoo.js';
import { EXCHANGES } from './symbols.js';

/** Yahoo exchange code -> TradingView exchange (for names of new symbols) */
const FROM_YAHOO = Object.fromEntries(Object.entries(EXCHANGES).flatMap(([ex, v]) => (v.yahoo_codes || []).map((c) => [c, ex])));
// the first TradingView exchange listed for a code wins - except these
Object.assign(FROM_YAHOO, { NYQ: 'NYSE', NMS: 'NASDAQ', NGM: 'NASDAQ', NCM: 'NASDAQ', ASE: 'AMEX', PCX: 'AMEX', BTS: 'BATS', PNK: 'OTC', LSE: 'LSE', IOB: 'LSE' });

/**
 * A Yahoo hit's TradingView-style name, or null when it can't be told (pure - tested).
 * @param {{ symbol: string, exchange: string }} hit
 */
export function tv_name_of(hit) {
	const ex = FROM_YAHOO[hit.exchange];
	if (!ex) return null;
	const suffix = EXCHANGES[ex]?.yahoo || '';
	let ticker = suffix && hit.symbol.endsWith(suffix) ? hit.symbol.slice(0, -suffix.length) : hit.symbol;
	if (suffix === '') ticker = ticker.replace(/-/g, '.');
	if (ex === 'HKEX') ticker = String(Number(ticker));
	return `${ex}:${ticker.toUpperCase()}`;
}

/**
 * @param {Db} db @param {string} q @param {{ remote?: boolean, yahoo_search?: typeof yahoo.search }} [o]
 * @returns {Promise<{ tv_symbol: string, name: string, exchange: string, type: string, known: boolean, yahoo_symbol?: string }[]>}
 */
export async function search_symbols(db, q, o = {}) {
	const s = String(q || '').trim().toUpperCase().slice(0, 40);
	if (!s) return [];
	const like = `%${s.replace(/[%_]/g, '')}%`;
	const local = /** @type {any[]} */ (
		db
			.prepare(
				`SELECT tv_symbol, name, exchange, sec_type FROM symbols WHERE tv_symbol LIKE ? OR ticker LIKE ? OR UPPER(name) LIKE ?
				ORDER BY (ticker = ?) DESC, (ticker LIKE ?) DESC, LENGTH(ticker), tv_symbol LIMIT 20`
			)
			.all(like, like, like, s, `${s}%`)
	).map((r) => ({ tv_symbol: r.tv_symbol, name: r.name || '', exchange: r.exchange, type: r.sec_type || 'stock', known: true }));
	if (o.remote === false) return local;
	/** @type {any[]} */
	let remote = [];
	try {
		const hits = await (o.yahoo_search || yahoo.search)(s);
		remote = hits
			.map((h) => ({ tv_symbol: tv_name_of(h), name: h.name, exchange: h.exchange, type: h.type.toLowerCase(), known: false, yahoo_symbol: h.symbol }))
			.filter((h) => h.tv_symbol && !local.some((l) => l.tv_symbol === h.tv_symbol));
	} catch {
		// offline: what's here
	}
	return [...local, ...remote].slice(0, 30);
}
