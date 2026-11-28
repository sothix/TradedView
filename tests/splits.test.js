// @ts-nocheck
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { memory_db } from '../src/lib/server/schema.js';
import { price_jumps, usual_split, adjust_bars, adjust_dividends, find_missing_splits, found_splits_of, splits_checked } from '../src/lib/server/splits.js';
import { merge_dividends, dividends_of } from '../src/lib/server/bars.js';
import { events_of } from '../src/lib/server/events.js';
import { ensure_symbol, symbol_by_id } from '../src/lib/server/symbols.js';

const day = (y, m, d) => Date.UTC(y, m - 1, d) / 1000;
const bar = (t, c) => ({ t, o: c, h: c, l: c, c, v: 1000 });
// DEC (New York) as Yahoo has it: 0.85 until 4 Dec 2023, 17.10 from the 5th (its 1-for-20, not in the data)
const dec_bars = [bar(day(2023, 12, 1), 0.86), bar(day(2023, 12, 4), 0.852), bar(day(2023, 12, 5), 17.1), bar(day(2023, 12, 6), 16.9)];

describe('splits the price source misses', () => {
	it('an overnight jump that holds; a one-day spike is not one', () => {
		assert.deepEqual(price_jumps(dec_bars).map((j) => [j.t, Math.round(j.ratio * 100) / 100]), [[day(2023, 12, 5), 20.07]]);
		assert.deepEqual(price_jumps([bar(1, 1), bar(2, 5), bar(3, 1.02)]), [], 'back the next day: a bad price, not a split');
		assert.deepEqual(price_jumps([bar(1, 1), bar(2, 1.5)]), []);
	});

	it('a jump near a usual ratio is that split', () => {
		assert.deepEqual(usual_split(20.07), { numerator: 1, denominator: 20 });
		assert.deepEqual(usual_split(0.098), { numerator: 10, denominator: 1 });
		assert.equal(usual_split(7.3), null);
	});

	it('prices before a split adjusted (volume the other way); dividends only when they had not been', () => {
		const s = [{ date: '2023-12-05', numerator: 1, denominator: 20, adjust_dividends: 0 }];
		const a = adjust_bars(dec_bars, s);
		assert.deepEqual(a.map((b) => Math.round(b.c * 100) / 100), [17.2, 17.04, 17.1, 16.9]);
		assert.equal(a[0].v, 50);
		const divs = [{ ex_date: '2023-11-30', amount: 0.044 }, { ex_date: '2024-02-29', amount: 0.875 }];
		assert.deepEqual(adjust_dividends(divs, s), divs, "DEC's were already adjusted");
		assert.deepEqual(adjust_dividends(divs, [{ ...s[0], adjust_dividends: 1 }]).map((d) => d.amount), [0.88, 0.875]);
	});

	it("found on the company's other listing (DEC.L), kept, looked for once", async () => {
		const db = await memory_db();
		const sid = ensure_symbol(db, 'NYSE:DEC', { name: 'Diversified Energy Company' });
		db.prepare("UPDATE symbols SET name = 'Diversified Energy Company', source = 'yahoo', yahoo_symbol = 'DEC' WHERE id = ?").run(sid);
		for (const b of dec_bars) db.prepare("INSERT INTO bars (symbol_id, tf, t, o, h, l, c, v) VALUES (?, '1D', ?, ?, ?, ?, ?, ?)").run(sid, b.t, b.o, b.h, b.l, b.c, b.v);
		db.prepare("INSERT INTO dividends (symbol_id, ex_date, amount, source) VALUES (?, '2023-11-30', 0.88, 'yahoo'), (?, '2024-02-29', 0.875, 'yahoo')").run(sid, sid);
		const asked = [];
		const deps = {
			search: async (q) => (asked.push(`search ${q}`), [
				{ symbol: 'DEC', name: 'Diversified Energy Company', type: 'EQUITY' },
				{ symbol: 'DEC.L', name: 'Diversified Energy Company PLC', type: 'EQUITY' },
				{ symbol: 'DECXX', name: 'Decathlon', type: 'EQUITY' }
			]),
			chart: async (symbol) => (asked.push(`chart ${symbol}`), { splits: symbol === 'DEC.L' ? [{ date: '2023-12-05', numerator: 1, denominator: 20 }] : [] })
		};
		const found = await find_missing_splits(db, symbol_by_id(db, sid), deps);
		assert.deepEqual(found, [{ date: '2023-12-05', numerator: 1, denominator: 20, source: 'DEC.L', adjust_dividends: 0 }]);
		assert.deepEqual(asked, ['search Diversified Energy Company', 'chart DEC.L']);
		assert.equal(splits_checked(db, sid), true);
		assert.deepEqual(await find_missing_splits(db, symbol_by_id(db, sid), deps), [], 'known now: not found again');

		// the card: what was paid a share then, and adjusted; the S marker
		const e = events_of(db, sid);
		assert.deepEqual(e.dividends.map((d) => [d.amount, d.paid]), [[0.88, 0.044], [0.875, null]]);
		assert.deepEqual(e.splits, [{ day: day(2023, 12, 5), numerator: 1, denominator: 20, source: 'DEC.L', found: true }]);
		assert.equal(found_splits_of(db, sid).length, 1);
	});

	it('no other listing has it: a jump near a usual ratio still counts ("price jump"); nothing near one, nothing', async () => {
		const db = await memory_db();
		const sid = ensure_symbol(db, 'NYSE:ABC');
		db.prepare("UPDATE symbols SET source = 'yahoo', yahoo_symbol = 'ABC' WHERE id = ?").run(sid);
		const put = (t, c) => db.prepare("INSERT INTO bars (symbol_id, tf, t, o, h, l, c, v) VALUES (?, '1D', ?, ?, ?, ?, ?, ?)").run(sid, t, c, c, c, c, 100);
		[[day(2024, 1, 2), 1], [day(2024, 1, 3), 10.2], [day(2024, 1, 4), 10.1], [day(2024, 6, 3), 10], [day(2024, 6, 4), 73], [day(2024, 6, 5), 74]].forEach(([t, c]) => put(t, c));
		const found = await find_missing_splits(db, symbol_by_id(db, sid), { search: async () => [], chart: async () => ({ splits: [] }) });
		assert.deepEqual(found.map((s) => [s.date, s.numerator, s.denominator, s.source]), [['2024-01-03', 1, 10, 'price jump']], 'x7.3 is no usual ratio: left alone');
	});
});

describe('duplicate dividends', () => {
	it('the same amount within 7 days counts once; a different amount, or a week apart, counts', () => {
		const d = (ex_date, amount) => ({ ex_date, amount });
		assert.deepEqual(merge_dividends([d('2024-08-29', 0.29), d('2024-08-30', 0.29), d('2024-11-29', 0.29), d('2025-02-27', 0.29), d('2025-02-28', 0.29)]), [d('2024-08-29', 0.29), d('2024-11-29', 0.29), d('2025-02-27', 0.29)]);
		assert.deepEqual(merge_dividends([d('2024-01-02', 0.29), d('2024-01-03', 0.5), d('2024-01-20', 0.5)]).length, 3);
	});

	it('dividends_of gives them merged', async () => {
		const db = await memory_db();
		const sid = ensure_symbol(db, 'NYSE:DEC');
		db.prepare("INSERT INTO dividends (symbol_id, ex_date, amount, source) VALUES (?, '2025-02-27', 0.29, 'yahoo'), (?, '2025-02-28', 0.29, 'yahoo')").run(sid, sid);
		assert.deepEqual(dividends_of(db, sid), [{ ex_date: '2025-02-27', amount: 0.29 }]);
	});
});
