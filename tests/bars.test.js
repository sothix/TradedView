// @ts-nocheck
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { memory_db } from '../src/lib/server/schema.js';
import { aggregate, get_bars, apply_price, dividends_of } from '../src/lib/server/bars.js';
import { ensure_symbol, update_symbol, symbol_by_id } from '../src/lib/server/symbols.js';
import { record_quotes } from '../src/lib/server/quotes.js';

const D = (y, m, d) => Date.UTC(y, m - 1, d) / 1000;
const bar = (t, o, h, l, c, v = 100) => ({ t, o, h, l, c, v });

describe('building longer bars', () => {
	it('weeks start on Monday', () => {
		// Mon 23 Nov .. Fri 27 Nov 2026, then Mon 30 Nov
		const days = [bar(D(2026, 11, 23), 10, 11, 9, 10.5), bar(D(2026, 11, 24), 10.5, 12, 10, 11), bar(D(2026, 11, 27), 11, 11.5, 8, 9), bar(D(2026, 11, 30), 9, 10, 8.5, 9.5)];
		assert.deepEqual(aggregate(days, '1W'), [bar(D(2026, 11, 23), 10, 12, 8, 9, 300), bar(D(2026, 11, 30), 9, 10, 8.5, 9.5, 100)]);
	});

	it('a Sunday belongs to the week before', () => {
		assert.equal(aggregate([bar(D(2026, 11, 29), 1, 1, 1, 1)], '1W')[0].t, D(2026, 11, 23));
	});

	it('months', () => {
		const days = [bar(D(2026, 10, 30), 1, 2, 0.5, 1.5), bar(D(2026, 11, 2), 1.5, 3, 1, 2), bar(D(2026, 11, 27), 2, 2.5, 1.2, 2.2)];
		assert.deepEqual(aggregate(days, '1M'), [bar(D(2026, 10, 1), 1, 2, 0.5, 1.5), bar(D(2026, 11, 1), 1.5, 3, 1, 2.2, 200)]);
	});

	it('4h: four hours at a time from the first bar of the day (9:30 New York = 14:30 UTC)', () => {
		const start = D(2026, 11, 24) + 14.5 * 3600;
		const hours = [0, 1, 2, 3, 4, 5, 6].map((k) => bar(start + k * 3600, k, k + 1, k - 1, k + 0.5));
		const out = aggregate(hours, '4h');
		assert.deepEqual(out.map((b) => b.t), [start, start + 4 * 3600]);
		assert.deepEqual(out[0], bar(start, 0, 4, -1, 3.5, 400));
	});
});

describe('the bar cache', () => {
	async function setup() {
		const db = await memory_db();
		const id = ensure_symbol(db, 'NYSE:DEC');
		update_symbol(db, id, { yahoo_symbol: 'DEC', quote_currency: 'USD', status: 'ok' });
		return { db, sym: symbol_by_id(db, id) };
	}

	it('fetches everything the first time, then only the end; dividends are kept', async () => {
		const { db, sym } = await setup();
		const asked = [];
		const src = {
			yahoo: {
				chart: async (s, tf, from, to) => {
					asked.push({ s, tf, from });
					return { bars: [bar(D(2026, 11, 23), 12, 12.5, 11.8, 12.4), bar(D(2026, 11, 24), 12.4, 12.6, 12.2, 12.3)], dividends: [{ ex_date: '2026-08-27', amount: 0.29 }], splits: [] };
				}
			}
		};
		const now = Date.UTC(2026, 10, 24, 18) ;
		const r = await get_bars(db, sym, '1D', { now, src });
		assert.equal(r.bars.length, 2);
		assert.deepEqual(asked, [{ s: 'DEC', tf: '1D', from: 0 }]);
		assert.deepEqual(dividends_of(db, sym.id), [{ ex_date: '2026-08-27', amount: 0.29 }]);
		// within 10 minutes: from the cache
		await get_bars(db, sym, '1D', { now: now + 60e3, src });
		assert.equal(asked.length, 1);
		// later: only from a little before the last bar
		await get_bars(db, sym, '1W', { now: now + 3600e3, src });
		assert.equal(asked.length, 2);
		assert.equal(asked[1].from, D(2026, 11, 24) - 10 * 86400);
	});

	it('a new split: the history is fetched again (the source has adjusted it), every timeframe afresh', async () => {
		const { db, sym } = await setup();
		const asked = [];
		let split = false;
		const src = {
			yahoo: {
				chart: async (s, tf, from) => {
					asked.push({ tf, from });
					// after a 1-for-10: Yahoo's old prices are ten times what they were
					const k = split ? 10 : 1;
					const all = [bar(D(2026, 11, 2), 3 * k, 3 * k, 3 * k, 3 * k), ...(split ? [bar(D(2026, 11, 23), 30, 30, 30, 30)] : [])];
					return { bars: all.filter((x) => x.t >= from), dividends: [], splits: split ? [{ date: '2026-11-20', numerator: 1, denominator: 10 }] : [] };
				}
			}
		};
		const now = Date.UTC(2026, 10, 3, 18);
		await get_bars(db, sym, '1D', { now, src });
		db.prepare("INSERT INTO bars (symbol_id, tf, t, o, h, l, c, v) VALUES (?, '1h', 1, 3, 3, 3, 3, 0)").run(sym.id);
		// the app had found this one itself (its jump): once the source has it, not adjusted twice
		db.prepare("INSERT INTO found_splits (symbol_id, date, numerator, denominator, source) VALUES (?, '2026-11-19', 1, 10, 'price jump')").run(sym.id);
		split = true;
		const r = await get_bars(db, sym, '1D', { now: Date.UTC(2026, 10, 24, 18), src });
		assert.deepEqual(asked.map((x) => x.from), [0, D(2026, 11, 2) - 10 * 86400, 0], 'the end, then everything again');
		assert.deepEqual(r.bars.map((b) => b.c), [30, 30], 'the old bar at its adjusted price');
		assert.equal(db.prepare("SELECT COUNT(*) n FROM bars WHERE symbol_id = ? AND tf = '1h'").get(sym.id).n, 0, 'the 1h cache starts afresh');
		await get_bars(db, sym, '1D', { now: Date.UTC(2026, 10, 24, 19), src });
		assert.equal(asked.length, 4);
		assert.notEqual(asked[3].from, 0, 'the split is known now: only the end');
	});

	it('a slow source (IBKR can take a minute): what is cached shows at once, and the page is told when the new bars are in', async () => {
		const { live } = await import('../src/lib/server/live.js');
		const { db, sym } = await setup();
		let answer;
		const slow = { yahoo: { chart: () => new Promise((ok) => (answer = ok)) } };
		const fast = { yahoo: { chart: async () => ({ bars: [bar(D(2026, 11, 23), 1, 1, 1, 1)], dividends: [], splits: [] }) } };
		await get_bars(db, sym, '1D', { now: 0, src: fast });
		const heard = [];
		const on = (m) => heard.push(m);
		live.on('message', on);
		const r = await get_bars(db, sym, '1D', { now: Date.now(), src: slow, wait_ms: 20 });
		assert.deepEqual([r.bars.length, r.updating], [1, true], 'the kept bar, at once');
		answer({ bars: [bar(D(2026, 11, 24), 2, 2, 2, 2)], dividends: [], splits: [] });
		await new Promise((ok) => setTimeout(ok, 10));
		live.off('message', on);
		assert.deepEqual(heard.filter((m) => m.what === 'bars').map((m) => [m.symbol_id, m.tf]), [[sym.id, '1D']]);
		assert.equal((await get_bars(db, sym, '1D', { now: Date.now(), src: fast })).bars.length, 2);
	});

	it('the source down: what is cached still shows, with a note; nothing cached is an error', async () => {
		const { db, sym } = await setup();
		const down = { yahoo: { chart: async () => { throw Object.assign(new Error('503 from Yahoo'), { status: 503 }); } } };
		await assert.rejects(get_bars(db, sym, '1D', { src: down }), /503/);
		const ok = { yahoo: { chart: async () => ({ bars: [bar(D(2026, 11, 24), 1, 1, 1, 1)], dividends: [], splits: [] }) } };
		await get_bars(db, sym, '1D', { now: 0, src: ok });
		const r = await get_bars(db, sym, '1D', { now: Date.now(), src: down });
		assert.equal(r.bars.length, 1);
		assert.match(r.stale, /503/);
	});

	it('a timeframe the source does not have is refused', async () => {
		const { db, sym } = await setup();
		db.prepare("UPDATE symbols SET source = 'fred' WHERE id = ?").run(sym.id);
		await assert.rejects(get_bars(db, symbol_by_id(db, sym.id), '5m', {}), (e) => e.status === 400);
	});

	it('a new price moves the open bar, and only that one', async () => {
		const { db, sym } = await setup();
		const today = D(2026, 11, 24);
		db.prepare("INSERT INTO bars VALUES (?, '1D', ?, 12, 12.5, 12, 12.3, 0), (?, '1D', ?, 11, 12, 10, 11.5, 0)").run(sym.id, today, sym.id, today - 86400);
		apply_price(db, sym.id, 12.8, Date.UTC(2026, 10, 24, 15));
		assert.deepEqual(db.prepare("SELECT h, c FROM bars WHERE symbol_id = ? AND t = ?").get(sym.id, today), { h: 12.8, c: 12.8 });
		apply_price(db, sym.id, 9, Date.UTC(2026, 10, 26, 15));
		assert.equal(db.prepare('SELECT c FROM bars WHERE symbol_id = ? AND t = ?').get(sym.id, today).c, 12.8, 'a price two days later is not today');
	});

	it('a quote for a newer day than the cache has (Yahoo London lags) makes that day from the quote', async () => {
		const { db, sym } = await setup();
		db.prepare("INSERT INTO bars VALUES (?, '1D', ?, 0.31, 0.315, 0.3, 0.3025, 0)").run(sym.id, D(2026, 11, 20));
		apply_price(db, sym.id, 0.3075, Date.UTC(2026, 10, 23, 16, 35), { open: 0.303, high: 0.317, low: 0.3, volume: 1388482 });
		assert.deepEqual(db.prepare("SELECT t, o, h, l, c, v FROM bars WHERE symbol_id = ? AND tf = '1D' ORDER BY t DESC LIMIT 1").get(sym.id), { t: D(2026, 11, 23), o: 0.303, h: 0.317, l: 0.3, c: 0.3075, v: 1388482 });
		apply_price(db, sym.id, 0.31, Date.UTC(2026, 10, 23, 16, 40));
		assert.equal(db.prepare("SELECT c FROM bars WHERE symbol_id = ? AND t = ?").get(sym.id, D(2026, 11, 23)).c, 0.31, 'then it moves like any open bar');
		apply_price(db, sym.id, 0.5, Date.UTC(2026, 11, 20, 12));
		assert.equal(db.prepare("SELECT COUNT(*) n FROM bars WHERE symbol_id = ?").get(sym.id).n, 2, 'not a month later (a gap is the source to fill)');
	});

	it('quotes are stored with their change, and move the bar', async () => {
		const { db, sym } = await setup();
		const out = record_quotes(db, [{ symbol_id: sym.id, price: 12.3, prev_close: 12.4, source: 'yahoo' }], Date.UTC(2026, 10, 24, 15));
		assert.equal(out.length, 1);
		const q = db.prepare('SELECT * FROM quotes WHERE symbol_id = ?').get(sym.id);
		assert.ok(Math.abs(q.change - -0.1) < 1e-9);
		assert.ok(Math.abs(q.change_pct - -0.806) < 0.001);
		record_quotes(db, [{ symbol_id: sym.id, price: 12.5, source: 'ibkr' }]);
		assert.equal(db.prepare('SELECT prev_close FROM quotes WHERE symbol_id = ?').get(sym.id).prev_close, 12.4, 'yesterday’s close is kept');
		assert.equal(record_quotes(db, [{ symbol_id: sym.id, price: 0, source: 'x' }]).length, 0, 'no price, no quote');
	});
});
