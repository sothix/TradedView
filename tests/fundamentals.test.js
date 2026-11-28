// @ts-nocheck
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { memory_db } from '../src/lib/server/schema.js';
import { parse_fundamentals } from '../src/lib/server/sources/yahoo.js';
import { dividend_stats, refresh_fundamentals, fundamentals_of } from '../src/lib/server/fundamentals.js';
import { ensure_symbol, symbol_by_id } from '../src/lib/server/symbols.js';

const day = (y, m, d) => Date.UTC(y, m - 1, d) / 1000;
const r = (raw) => ({ raw, fmt: String(raw) });

// what Yahoo sent for DEC on 24 Nov 2026, cut down
const summary = {
	quoteSummary: {
		result: [
			{
				price: { currency: 'USD', marketCap: r(837772608) },
				summaryDetail: { marketCap: r(837772608), dividendYield: r(0.0943), dividendRate: r(1.16), trailingPE: r(12.3), beta: r(0.315) },
				defaultKeyStatistics: { floatShares: r(68830803), trailingEps: r(1), beta: r(0.315) },
				earnings: {
					financialCurrency: 'USD',
					earningsChart: {
						quarterly: [
							{ date: '4Q2025', actual: {}, estimate: r(0.6) },
							{ date: '1Q2026', actual: r(0.6986), estimate: r(0.8525) }
						],
						currentQuarterEstimate: r(0.47),
						currentQuarterEstimateDate: '4Q',
						currentQuarterEstimateYear: 2026
					}
				}
			}
		]
	}
};
const series = {
	timeseries: {
		result: [
			{ meta: { type: ['annualTotalRevenue'] }, annualTotalRevenue: [null, { asOfDate: '2024-12-31', currencyCode: 'USD', reportedValue: r(794841000) }, { asOfDate: '2025-12-31', currencyCode: 'USD', reportedValue: r(1611455000) }] },
			{ meta: { type: ['annualNetIncome'] }, annualNetIncome: [{ asOfDate: '2024-12-31', reportedValue: r(-104365000) }, { asOfDate: '2025-12-31', reportedValue: r(341115000) }] },
			{ meta: { type: ['quarterlyTotalRevenue'] }, quarterlyTotalRevenue: [] },
			{ meta: { type: ['quarterlyNetIncome'] } }
		]
	}
};

describe('the details panel: key stats, EPS, income statement', () => {
	it("Yahoo's answer: stats, EPS actual vs estimate, the yearly statement", () => {
		const f = parse_fundamentals(summary, series);
		assert.deepEqual([f.market_cap, f.dividend_rate, f.pe, f.eps_ttm, f.float_shares, f.beta, f.financial_currency], [837772608, 1.16, 12.3, 1, 68830803, 0.315, 'USD']);
		assert.deepEqual(f.eps, [{ period: '4Q2025', actual: null, estimate: 0.6 }, { period: '1Q2026', actual: 0.6986, estimate: 0.8525 }]);
		assert.deepEqual(f.eps_next, { period: '4Q2026', estimate: 0.47 });
		assert.deepEqual(f.income.annual, [{ date: '2024-12-31', revenue: 794841000, net_income: -104365000 }, { date: '2025-12-31', revenue: 1611455000, net_income: 341115000 }]);
		assert.deepEqual(f.income.quarterly, []);
	});

	it('a London stock with parts missing: nulls, not errors', () => {
		const f = parse_fundamentals({ quoteSummary: { result: [{ price: { marketCap: r(332138368) }, summaryDetail: { dividendYield: {}, beta: {} }, earnings: { financialCurrency: 'GBP' } }] } }, {});
		assert.deepEqual([f.market_cap, f.beta, f.float_shares, f.pe, f.eps.length, f.eps_next], [332138368, null, null, null, 0, null]);
	});

	it('kept, asked again only after a day; Yahoo failing keeps what was there', async () => {
		const db = await memory_db();
		const sid = ensure_symbol(db, 'NYSE:DEC');
		db.prepare("UPDATE symbols SET source = 'yahoo', yahoo_symbol = 'DEC', sec_type = 'stock' WHERE id = ?").run(sid);
		const now = day(2026, 11, 24) * 1000;
		let asked = 0;
		const fetch = async () => (asked++, parse_fundamentals(summary, series));
		assert.equal(await refresh_fundamentals(db, symbol_by_id(db, sid), { fetch, now }), true);
		assert.equal(await refresh_fundamentals(db, symbol_by_id(db, sid), { fetch, now: now + 3600_000 }), false);
		assert.equal(asked, 1);
		assert.equal(fundamentals_of(db, sid).market_cap, 837772608);
		const failing = async () => {
			throw new Error('429 from query1.finance.yahoo.com');
		};
		assert.equal(await refresh_fundamentals(db, symbol_by_id(db, sid), { fetch: failing, now: now + 25 * 3600_000 }), false);
		assert.equal(fundamentals_of(db, sid).pe, 12.3, 'still there');
		const at = db.prepare('SELECT fetched_at FROM fundamentals WHERE symbol_id = ?').get(sid).fetched_at;
		const paused = async () => {
			throw Object.assign(new Error('yahoo.com is paused'), { status: 429, paused: true });
		};
		assert.equal(await refresh_fundamentals(db, symbol_by_id(db, sid), { fetch: paused, now: now + 50 * 3600_000 }), false);
		assert.equal(db.prepare('SELECT fetched_at FROM fundamentals WHERE symbol_id = ?').get(sid).fetched_at, at, 'paused: tried again next time');
	});
});

describe('the dividends section', () => {
	const q = (y, m, d, amount, pay = null) => ({ ex_day: day(y, m, d), amount, pay_day: pay });
	const dec = [q(2025, 8, 29, 0.29), q(2025, 11, 28, 0.29), q(2026, 2, 27, 0.29), q(2026, 5, 29, 0.29), q(2026, 8, 28, 0.29, day(2026, 9, 30)), { ex_day: day(2026, 12, 2), amount: null, pay_day: null }];
	it('TTM, how often, indicated, the next one (amount from the yearly rate)', () => {
		const s = dividend_stats(dec, day(2026, 11, 24), 1.16);
		assert.deepEqual(s, { ttm: 1.16, per_year: 4, indicated: 1.16, last_amount: 0.29, last_ex_day: day(2026, 8, 28), last_pay_day: day(2026, 9, 30), next_amount: 0.29, next_ex_day: day(2026, 12, 2), next_pay_day: null });
	});

	it('without a yearly rate: the last one times how often; none announced: no next', () => {
		const s = dividend_stats(dec.slice(0, 5), day(2026, 11, 24));
		assert.deepEqual([s.indicated, s.next_ex_day, s.next_amount], [1.16, null, null]);
		assert.equal(dividend_stats([q(2026, 3, 1, 0.5), q(2026, 9, 1, 0.5)], day(2026, 11, 24)).per_year, 2);
	});

	it('a dividend overdue (stopped?): no indicated yield, the TTM stays', () => {
		const seit = [q(2025, 6, 26, 0.0159), q(2025, 9, 25, 0.0159), q(2025, 12, 24, 0.0159), q(2026, 3, 26, 0.0159)];
		const s = dividend_stats(seit, day(2026, 11, 24));
		assert.deepEqual([s.indicated, s.ttm, s.per_year], [null, 0.0318, 4]);
		assert.equal(dividend_stats(seit, day(2026, 5, 1)).indicated, 0.0636, 'not overdue yet');
	});

	it('nothing paid for two years (or ever): no section', () => {
		assert.equal(dividend_stats([q(2023, 1, 1, 0.5)], day(2026, 11, 24)), null);
		assert.equal(dividend_stats([], day(2026, 11, 24)), null);
	});
});
