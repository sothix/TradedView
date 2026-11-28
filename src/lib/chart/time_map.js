// @ts-check
/**
 * Times <-> places on the chart for drawings. lightweight-charts places bars by their index ("logical"), and a
 * drawing's ends can be between bars, before the first or after the last (a trend line into the future). So a
 * time is turned into a fractional index: between two bars, in proportion; past the ends, by the bar length.
 * (Pure - tested.)
 */

/**
 * @param {number[]} times bar times, oldest first @param {number} t @param {number} step seconds per bar
 * @returns {number} the fractional bar index
 */
export function time_to_logical(times, t, step) {
	const n = times.length;
	if (!n) return 0;
	if (t <= times[0]) return (t - times[0]) / step;
	if (t >= times[n - 1]) return n - 1 + (t - times[n - 1]) / step;
	let lo = 0;
	let hi = n - 1;
	while (hi - lo > 1) {
		const mid = (lo + hi) >> 1;
		if (times[mid] <= t) lo = mid;
		else hi = mid;
	}
	return lo + (t - times[lo]) / (times[hi] - times[lo]);
}

/**
 * @param {number[]} times @param {number} logical @param {number} step @returns {number} unix seconds
 */
export function logical_to_time(times, logical, step) {
	const n = times.length;
	if (!n) return 0;
	if (logical <= 0) return Math.round(times[0] + logical * step);
	if (logical >= n - 1) return Math.round(times[n - 1] + (logical - (n - 1)) * step);
	const i = Math.floor(logical);
	return Math.round(times[i] + (logical - i) * (times[i + 1] - times[i]));
}

/**
 * The bar a day falls in (a hand on a buy day): the bar it is in on a daily / weekly / monthly chart; on an
 * intraday chart a day's 00:00 comes before its first bar, so it goes to that one. null when the day is
 * before the bars, or after the last bar's day.
 * @param {number[]} times bar times, oldest first @param {number} t unix seconds
 * @returns {number | null}
 */
export function bar_index_at(times, t) {
	const n = times.length;
	if (!n) return null;
	const day = (/** @type {number} */ x) => Math.floor(x / 86400);
	let lo = -1;
	let hi = n;
	while (hi - lo > 1) {
		const mid = (lo + hi) >> 1;
		if (times[mid] <= t) lo = mid;
		else hi = mid;
	}
	// the next bar is on the day itself and this one isn't: a 00:00 before the day's first intraday bar
	if (hi < n && day(times[hi]) === day(t) && (lo < 0 || day(times[lo]) !== day(t))) return hi;
	if (lo < 0) return null;
	// past the last bar: only on that bar's own day (a daily bar), or within a week / month bar
	if (lo === n - 1 && n > 1 && t - times[lo] >= times[lo] - times[lo - 1] && day(t) !== day(times[lo])) return null;
	return lo;
}

/**
 * The time of the bar nearest a fractional index (snapping a click to a bar).
 * @param {number[]} times @param {number} logical @param {number} step
 */
export function snap_time(times, logical, step) {
	return logical_to_time(times, Math.round(logical), step);
}
