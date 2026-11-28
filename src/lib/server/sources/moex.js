// @ts-check
/**
 * The Moscow Exchange's own data (ISS API, free, no key) - for the Russian shares Yahoo stopped on 8 Jul 2022
 * (RUS:SBER). Asked over plain http: its https certificate is from the Russian state CA,
 * which Windows / most systems don't trust. Only public prices are asked for; nothing private is sent.
 *
 * Candles come 500 at a time (`start=` pages). Times are Moscow time (UTC+3), the daily ones at 00:00.
 * Dividends: not found in the ISS API yet.
 */
import { get } from './http.js';

const BASE = 'http://iss.moex.com/iss/engines/stock/markets/shares/boards/TQBR/securities';

/** our timeframes -> ISS candle intervals (minutes; 24 = a day) */
export const INTERVALS = { '1m': 1, '10m': 10, '1h': 60, '1D': 24 };
const MSK = 3 * 3600;

/**
 * Parses one page of ISS candles (pure - tested). @param {any} json @param {string} tf
 * @returns {import('./yahoo.js').Bar[]}
 */
export function parse_candles(json, tf) {
	const cols = json?.candles?.columns || [];
	const at = (/** @type {string} */ name) => cols.indexOf(name);
	const [io, ic, ih, il, iv, ib] = ['open', 'close', 'high', 'low', 'volume', 'begin'].map(at);
	const daily = tf === '1D';
	return (json?.candles?.data || []).map((/** @type {any[]} */ row) => {
		const [d, time = '00:00:00'] = String(row[ib]).split(' ');
		const local = Date.parse(`${d}T${time}Z`) / 1000;
		return { t: daily ? local : local - MSK, o: row[io], h: row[ih], l: row[il], c: row[ic], v: Number(row[iv] || 0) };
	});
}

/**
 * Bars from `from` to `to` (unix seconds). @param {string} secid e.g. 'SBER' @param {string} tf
 * @param {number} from @param {number} to
 */
export async function chart(secid, tf, from, to) {
	const interval = /** @type {any} */ (INTERVALS)[tf];
	if (!interval) throw new Error(`The Moscow Exchange has no ${tf} bars here`);
	// intraday history is long and comes 500 at a time: 7 days of minutes, 2 years of hours
	const earliest = tf === '1D' ? 0 : to - (tf === '1h' ? 730 : 7) * 86400;
	const d1 = new Date(Math.max(from, earliest) * 1000).toISOString().slice(0, 10);
	const d2 = new Date(to * 1000).toISOString().slice(0, 10);
	/** @type {import('./yahoo.js').Bar[]} */
	const bars = [];
	for (let start = 0; start < 200000; start += 500) {
		const json = await get(`${BASE}/${encodeURIComponent(secid)}/candles.json?interval=${interval}&from=${d1}&till=${d2}&start=${start}`);
		const page = parse_candles(json, tf);
		bars.push(...page);
		if (page.length < 500) break;
	}
	return { bars, dividends: [], splits: [], meta: { currency: 'RUB', div: 1 } };
}

/** The last price and the day's change. @param {string} secid */
export async function quote(secid) {
	const json = await get(`${BASE}/${encodeURIComponent(secid)}.json?iss.only=marketdata&marketdata.columns=LAST,LASTTOPREVPRICE,CHANGE,VOLTODAY,UPDATETIME`);
	const row = json?.marketdata?.data?.[0];
	if (!row || row[0] == null) return null;
	const [price, change_pct, change, volume] = row;
	return { price, change, change_pct, prev_close: change != null ? price - change : null, volume, at: Math.floor(Date.now() / 1000) };
}
