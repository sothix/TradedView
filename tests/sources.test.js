// @ts-nocheck
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parse_chart, parse_spark } from '../src/lib/server/sources/yahoo.js';
import { parse_candles } from '../src/lib/server/sources/moex.js';
import { parse_csv } from '../src/lib/server/sources/fred.js';
import { main_currency } from '../src/lib/server/sources/units.js';
import { yahoo_candidates, ibkr_hint, parse_tv_symbol, resolve_symbol, ensure_symbol, symbol_by_tv } from '../src/lib/server/symbols.js';
import { memory_db } from '../src/lib/server/schema.js';

describe('minor currency units', () => {
	it('pence, cents and agorot to the main currency', () => {
		assert.deepEqual(main_currency('GBp'), { currency: 'GBP', div: 100 });
		assert.deepEqual(main_currency('GBX'), { currency: 'GBP', div: 100 });
		assert.deepEqual(main_currency('ZAc'), { currency: 'ZAR', div: 100 });
		assert.deepEqual(main_currency('ILA'), { currency: 'ILS', div: 100 });
		assert.deepEqual(main_currency('GBP'), { currency: 'GBP', div: 1 });
		assert.deepEqual(main_currency('usd'), { currency: 'USD', div: 1 });
	});
});

// DEC.L's chart answer, cut down: two days in pence (one a holiday with nulls), a dividend in pence
const DEC_L = {
	chart: {
		result: [
			{
				meta: { currency: 'GBp', symbol: 'DEC.L', exchangeName: 'LSE', longName: 'Diversified Energy Company PLC', gmtoffset: 0, exchangeTimezoneName: 'Europe/London', regularMarketPrice: 968, chartPreviousClose: 970 },
				timestamp: [Date.UTC(2026, 10, 20, 8) / 1000, Date.UTC(2026, 10, 23, 8) / 1000, Date.UTC(2026, 10, 24, 8) / 1000],
				indicators: { quote: [{ open: [960, null, 965], high: [972, null, 975], low: [955, null, 960], close: [970, null, 968], volume: [1000, null, 1200] }] },
				events: { dividends: { 1: { amount: 21.567001, date: Date.UTC(2026, 7, 27, 7) / 1000 } }, splits: { 1700000000: { date: 1700000000, numerator: 1, denominator: 20 } } }
			}
		]
	}
};

describe('Yahoo', () => {
	it('a daily chart: bars at 00:00 UTC of the day, pence to pounds, holidays skipped', () => {
		const r = parse_chart(DEC_L, '1D');
		assert.deepEqual(r.bars, [
			{ t: Date.UTC(2026, 10, 20) / 1000, o: 9.6, h: 9.72, l: 9.55, c: 9.7, v: 1000 },
			{ t: Date.UTC(2026, 10, 24) / 1000, o: 9.65, h: 9.75, l: 9.6, c: 9.68, v: 1200 }
		]);
		assert.deepEqual(r.dividends, [{ ex_date: '2026-08-27', amount: 0.21567001 }]);
		assert.deepEqual(r.splits, [{ date: '2023-11-14', numerator: 1, denominator: 20 }]);
		assert.deepEqual([r.meta.currency, r.meta.div, r.meta.price, r.meta.prev_close, r.meta.name], ['GBP', 100, 9.68, 9.7, 'Diversified Energy Company PLC']);
	});

	it('a US exchange in its own time zone: the bar is on the New York day', () => {
		const ny = structuredClone(DEC_L);
		ny.chart.result[0].meta = { currency: 'USD', gmtoffset: -18000 };
		// 13:30 UTC on 24 Nov = 08:30 in New York, still the 24th; 02:00 UTC on the 25th = the 24th in New York
		ny.chart.result[0].timestamp = [Date.UTC(2026, 10, 24, 13, 30) / 1000, null, Date.UTC(2026, 10, 25, 2, 0) / 1000];
		const r = parse_chart(ny, '1D');
		assert.equal(r.bars.length, 1, 'both are the 24th: the later one wins');
		assert.equal(r.bars[0].t, Date.UTC(2026, 10, 24) / 1000);
		assert.equal(r.bars[0].c, 968, 'dollars are not divided');
	});

	it('intraday bars keep their real times', () => {
		const r = parse_chart(DEC_L, '1h');
		assert.equal(r.bars[0].t, Date.UTC(2026, 10, 20, 8) / 1000);
	});

	it('no data is an error with status 404', () => {
		assert.throws(() => parse_chart({ chart: { result: null, error: { description: 'No data found, symbol may be delisted' } } }, '1D'), (e) => e.status === 404 && /delisted/.test(e.message));
	});

	it('spark quotes, pence to pounds', () => {
		const q = parse_spark({
			spark: {
				result: [
					{ symbol: 'SEIT.L', response: [{ meta: { currency: 'GBp', regularMarketPrice: 30.75, chartPreviousClose: 30.25, fulldayChange: 0.5, regularMarketChangePercent: 1.653, regularMarketVolume: 1388482, regularMarketTime: 1795451714, regularMarketDayHigh: 31.7, regularMarketDayLow: 30 }, indicators: { quote: [{ open: [null, 30.3, 30.5] }] } }] },
					{ symbol: 'DEC', response: [{ meta: { currency: 'USD', regularMarketPrice: 12.3, chartPreviousClose: 12.4 } }] },
					{ symbol: 'GONE', response: [{ meta: {} }] }
				]
			}
		});
		assert.deepEqual(q['SEIT.L'], { price: 0.3075, prev_close: 0.3025, change: 0.005, change_pct: 1.653, volume: 1388482, at: 1795451714, open: 0.303, high: 0.317, low: 0.3 });
		assert.equal(q.DEC.change, -0.1);
		assert.ok(Math.abs(q.DEC.change_pct - -0.806) < 0.001);
		assert.equal(q.GONE, undefined);
	});
});

describe('the Moscow Exchange and FRED', () => {
	it('ISS candles', () => {
		const bars = parse_candles({ candles: { columns: ['open', 'close', 'high', 'low', 'value', 'volume', 'begin', 'end'], data: [[290, 288.41, 291, 287, 1e9, 3e6, '2026-11-24 00:00:00', '2026-11-24 23:59:59']] } }, '1D');
		assert.deepEqual(bars, [{ t: Date.UTC(2026, 10, 24) / 1000, o: 290, h: 291, l: 287, c: 288.41, v: 3e6 }]);
		const hourly = parse_candles({ candles: { columns: ['open', 'close', 'high', 'low', 'volume', 'begin'], data: [[1, 2, 3, 0.5, 10, '2026-11-24 10:00:00']] } }, '1h');
		assert.equal(hourly[0].t, Date.UTC(2026, 10, 24, 7) / 1000, '10:00 Moscow = 07:00 UTC');
	});

	it('FRED CSV, missing days (.) skipped', () => {
		assert.deepEqual(parse_csv('observation_date,DHHNGSP\n2026-11-20,3.10\n2026-11-21,.\n2026-11-24,3.25\n'), [
			{ t: Date.UTC(2026, 10, 20) / 1000, o: 3.1, h: 3.1, l: 3.1, c: 3.1, v: 0 },
			{ t: Date.UTC(2026, 10, 24) / 1000, o: 3.25, h: 3.25, l: 3.25, c: 3.25, v: 0 }
		]);
	});
});

describe('matching TradingView names', () => {
	it('parses EXCHANGE:TICKER', () => {
		assert.deepEqual(parse_tv_symbol('lse:dec'), { exchange: 'LSE', ticker: 'DEC' });
		assert.deepEqual(parse_tv_symbol('NYMEX:CL1!'), { exchange: 'NYMEX', ticker: 'CL1!' });
	});

	it('Yahoo names to try', () => {
		assert.deepEqual(yahoo_candidates('NYSE', 'PBR.A'), ['PBR-A', 'PBR.A']);
		assert.deepEqual(yahoo_candidates('NYSE', 'ABR/PD'), ['ABR-PD', 'ABR/PD']);
		assert.deepEqual(yahoo_candidates('NASDAQ', 'AAPL'), ['AAPL']);
		assert.deepEqual(yahoo_candidates('LSE', 'AT.'), ['AT.L']);
		assert.deepEqual(yahoo_candidates('LSE', 'RE.B'), ['RE-B.L', 'RE.B.L']);
		assert.deepEqual(yahoo_candidates('HKEX', '700'), ['0700.HK']);
		assert.deepEqual(yahoo_candidates('ASX', 'GQG'), ['GQG.AX']);
		assert.deepEqual(yahoo_candidates('TSXV', 'LUCA'), ['LUCA.V']);
		assert.deepEqual(yahoo_candidates('RUS', 'SBER'), []);
		assert.deepEqual(yahoo_candidates('FINRA', 'IEP5906695'), []);
	});

	it('IBKR contract hints', () => {
		assert.deepEqual(ibkr_hint('LSE', 'DEC'), { symbol: 'DEC', sec_type: 'STK', exchange: 'SMART', primary_exchange: 'LSE', currency: 'GBP' });
		assert.equal(ibkr_hint('NYSE', 'ABR/PD').symbol, 'ABR PRD');
		assert.equal(ibkr_hint('HKEX', '0700').symbol, '700');
		assert.equal(ibkr_hint('BIST', 'TUPRS'), null);
	});

	it('resolving: the first candidate Yahoo knows, else its search on the same exchange', async () => {
		const db = await memory_db();
		const asked = [];
		const deps = {
			yahoo_meta: async (s) => (asked.push(s), s === 'IX.L' ? { quote_currency: 'GBp', name: 'i(x) Net Zero' } : null),
			yahoo_search: async () => [
				{ symbol: '42C.SI', exchange: 'SES', name: 'IX Biopharma' },
				{ symbol: 'IX.L', exchange: 'LSE', name: 'i(x) Net Zero' }
			]
		};
		ensure_symbol(db, 'LSE:IX.');
		assert.equal(await resolve_symbol(db, symbol_by_tv(db, 'LSE:IX.'), { ...deps, yahoo_meta: async (s) => (asked.push(s), null) }), 'unmatched');
		assert.match(symbol_by_tv(db, 'LSE:IX.').status_note, /IX\.L/);
		assert.equal(await resolve_symbol(db, symbol_by_tv(db, 'LSE:IX.'), deps), 'ok');
		const row = symbol_by_tv(db, 'LSE:IX.');
		assert.deepEqual([row.yahoo_symbol, row.currency, row.price_div, row.name], ['IX.L', 'GBP', 100, 'i(x) Net Zero']);
	});
});
