// @ts-check
/**
 * The indicators the chart offers (the user, 24 Nov 2026: "Simple moving average (you can set the days and
 * colors), Volume bars ... O H L C", and the dividend yield). Each has its inputs (with defaults) and a pure
 * `compute`. Used by the chart in the browser and by the server to check saved settings.
 */
import { DIVIDEND_YIELD, dividend_yield } from './dividend_yield.js';

/**
 * @typedef {{ key: string, label: string, type: 'int' | 'float' | 'bool' | 'color' | 'select', default: any, min?: number, max?: number, step?: number, options?: string[] }} Input
 * @typedef {{ type: string, name: string, pane: 'main' | 'own' | 'volume', inputs: Input[], legend_inputs?: string[], many?: boolean }} IndicatorDef
 */

/** Simple average of the last `length` values (null until there are enough). @param {number[]} values @param {number} length */
export function sma(values, length) {
	const n = Math.max(1, Math.floor(length));
	/** @type {(number | null)[]} */
	const out = [];
	let sum = 0;
	for (let i = 0; i < values.length; i++) {
		sum += values[i];
		if (i >= n) sum -= values[i - n];
		out.push(i >= n - 1 ? sum / n : null);
	}
	return out;
}

/** @type {Record<string, IndicatorDef>} */
export const INDICATORS = {
	volume: {
		type: 'volume',
		name: 'Volume',
		pane: 'volume',
		inputs: [
			{ key: 'ma_length', label: 'MA Length', type: 'int', default: 20, min: 1, max: 500 },
			{ key: 'show_ma', label: 'Show MA', type: 'bool', default: false },
			{ key: 'up_color', label: 'Growing', type: 'color', default: '#089981' },
			{ key: 'down_color', label: 'Falling', type: 'color', default: '#F23645' },
			{ key: 'ma_color', label: 'MA', type: 'color', default: '#2962FF' }
		]
	},
	sma: {
		type: 'sma',
		name: 'Moving Average Simple',
		pane: 'main',
		many: true,
		legend_inputs: ['length'],
		inputs: [
			{ key: 'length', label: 'Length', type: 'int', default: 9, min: 1, max: 1000 },
			{ key: 'source', label: 'Source', type: 'select', default: 'close', options: ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4'] },
			{ key: 'color', label: 'Colour', type: 'color', default: '#2962FF' },
			{ key: 'width', label: 'Line width', type: 'int', default: 1, min: 1, max: 4 }
		]
	},
	dividend_yield: /** @type {IndicatorDef} */ (DIVIDEND_YIELD)
};

/** The defaults of an indicator's inputs. @param {string} type */
export const default_inputs = (type) => Object.fromEntries((INDICATORS[type]?.inputs || []).map((x) => [x.key, x.default]));

/**
 * Keeps only good input values (pure - tested): known keys, numbers within range, colours as #rrggbb.
 * @param {string} type @param {any} inputs
 */
export function clean_inputs(type, inputs) {
	const def = INDICATORS[type];
	if (!def) throw new Error(`No indicator ${type}`);
	/** @type {Record<string, any>} */
	const out = {};
	for (const x of def.inputs) {
		const v = inputs?.[x.key];
		if (x.type === 'bool') out[x.key] = v === undefined ? x.default : !!v;
		else if (x.type === 'int' || x.type === 'float') {
			let n = Number(v);
			if (!Number.isFinite(n)) n = x.default;
			if (x.type === 'int') n = Math.round(n);
			if (x.min != null) n = Math.max(x.min, n);
			if (x.max != null) n = Math.min(x.max, n);
			out[x.key] = n;
		} else if (x.type === 'color') out[x.key] = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v) ? String(v).toUpperCase() : x.default;
		else if (x.type === 'select') out[x.key] = x.options?.includes(v) ? v : x.default;
	}
	return out;
}

/** @param {{ o: number, h: number, l: number, c: number }} b @param {string} source */
const price_of = (b, source) =>
	source === 'open' ? b.o : source === 'high' ? b.h : source === 'low' ? b.l : source === 'hl2' ? (b.h + b.l) / 2 : source === 'hlc3' ? (b.h + b.l + b.c) / 3 : source === 'ohlc4' ? (b.o + b.h + b.l + b.c) / 4 : b.c;

/**
 * Works an indicator out over the bars.
 * @param {string} type @param {{ t: number, o: number, h: number, l: number, c: number, v: number }[]} bars
 * @param {Record<string, any>} inputs @param {{ dividends?: { ex_date: string, amount: number }[], daily?: boolean }} [ctx]
 * @returns {{ plots: { key: string, title: string, color: string, kind?: 'line' | 'histogram', width?: number, data: { time: number, value: number, color?: string }[] }[], table?: string | null, note?: string }}
 */
export function compute(type, bars, inputs, ctx = {}) {
	const i = clean_inputs(type, inputs);
	if (type === 'sma') {
		const values = sma(bars.map((b) => price_of(b, i.source)), i.length);
		return { plots: [{ key: 'sma', title: `SMA ${i.length}`, color: i.color, width: i.width, data: bars.flatMap((b, k) => (values[k] == null ? [] : [{ time: b.t, value: /** @type {number} */ (values[k]) }])) }] };
	}
	if (type === 'volume') {
		const up = `${i.up_color}80`;
		const down = `${i.down_color}80`;
		/** @type {any[]} */
		const plots = [{ key: 'volume', title: 'Vol', color: i.up_color, kind: 'histogram', data: bars.map((b) => ({ time: b.t, value: b.v, color: b.c >= b.o ? up : down })) }];
		if (i.show_ma) {
			const ma = sma(bars.map((b) => b.v), i.ma_length);
			plots.push({ key: 'volume_ma', title: `MA ${i.ma_length}`, color: i.ma_color, data: bars.flatMap((b, k) => (ma[k] == null ? [] : [{ time: b.t, value: ma[k] }])) });
		}
		return { plots };
	}
	if (type === 'dividend_yield') {
		// the Pine runs on daily bars; on other timeframes it's worked out on the bars shown, as TradingView does
		return dividend_yield(bars, ctx.dividends || [], i);
	}
	throw new Error(`No indicator ${type}`);
}
