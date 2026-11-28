// @ts-nocheck
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { memory_db } from '../src/lib/server/schema.js';
import { parse_calendar, parse_earnings } from '../src/lib/server/sources/yahoo.js';
import { store_calendar, store_earnings, events_of, refresh_events, with_quarterly_eps } from '../src/lib/server/events.js';
import { ensure_symbol, symbol_by_id } from '../src/lib/server/symbols.js';

const day = (y, m, d) => Date.UTC(y, m - 1, d) / 1000;

// what Yahoo sent for DEC on 24 Nov 2026 (cut down)
const calendar_json = {
	quoteSummary: {
		result: [{ calendarEvents: { earnings: { earningsDate: [{ raw: 1793826000, fmt: '2026-11-04' }] }, exDividendDate: { raw: 1796169600, fmt: '2026-12-02' }, dividendDate: { raw: 1801353600, fmt: '2027-01-31' } } }],
		error: null
	}
};
const earnings_json = {
	finance: {
		result: [
			{
				documents: [
					{
						columns: [{ id: 'startdatetime' }, { id: 'eventtype' }, { id: 'epsestimate' }, { id: 'epsactual' }],
						rows: [
							['2025-05-12T06:20:00.000Z', '2', 0.02, null],
							['2025-05-09T13:00:00.000Z', '11', null, null],
							['2025-03-17T08:31:00.000Z', '2', 0.51, 0.6],
							['2025-03-17T13:00:00.000Z', '1', null, null],
							['2024-09-10T13:00:00.000Z', '1', null, null]
						]
					}
				]
			}
		]
	}
};

describe("Yahoo's dividend and earnings dates", () => {
	it('the calendar: next earnings, ex-date, payment date', () => {
		assert.deepEqual(parse_calendar(calendar_json), { earnings: [1793826000], ex_dividend: 1796169600, pay_date: 1801353600 });
		assert.deepEqual(parse_calendar({}), { earnings: [], ex_dividend: null, pay_date: null });
	});

	it('the earnings calendar: reports, a call only where the day has no report, meetings left out', () => {
		const r = parse_earnings(earnings_json);
		assert.deepEqual(
			r.map((x) => [new Date(x.time * 1000).toISOString().slice(0, 10), x.eps_estimate, x.eps_actual]),
			[
				['2024-09-10', null, null],
				['2025-03-17', 0.51, 0.6],
				['2025-05-12', 0.02, null]
			]
		);
	});
});

describe('the D and E markers', () => {
	it('dividends with their payment date where known; an announced ex-date with no amount yet; earnings', async () => {
		const db = await memory_db();
		const sid = ensure_symbol(db, 'NYSE:DEC');
		db.prepare("INSERT INTO dividends (symbol_id, ex_date, amount, source) VALUES (?, '2026-08-28', 0.29, 'yahoo'), (?, '2026-05-29', 0.29, 'yahoo')").run(sid, sid);
		// Yahoo said Sep 30 is the payment date then: it belongs to the 28 Aug ex-date
		store_calendar(db, sid, { earnings: [], ex_dividend: null, pay_date: day(2026, 9, 30) + 3600 });
		store_calendar(db, sid, parse_calendar(calendar_json));
		store_earnings(db, sid, parse_earnings(earnings_json));
		const e = events_of(db, sid);
		assert.deepEqual(e.dividends, [
			{ ex_day: day(2026, 5, 29), amount: 0.29, paid: null, pay_day: null },
			{ ex_day: day(2026, 8, 28), amount: 0.29, paid: null, pay_day: day(2026, 9, 30) },
			{ ex_day: day(2026, 12, 2), amount: null, paid: null, pay_day: day(2027, 1, 31) }
		]);
		assert.deepEqual(e.splits, []);
		assert.deepEqual(e.earnings.map((x) => x.day), [day(2024, 9, 10), day(2025, 3, 17), day(2025, 5, 12), day(2026, 11, 4)]);
		store_earnings(db, sid, [{ time: day(2025, 3, 17) + 100, eps_estimate: null, eps_actual: null }]);
		assert.equal(events_of(db, sid).earnings[1].eps_actual, 0.6, 'asked again: what was known stays');
	});

	it('Yahoo is asked at most every 12 hours, only for Yahoo symbols; a failure is kept, not thrown', async () => {
		const db = await memory_db();
		const sid = ensure_symbol(db, 'NYSE:DEC');
		db.prepare("UPDATE symbols SET source = 'yahoo', yahoo_symbol = 'DEC', sec_type = 'stock' WHERE id = ?").run(sid);
		let asked = 0;
		const o = { calendar: async () => (asked++, parse_calendar(calendar_json)), earnings: async () => [], now: day(2026, 11, 24) * 1000 };
		assert.equal(await refresh_events(db, symbol_by_id(db, sid), o), true);
		assert.equal(await refresh_events(db, symbol_by_id(db, sid), { ...o, now: o.now + 3600_000 }), false);
		assert.equal(asked, 1);
		const bad = { calendar: async () => { throw new Error('401 from query1.finance.yahoo.com'); }, earnings: async () => [], now: o.now + 13 * 3600_000 };
		assert.equal(await refresh_events(db, symbol_by_id(db, sid), bad), false);
		assert.match(db.prepare('SELECT error FROM event_fetches WHERE symbol_id = ?').get(sid).error, /401/);
		const paused = { calendar: async () => { throw Object.assign(new Error('yahoo.com is paused'), { status: 429, paused: true }); }, earnings: async () => [], now: o.now + 26 * 3600_000 };
		const before = db.prepare('SELECT at FROM event_fetches WHERE symbol_id = ?').get(sid).at;
		assert.equal(await refresh_events(db, symbol_by_id(db, sid), paused), false);
		assert.equal(db.prepare('SELECT at FROM event_fetches WHERE symbol_id = ?').get(sid).at, before, 'Yahoo paused: asked again next time, not in 12 hours');
		const bond = ensure_symbol(db, 'FINRA:IEP5906695');
		assert.equal(await refresh_events(db, symbol_by_id(db, bond), o), false, 'a bond: nothing asked');
	});
});

describe("Yahoo's quarterly EPS onto the E markers", () => {
	// DEC as Yahoo had it on 25 Nov 2026
	const eps = [
		{ period: '4Q2025', actual: null, estimate: 0.6 },
		{ period: '1Q2026', actual: 0.6986, estimate: 0.8525 },
		{ period: '2Q2026', actual: 0.5309, estimate: 0.315 },
		{ period: '3Q2026', actual: 0.6468, estimate: 0.494 }
	];
	const ends = ['2025-09-30', '2025-12-31', '2026-03-31', '2026-06-30', '2026-09-30'];
	const e = (y, m, d) => ({ day: day(y, m, d), time: day(y, m, d), eps_estimate: null, eps_actual: null });

	it('each quarter on the first results day after its end; a quarter with no results day is left out', () => {
		const out = with_quarterly_eps([e(2026, 3, 1), e(2026, 8, 5), e(2026, 11, 4)], eps, ends);
		assert.deepEqual(out.map((x) => [x.day, x.eps_actual, x.eps_estimate, x.period ?? null]), [
			[day(2026, 3, 1), null, 0.6, '4Q2025'],
			[day(2026, 8, 5), 0.5309, 0.315, '2Q2026'],
			[day(2026, 11, 4), 0.6468, 0.494, '3Q2026']
		]);
	});

	it("a financial year that isn't the calendar's: the quarters' ends come from Yahoo's statement, not the label", () => {
		// a December-ending fiscal "1Q2026" (Apple-like): reported at the end of January, not in May
		const out = with_quarterly_eps([e(2026, 1, 29), e(2026, 4, 30)], [{ period: '1Q2026', actual: 2.1, estimate: 2.0 }], ['2025-12-27']);
		assert.deepEqual(out.map((x) => x.eps_actual), [2.1, null]);
	});

	it('what an E already has is kept; no quarters, nothing changes', () => {
		const had = [{ ...e(2026, 11, 4), eps_actual: 0.7, eps_estimate: 0.5 }];
		assert.equal(with_quarterly_eps(had, eps, ends)[0].eps_actual, 0.7);
		assert.equal(with_quarterly_eps(had, [], ends), had);
	});
});
