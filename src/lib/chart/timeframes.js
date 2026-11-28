// @ts-check
/** The chart's timeframes in the browser (server: bars.js TIMEFRAMES). TradingView's names and order. */
export const TIMEFRAMES = [
	{ tf: '1m', label: '1m', name: '1 minute', seconds: 60 },
	{ tf: '5m', label: '5m', name: '5 minutes', seconds: 300 },
	{ tf: '15m', label: '15m', name: '15 minutes', seconds: 900 },
	{ tf: '30m', label: '30m', name: '30 minutes', seconds: 1800 },
	{ tf: '1h', label: '1h', name: '1 hour', seconds: 3600 },
	{ tf: '4h', label: '4h', name: '4 hours', seconds: 14400 },
	{ tf: '1D', label: 'D', name: '1 day', seconds: 86400 },
	{ tf: '1W', label: 'W', name: '1 week', seconds: 604800 },
	{ tf: '1M', label: 'M', name: '1 month', seconds: 2592000 }
];

/** The ones on the top bar (TradingView's favourites as the user had them: 5m 30m 4h D W M). */
export const FAVOURITES = ['5m', '30m', '4h', '1D', '1W', '1M'];

/** @param {string} tf */
export const seconds_of = (tf) => TIMEFRAMES.find((x) => x.tf === tf)?.seconds || 86400;

/**
 * Where a bar of this timeframe that holds `now` starts (unix seconds) - for live prices on the last bar.
 * Daily and longer: 00:00 UTC of the day (the week's Monday, the month's 1st).
 * @param {string} tf @param {number} now unix seconds
 */
export function bar_start(tf, now) {
	if (tf === '1D') return Math.floor(now / 86400) * 86400;
	if (tf === '1W') {
		const day = Math.floor(now / 86400) * 86400;
		return day - ((new Date(day * 1000).getUTCDay() + 6) % 7) * 86400;
	}
	if (tf === '1M') {
		const d = new Date(now * 1000);
		return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000;
	}
	const s = seconds_of(tf);
	return Math.floor(now / s) * s;
}
