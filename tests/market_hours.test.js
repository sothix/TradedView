// @ts-nocheck
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { market_open, local_time } from '../src/lib/server/market_hours.js';
import { memory_db } from '../src/lib/server/schema.js';
import { poll_quotes, price_due, CLOSED_EVERY_MS } from '../src/lib/server/quotes.js';

const utc = (y, m, d, h, min = 0) => Date.UTC(y, m - 1, d, h, min);

describe('market hours', () => {
	it("New York: open in the day (summer time and not), 15 min before and 30 after; shut at night and weekends", () => {
		assert.equal(market_open('NYSE', utc(2026, 11, 24, 15)), true, 'Tue 10:00 New York (winter, UTC-5)');
		assert.equal(market_open('NYSE', utc(2026, 11, 24, 14, 20)), true, '09:20: 10 min before the open');
		assert.equal(market_open('NYSE', utc(2026, 11, 24, 14, 0)), false, '09:00');
		assert.equal(market_open('NASDAQ', utc(2026, 11, 24, 21, 25)), true, '16:25: the close settling');
		assert.equal(market_open('NASDAQ', utc(2026, 11, 24, 22, 0)), false, '17:00');
		assert.equal(market_open('NYSE', utc(2026, 7, 14, 13, 45)), true, 'Tue 09:45 in summer time (UTC-4)');
		assert.equal(market_open('NYSE', utc(2026, 11, 28, 15)), false, 'Saturday');
	});

	it('London, Sydney, Saudi (Sunday to Thursday)', () => {
		assert.equal(market_open('LSE', utc(2026, 11, 24, 12)), true);
		assert.equal(market_open('LSE', utc(2026, 11, 24, 18)), false);
		assert.equal(market_open('ASX', utc(2026, 11, 24, 0)), true, '11:00 Sydney (UTC+11)');
		assert.equal(market_open('ASX', utc(2026, 11, 24, 8)), false, '19:00 Sydney');
		assert.equal(market_open('TADAWUL', utc(2026, 11, 22, 8)), true, 'Sunday 11:00 Riyadh');
		assert.equal(market_open('TADAWUL', utc(2026, 11, 27, 8)), false, 'Friday');
	});

	it('currencies and indices shut only over the weekend; crypto never; an exchange not known is asked as before', () => {
		assert.equal(market_open('FX', utc(2026, 11, 25, 3)), true, 'Wednesday night');
		assert.equal(market_open('FX', utc(2026, 11, 28, 12)), false, 'Saturday');
		assert.equal(market_open('TVC', utc(2026, 11, 29, 23)), true, 'Sunday 18:00 New York');
		assert.equal(market_open('TVC', utc(2026, 11, 29, 21)), false, 'Sunday 16:00 New York');
		assert.equal(market_open('BINANCE', utc(2026, 11, 28, 12)), true);
		assert.equal(market_open('MARS', utc(2026, 11, 28, 12)), true);
	});

	it('local time in a time zone', () => {
		assert.deepEqual(local_time('Australia/Brisbane', utc(2026, 11, 24, 11, 30)), { day: 2, minute: 21 * 60 + 30 });
	});
});

describe('asking for prices', () => {
	it('an open market every round; a closed one once, then again after 30 minutes', async () => {
		const db = await memory_db();
		const syms = [
			{ id: 9001, exchange: 'NYSE', source: 'yahoo', yahoo_symbol: 'DEC' },
			{ id: 9002, exchange: 'LSE', source: 'yahoo', yahoo_symbol: 'SEIT.L' }
		];
		const asked = [];
		const yahoo = { quotes: async (list) => (asked.push(list.join(',')), {}) };
		// 18:00 UTC: 13:00 in New York (open), 18:00 in London (shut since 16:35, settled by 17:05)
		const t = utc(2026, 11, 24, 18);
		const nyse_open = t;
		await poll_quotes(db, syms, { yahoo, now: nyse_open });
		await poll_quotes(db, syms, { yahoo, now: nyse_open + 30_000 });
		await poll_quotes(db, syms, { yahoo, now: nyse_open + CLOSED_EVERY_MS });
		assert.deepEqual(asked, ['DEC,SEIT.L', 'DEC', 'DEC,SEIT.L']);
		assert.equal(price_due(syms[0], t + 60 * 60_000 * 10), true, 'not asked for 10 hours: due');
	});
});
