// @ts-check
/**
 * "Soths Dividend Yield" - the user's own TradingView indicator (Pine v6, version 375, saved in
 * import/tradingview/soths_dividend_yield.pine), ported bar for bar. Pure: bars + dividends in, plots out.
 *
 * What the Pine does on each daily bar, in its order:
 *  1. `ary_div_periods` gets how many dividends the last 365 days held (as of the bar BEFORE - this happens
 *     before step 2). Once it holds 61 counts, `median_div` = the middle one (sorted[30]) and the oldest goes.
 *  2. On an ex-dividend day the dividend (and the day) go into the trailing-year list; then at most ONE entry
 *     older than 365 days is dropped.
 *  3. dividendFrequency = the list's length (12 when 10 or more), or the locked "Current Period".
 *  4. annualYield = last dividend x frequency / close x 100, rounded to 2 places (blue).
 *     TTM = the list's dividends added up / close x 100 (red). median: median_div and its yield (orange).
 *     current yield = the typed "Current Dividend" / close x 100 (purple).
 * The split handling in the Pine works out the same as without it (both branches use the same formula), and
 * TradingView's adjusted-close multiplier is 1 here (prices are not dividend-adjusted), so neither is needed.
 * Prices and dividends must be in the same unit - both in pounds for London (readme_ai.md rule 13).
 *
 * "Smooth" (on by default; the user, 24 Nov 2026: "could we remove the bumps?"): the Pine counts the dividends
 * of the last 365 days, so an ex-date a day earlier than last year's reads 5 a year for a day or two (the blue
 * line jumps a quarter), a day later reads 3. Smooth works out how often it pays from the gaps between the
 * last ex-dates instead (per_year_from_gaps) - one early or late date changes nothing - and once a dividend is
 * overdue by half a gap again (stopped? SEIT's last was in March 2026) the blue line is the TTM yield. The
 * median line then follows the smooth figure - until the dividend is overdue: then it counts the trailing
 * year's dividends again, as the Pine does, and its yield is the TTM's (AMC's last was 3 cents in March 2020:
 * the median line still read 42% in Nov 2026 - the user, 25 Nov 2026). Off: the Pine exactly, to compare with
 * TradingView.
 */

export const DIVIDEND_YIELD = {
	type: 'dividend_yield',
	name: 'Soths Dividend Yield',
	pane: 'own',
	inputs: [
		{ key: 'c_switch', label: 'Enable Current Dividend', type: 'bool', default: true },
		{ key: 'current_div_amount', label: 'Current Dividend', type: 'float', default: 9, step: 0.1, min: 0 },
		{ key: 'dividend_frequency_switch', label: 'Enable Locked Period', type: 'bool', default: true },
		{ key: 'dividend_frequency_lock', label: 'Current Period', type: 'int', default: 4, step: 1, min: 0, max: 365 },
		{ key: 'ttm_switch', label: 'Show TTM', type: 'bool', default: true },
		{ key: 'median_switch', label: 'Use Median Last 60 days', type: 'bool', default: true },
		{ key: 'smooth', label: 'Smooth (how often from the gaps; stopped dividends drop to TTM)', type: 'bool', default: true }
	],
	/** The legend shows the number inputs, as TradingView does ("Soths Dividend Yield 16 2"). */
	legend_inputs: ['current_div_amount', 'dividend_frequency_lock']
};

const YEAR_MS = 31536000000;
const DAY = 86400;
const FREQUENCIES = [1, 2, 3, 4, 6, 12];

/**
 * How many times a year it pays, from the gaps between ex-dates: the middle gap of the last 8, to the nearest of
 * 1, 2, 3, 4, 6, 12. null with fewer than two. (Pure - tested; the details panel's dividend figures use it too.)
 * @param {number[]} days ex-dates, unix seconds, oldest first
 */
export function per_year_from_gaps(days) {
	const last = days.slice(-9);
	if (last.length < 2) return null;
	const gaps = last.slice(1).map((d, k) => (d - last[k]) / DAY).sort((a, b) => a - b);
	const median = gaps[Math.floor(gaps.length / 2)];
	return FREQUENCIES.reduce((best, f) => (Math.abs(365 / f - median) < Math.abs(365 / best - median) ? f : best), 1);
}
/** Pine's math.round(x, 2) */
const round2 = (/** @type {number} */ x) => Math.round(x * 100) / 100;

/**
 * @param {{ t: number, c: number }[]} bars daily, oldest first (t = unix seconds)
 * @param {{ ex_date: string, amount: number }[]} dividends
 * @param {Record<string, any>} inputs
 * @returns {{ plots: { key: string, title: string, color: string, data: { time: number, value: number }[] }[], table: string | null }}
 */
export function dividend_yield(bars, dividends, inputs) {
	const i = { ...Object.fromEntries(DIVIDEND_YIELD.inputs.map((x) => [x.key, x.default])), ...inputs };
	/** @type {Map<number, number>} ex-date (00:00 UTC) -> amount */
	const div_on = new Map();
	for (const d of dividends) {
		const t = Date.parse(`${d.ex_date}T00:00:00Z`) / 1000;
		div_on.set(t, (div_on.get(t) || 0) + d.amount);
	}
	const div_days = [...div_on.keys()].sort((a, b) => a - b);

	/** @type {number[]} */ const ary_div_periods = [];
	/** @type {number[]} */ const ary_ttm = [];
	/** @type {number[]} */ const ary_time = [];
	let median_div = 0;
	/** @type {number | null} the last dividend so far (gaps off) */
	let dividend = null;
	let next_div = 0;
	/** @type {number[]} the ex-dates so far (smooth) */
	const paid_days = [];

	const out = {
		annual: /** @type {{ time: number, value: number }[]} */ ([]),
		ttm: /** @type {{ time: number, value: number }[]} */ ([]),
		median_div: /** @type {{ time: number, value: number }[]} */ ([]),
		median_yield: /** @type {{ time: number, value: number }[]} */ ([]),
		current: /** @type {{ time: number, value: number }[]} */ ([]),
		frequency: /** @type {{ time: number, value: number }[]} */ ([])
	};
	let freq_colour = '#4CAF50';

	for (const bar of bars) {
		const time = bar.t;
		const close = bar.c;
		// a dividend whose ex-date falls on (or, for a day with no bar, just before) this bar
		/** @type {number | null} */
		let dividend2 = null;
		while (next_div < div_days.length && div_days[next_div] <= time) {
			const amount = /** @type {number} */ (div_on.get(div_days[next_div]));
			dividend2 = (dividend2 || 0) + amount;
			dividend = amount;
			paid_days.push(div_days[next_div]);
			next_div++;
		}
		// smooth: how often, from the gaps (null: the Pine's count)
		const smooth_freq = i.smooth ? per_year_from_gaps(paid_days) : null;
		// smooth: the last dividend overdue by half a gap again (by how often it paid, whatever the lock) - stopped?
		const stopped = smooth_freq != null && time - paid_days[paid_days.length - 1] > 1.5 * (365 / smooth_freq) * DAY;

		// 1. the median of the counts over the last 60 bars (smooth: of the smooth figure, the Pine's count once stopped)
		ary_div_periods.unshift(smooth_freq != null && !stopped ? smooth_freq : ary_ttm.length);
		if (ary_div_periods.length > 60) {
			const sorted = [...ary_div_periods].sort((a, b) => a - b);
			median_div = sorted[30];
			ary_div_periods.pop();
		}

		// 2. the trailing year
		if (dividend2 != null) {
			ary_ttm.unshift(dividend2);
			ary_time.unshift(time * 1000);
		}
		if (ary_ttm.length > 0 && ary_time[ary_time.length - 1] < time * 1000 - YEAR_MS) {
			ary_ttm.pop();
			ary_time.pop();
		}

		// 3. how often it pays
		let frequency = smooth_freq ?? (ary_ttm.length >= 10 ? 12 : ary_ttm.length);
		freq_colour = '#4CAF50';
		if (i.dividend_frequency_switch) {
			frequency = Number(i.dividend_frequency_lock);
			freq_colour = '#9C27B0';
		}

		// 4. the plots (smooth: a dividend overdue by half a gap again - the blue line is the TTM yield)
		const overdue = i.smooth && paid_days.length > 0 && frequency > 0 && time - paid_days[paid_days.length - 1] > 1.5 * (365 / frequency) * DAY;
		if (dividend != null && close > 0) {
			const ttm_sum = ary_ttm.reduce((s, x) => s + x, 0);
			out.annual.push({ time, value: overdue ? round2((ttm_sum / close) * 100) : round2(((dividend * frequency) / close) * 100) });
			if (i.median_switch) out.median_yield.push({ time, value: stopped ? round2((ttm_sum / close) * 100) : round2(((dividend * median_div) / close) * 100) });
		}
		if (i.ttm_switch && ary_ttm.length && close > 0) out.ttm.push({ time, value: round2((ary_ttm.reduce((s, x) => s + x, 0) / close) * 100) });
		if (i.median_switch) out.median_div.push({ time, value: median_div });
		if (i.c_switch && close > 0) out.current.push({ time, value: (Number(i.current_div_amount) / close) * 100 });
		out.frequency.push({ time, value: frequency });
	}

	const last_close = bars.length ? bars[bars.length - 1].c : 0;
	const table = i.c_switch && last_close > 0 ? `${Number(i.current_div_amount)} / ${last_close} = ${round2((Number(i.current_div_amount) / last_close) * 100)}%` : null;

	// in the Pine's plot order (the legend's order)
	const plots = [
		{ key: 'annual', title: 'annualYield', color: '#2196F3', data: out.annual },
		...(i.ttm_switch ? [{ key: 'ttm', title: 'TTM', color: '#F44336', data: out.ttm }] : []),
		...(i.median_switch
			? [
					{ key: 'median_div', title: 'Median periods', color: '#FF9800', data: out.median_div },
					{ key: 'median_yield', title: 'Median yield', color: '#FF9800', data: out.median_yield }
				]
			: []),
		...(i.c_switch ? [{ key: 'current', title: 'Current yield', color: '#9C27B0', data: out.current }] : []),
		{ key: 'frequency', title: 'Periods', color: freq_colour, data: out.frequency }
	];
	return { plots, table };
}
