// @ts-check
/**
 * FRED (the St. Louis Fed's economic data; the CSV download needs no key) - for the user's FRED:DHHNGSP (Henry
 * Hub natural gas spot) and FRED:FEDFUNDS. Daily (or monthly) values become bars with o = h = l = c.
 */
import { get } from './http.js';

/**
 * @param {string} csv @returns {import('./yahoo.js').Bar[]} (pure - tested)
 */
export function parse_csv(csv) {
	const lines = String(csv).trim().split(/\r?\n/).slice(1);
	/** @type {import('./yahoo.js').Bar[]} */
	const bars = [];
	for (const line of lines) {
		const [d, v] = line.split(',');
		const x = Number(v);
		if (!d || v === '.' || v === '' || !Number.isFinite(x)) continue;
		const t = Date.parse(`${d}T00:00:00Z`) / 1000;
		if (Number.isFinite(t)) bars.push({ t, o: x, h: x, l: x, c: x, v: 0 });
	}
	return bars;
}

/** @param {string} series e.g. 'DHHNGSP' @param {number} from */
export async function chart(series, from) {
	const d1 = new Date(from * 1000).toISOString().slice(0, 10);
	const csv = await get(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(series)}&cosd=${d1}`, { text: true });
	return { bars: parse_csv(csv), dividends: [], splits: [], meta: { currency: '', div: 1 } };
}
