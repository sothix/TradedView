// @ts-check
/**
 * The chart as last left (settings.chart): symbol, timeframe, chart type and the indicators with their inputs.
 * A page sends it whenever it changes; this keeps only what belongs (pure - tested).
 */
import { TIMEFRAMES } from './bars.js';
import { INDICATORS, clean_inputs } from '../indicators/index.js';

export const CHART_TYPES = ['candles', 'bars', 'line', 'area', 'hollow'];

/** @param {any} v */
export function clean_chart_setting(v) {
	const tv_symbol = String(v?.tv_symbol || 'NASDAQ:AAPL').toUpperCase().slice(0, 60);
	const tf = v?.tf in TIMEFRAMES ? v.tf : '1D';
	const chart_type = CHART_TYPES.includes(v?.chart_type) ? v.chart_type : 'candles';
	const seen = new Set();
	const indicators = (Array.isArray(v?.indicators) ? v.indicators : [])
		.filter((/** @type {any} */ x) => INDICATORS[x?.type])
		.slice(0, 20)
		.map((/** @type {any} */ x, /** @type {number} */ k) => {
			let id = typeof x.id === 'string' && /^[\w-]{1,20}$/.test(x.id) ? x.id : `${x.type}_${k}`;
			while (seen.has(id)) id = `${id}_`;
			seen.add(id);
			return { id, type: x.type, inputs: clean_inputs(x.type, x.inputs), visible: x.visible !== false };
		});
	return { tv_symbol, tf, chart_type, indicators };
}
