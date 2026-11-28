// @ts-nocheck
// The port of the user's "Soths Dividend Yield" Pine script. On TradingView, NYSE:DEC (12.30, paying $0.29 a
// quarter) with the user's inputs (Current Dividend off, Locked Period off, TTM off, Median on) showed
// 9.43 / 4.00 / 9.43 / 4.00 on 24 Nov 2026.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dividend_yield, per_year_from_gaps } from '../src/lib/indicators/dividend_yield.js';
import { compute, clean_inputs, sma } from '../src/lib/indicators/index.js';

const DAY = 86400;
const start = Date.UTC(2024, 0, 1) / 1000;
/** two years of weekdays at a price */
function days(price = 12.3, n = 730) {
	const out = [];
	for (let k = 0; k < n; k++) {
		const t = start + k * DAY;
		const wd = new Date(t * 1000).getUTCDay();
		if (wd !== 0 && wd !== 6) out.push({ t, o: price, h: price, l: price, c: price, v: 1000 });
	}
	return out;
}
/** quarterly $0.29, on weekdays */
const quarterly = ['2024-02-27', '2024-05-28', '2024-08-27', '2024-11-26', '2025-02-26', '2025-05-28', '2025-08-27', '2025-11-26'].map((ex_date) => ({ ex_date, amount: 0.29 }));
const users_inputs = { c_switch: false, current_div_amount: 16, dividend_frequency_switch: false, dividend_frequency_lock: 2, ttm_switch: false, median_switch: true };
const last = (plot) => plot.data[plot.data.length - 1].value;

describe('Soths Dividend Yield', () => {
	it("DEC's numbers: 9.43 / 4.00 / 9.43 / 4.00, in the legend's order", () => {
		const r = dividend_yield(days(), quarterly, users_inputs);
		assert.deepEqual(r.plots.map((p) => p.title), ['annualYield', 'Median periods', 'Median yield', 'Periods']);
		assert.deepEqual(r.plots.map(last), [9.43, 4, 9.43, 4]);
		assert.equal(r.table, null);
	});

	it('every switch on: TTM, the current dividend and its table, the locked period', () => {
		const r = dividend_yield(days(), quarterly, { c_switch: true, current_div_amount: 1.2, dividend_frequency_switch: true, dividend_frequency_lock: 12, ttm_switch: true, median_switch: true });
		const by = Object.fromEntries(r.plots.map((p) => [p.key, p]));
		assert.equal(last(by.annual), 28.29, '0.29 x 12 / 12.30');
		assert.equal(last(by.ttm), 9.43, '4 x 0.29 in the last 365 days');
		assert.ok(Math.abs(last(by.current) - 9.756) < 0.001);
		assert.equal(last(by.frequency), 12);
		assert.equal(by.frequency.color, '#9C27B0', 'purple when locked');
		assert.equal(r.table, '1.2 / 12.3 = 9.76%');
	});

	it('nothing before the first dividend; the median waits for 61 bars', () => {
		const r = dividend_yield(days(), quarterly, users_inputs);
		const annual = r.plots.find((p) => p.key === 'annual');
		assert.equal(annual.data[0].time, Date.UTC(2024, 1, 27) / 1000);
		const median = r.plots.find((p) => p.key === 'median_div');
		assert.equal(median.data[59].value, 0);
		assert.equal(median.data[60].value, 0, 'the counts so far are 0 and 1');
	});

	it('the trailing year drops a dividend after 365 days - one a bar, as the Pine does', () => {
		// one dividend only, two years ago
		const r = dividend_yield(days(), [{ ex_date: '2024-01-03', amount: 0.5 }], { ...users_inputs, ttm_switch: true });
		const freq = r.plots.find((p) => p.key === 'frequency');
		const at = (iso) => freq.data.find((x) => x.time === Date.parse(`${iso}T00:00:00Z`) / 1000)?.value;
		assert.equal(at('2024-06-03'), 1);
		assert.equal(at('2025-01-06'), 0, 'gone after a year');
	});

	it('a dividend on a day with no bar counts on the next bar', () => {
		const r = dividend_yield(days(), [{ ex_date: '2024-03-02', amount: 0.29 }], users_inputs); // a Saturday
		assert.equal(r.plots.find((p) => p.key === 'annual').data[0].time, Date.UTC(2024, 2, 4) / 1000);
	});

	it('London in pounds: price and dividend in the same unit give the same yield', () => {
		const pence = dividend_yield(days(968), quarterly.map((d) => ({ ...d, amount: 21.567 })), users_inputs);
		const pounds = dividend_yield(days(9.68), quarterly.map((d) => ({ ...d, amount: 0.21567 })), users_inputs);
		assert.deepEqual(pounds.plots.map(last), pence.plots.map(last));
		assert.equal(last(pounds.plots[0]), 8.91);
	});
});

describe('the other indicators', () => {
	// NLY-like: quarterly $0.29, but this year's dates a day before last year's - the Pine counts 5 a year for a day
	const drifting = ['2024-03-28', '2024-06-27', '2024-09-26', '2024-12-27', '2025-03-27', '2025-06-26', '2025-09-25', '2025-12-26'].map((ex_date) => ({ ex_date, amount: 0.29 }));
	const blue = (r) => r.plots.find((p) => p.key === 'annual').data;

	it('Smooth: an ex-date a day early is no bump; Smooth off (the Pine) has it', () => {
		const smooth = blue(dividend_yield(days(), drifting, users_inputs));
		const pine = blue(dividend_yield(days(), drifting, { ...users_inputs, smooth: false }));
		const after_first_year = (data) => data.filter((x) => x.time > Date.UTC(2025, 1, 1) / 1000);
		assert.deepEqual([...new Set(after_first_year(smooth).map((x) => x.value))], [9.43], 'flat at 0.29 x 4 / 12.30');
		assert.ok(after_first_year(pine).some((x) => x.value === 11.79), 'the Pine: 0.29 x 5 / 12.30 on the bump days');
	});

	it('Smooth: a dividend overdue by half a gap again - the blue line is the TTM yield, falling as they go', () => {
		const stopped = quarterly.slice(0, 4); // the last on 26 Nov 2024
		const data = blue(dividend_yield(days(), stopped, users_inputs));
		const at = (y, m, d) => data.find((x) => x.time >= Date.UTC(y, m - 1, d) / 1000).value;
		assert.equal(at(2024, 12, 20), 9.43, 'not overdue yet');
		assert.equal(at(2025, 1, 20), 9.43, '55 days: still within a gap and a half (137 days)');
		assert.equal(at(2025, 4, 20), 7.07, 'overdue: TTM, three of the four still in the year (0.87 / 12.30)');
		assert.equal(at(2025, 12, 1), 0, 'none in the last year');
		assert.equal(blue(dividend_yield(days(), stopped, { ...users_inputs, smooth: false })).find((x) => x.time >= Date.UTC(2025, 3, 20) / 1000).value, 7.07, 'the Pine: the count falls to 3 - by chance the same here');
	});

	it("Smooth: a stopped dividend's median line falls with it, as the Pine's does (AMC: 3c in March 2020, 42% in 2026)", () => {
		const stopped = quarterly.slice(0, 4); // the last on 26 Nov 2024
		const r = dividend_yield(days(), stopped, users_inputs);
		const plot = (k) => r.plots.find((p) => p.key === k).data;
		const at = (data, y, m, d) => data.find((x) => x.time >= Date.UTC(y, m - 1, d) / 1000).value;
		assert.equal(at(plot('median_yield'), 2025, 1, 20), 9.43, 'not stopped yet: 0.29 x 4 / 12.30');
		assert.equal(at(plot('median_yield'), 2025, 4, 20), 7.07, 'stopped: the TTM yield');
		assert.equal(at(plot('median_yield'), 2025, 12, 1), 0, 'none in the last year: 0, not 0.29 x 4 for ever');
		const later = dividend_yield(days(12.3, 900), stopped, users_inputs); // to June 2026: 60 bars after the last left the year
		assert.equal(last(later.plots.find((p) => p.key === 'median_div')), 0, 'the median count: none a year');
		const pine = dividend_yield(days(12.3, 900), stopped, { ...users_inputs, smooth: false });
		assert.equal(last(pine.plots.find((p) => p.key === 'median_yield')), 0, 'the Pine: 0 too, once its 60-bar median has caught up');
	});

	it('how often from the gaps: quarterly, twice a year, monthly; one late date changes nothing', () => {
		const t = (s) => Date.parse(`${s}T00:00:00Z`) / 1000;
		assert.equal(per_year_from_gaps(['2024-02-27', '2024-05-28', '2024-08-27', '2024-11-26'].map(t)), 4);
		assert.equal(per_year_from_gaps(['2024-03-01', '2024-09-01', '2025-03-01'].map(t)), 2);
		assert.equal(per_year_from_gaps(['2024-01-05', '2024-02-05', '2024-03-05', '2024-04-05'].map(t)), 12);
		assert.equal(per_year_from_gaps(['2024-02-27', '2024-05-28', '2024-09-20', '2024-11-26', '2025-02-26'].map(t)), 4);
		assert.equal(per_year_from_gaps([t('2024-01-01')]), null);
	});

	it('SMA', () => {
		assert.deepEqual(sma([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]);
		const bars = [1, 2, 3, 4].map((c, k) => ({ t: k, o: c, h: c, l: c, c, v: 0 }));
		const r = compute('sma', bars, { length: 2, color: '#ff0000' });
		assert.deepEqual(r.plots[0].data, [{ time: 1, value: 1.5 }, { time: 2, value: 2.5 }, { time: 3, value: 3.5 }]);
		assert.equal(r.plots[0].color, '#FF0000');
		assert.equal(r.plots[0].title, 'SMA 2');
	});

	it('Volume: green up, red down, half see-through; its MA when asked', () => {
		const bars = [{ t: 1, o: 1, h: 2, l: 1, c: 2, v: 10 }, { t: 2, o: 2, h: 2, l: 1, c: 1, v: 30 }];
		const r = compute('volume', bars, { show_ma: true, ma_length: 2 });
		assert.deepEqual(r.plots[0].data, [{ time: 1, value: 10, color: '#08998180' }, { time: 2, value: 30, color: '#F2364580' }]);
		assert.deepEqual(r.plots[1].data, [{ time: 2, value: 20 }]);
	});

	it('inputs are checked: unknown keys go, numbers are kept in range, bad colours fall back', () => {
		assert.deepEqual(clean_inputs('sma', { length: 0, color: 'red', source: 'nope', extra: 1 }), { length: 1, source: 'close', color: '#2962FF', width: 1 });
		assert.equal(clean_inputs('dividend_yield', { dividend_frequency_lock: 2.6 }).dividend_frequency_lock, 3);
		assert.throws(() => clean_inputs('rsi', {}), /No indicator/);
	});
});
