// @ts-nocheck
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { memory_db } from '../src/lib/server/schema.js';
import { build_holdings, symbol_for_position, exec_day, record_fills, fill_price, position_of, prefetch_history } from '../src/lib/server/holdings.js';
import { ensure_symbol, symbol_by_tv } from '../src/lib/server/symbols.js';
import { watchlist_rows } from '../src/lib/server/watchlists.js';
import { drawings_of } from '../src/lib/server/drawings.js';

const positions = [
	{ con_id: 1001, symbol: 'DEC', sec_type: 'STK', exchange: 'NYSE', currency: 'USD', position: 500, avg_cost: 12.5 },
	{ con_id: 1002, symbol: 'DEC', sec_type: 'STK', exchange: 'LSE', currency: 'GBP', position: 100, avg_cost: 11.69 },
	{ con_id: 734698176, symbol: 'IEP 9 3/4 01/15/29', sec_type: 'BOND', exchange: '', currency: 'USD', position: 2000, avg_cost: 98.25 },
	{ con_id: 1003, symbol: 'ABR PRD', sec_type: 'STK', exchange: 'NYSE', currency: 'USD', position: 0, avg_cost: 20 }
];

describe('Holdings from IBKR', () => {
	it('a list of the positions, each with its average-cost line - IBKR gives London average costs in pounds (not divided, unlike prices)', async () => {
		const db = await memory_db();
		// the bond is already known (bonds.json), and LSE:DEC's contract says pence (magnifier 100)
		ensure_symbol(db, 'FINRA:IEP5906695', { isin: 'US451102CF29', con_id: 734698176 });
		const lse = ensure_symbol(db, 'LSE:DEC');
		db.prepare('UPDATE symbols SET ibkr_con_id = 1002, ibkr_contract = ? WHERE id = ?').run(JSON.stringify({ magnifier: 100 }), lse);
		const r = build_holdings(db, positions);
		assert.equal(r.count, 3, 'a closed position (0) is left out');
		const rows = watchlist_rows(db, r.id).map((x) => x.tv_symbol);
		assert.deepEqual(rows, ['NYSE:DEC', 'LSE:DEC', 'FINRA:IEP5906695']);
		const line = (tv) => drawings_of(db, symbol_by_tv(db, tv).id)[0];
		assert.equal(line('NYSE:DEC').points[0].price, 12.5);
		assert.equal(line('LSE:DEC').points[0].price, 11.69);
		assert.equal(line('FINRA:IEP5906695').points[0].price, 98.25);
		assert.match(line('NYSE:DEC').style.text, /^Bought 500 Average Cost$/);
		const { get_setting } = await import('../src/lib/server/settings.js');
		assert.deepEqual(get_setting(db, 'starred_watchlists'), [r.id], 'Holdings is starred - the first circle');
	});

	it('made again: the same list, sold positions and their lines gone', async () => {
		const db = await memory_db();
		const first = build_holdings(db, positions);
		const again = build_holdings(db, positions.slice(0, 1));
		assert.equal(again.id, first.id);
		assert.equal(watchlist_rows(db, again.id).length, 1);
		assert.equal(db.prepare("SELECT COUNT(*) n FROM drawings WHERE id LIKE 'hold_%'").get().n, 1);
	});

	it('a stock nobody has yet becomes a symbol; a preferred share is written as TradingView does', async () => {
		const db = await memory_db();
		const id = symbol_for_position(db, { con_id: 5, symbol: 'ABR PRD', sec_type: 'STK', exchange: 'NYSE', currency: 'USD' });
		assert.equal(symbol_by_tv(db, 'NYSE:ABR/PD').id, id);
		const bond = symbol_for_position(db, { con_id: 9, symbol: 'XRX 8 7/8 11/30/29', sec_type: 'BOND', exchange: '', currency: 'USD' });
		const b = symbol_by_tv(db, 'IBKR:9');
		assert.deepEqual([b.id, b.source, b.sec_type, b.status], [bond, 'ibkr', 'bond', 'ok']);
	});

	it('buy days: IBKR fills that added to a holding become hands on its line; sales and other fills do not', async () => {
		const db = await memory_db();
		assert.equal(exec_day('20261124  10:15:30 US/Eastern'), Date.UTC(2026, 10, 24) / 1000);
		assert.equal(exec_day('20261124-15:15:30'), Date.UTC(2026, 10, 24) / 1000);
		assert.equal(exec_day(''), null);
		const fills = [
			{ exec_id: 'e1', con_id: 1001, side: 'BOT', time: '20261124  10:15:30 US/Eastern', shares: 100, price: 12.3 },
			{ exec_id: 'e2', con_id: 1001, side: 'BOT', time: '20261124  11:00:00 US/Eastern', shares: 50, price: 12.31 },
			{ exec_id: 'e3', con_id: 1002, side: 'SLD', time: '20261124  09:00:00', shares: 10, price: 1180 },
			{ exec_id: 'e4', con_id: 1003, side: 'BOT', time: '20261124  09:00:00', shares: 5, price: 20 }
		];
		const lse = ensure_symbol(db, 'LSE:DEC');
		db.prepare('UPDATE symbols SET price_div = 100 WHERE id = ?').run(lse);
		assert.equal(record_fills(db, positions, fills), 1, 'one buy day for DEC; a sale and a closed position are not buy days');
		assert.equal(record_fills(db, positions, fills), 0, 'seen again: nothing new');
		assert.deepEqual(db.prepare('SELECT exec_id, side, shares, price FROM fills ORDER BY exec_id').all(), [
			{ exec_id: 'e1', side: 'BOT', shares: 100, price: 12.3 },
			{ exec_id: 'e2', side: 'BOT', shares: 50, price: 12.31 },
			{ exec_id: 'e3', side: 'SLD', shares: 10, price: 11.8 }
		], 'the London fill in pence becomes pounds; a symbol not known is left out');
		const dec = symbol_by_tv(db, 'NYSE:DEC').id;
		db.prepare("INSERT INTO buy_days (symbol_id, day, source) VALUES (?, ?, 'tradingview')").run(dec, 1785196800);
		build_holdings(db, positions);
		assert.deepEqual(drawings_of(db, dec)[0].style.marks, [1785196800, Date.UTC(2026, 10, 24) / 1000]);
		assert.deepEqual(drawings_of(db, symbol_by_tv(db, 'LSE:DEC').id).find((d) => d.id.startsWith('hold_')).style.marks, []);
		const lse_line = drawings_of(db, lse).find((d) => d.id.startsWith('sold_'));
		assert.deepEqual([lse_line.points[0].price, lse_line.style.text, lse_line.style.mark_down], [11.8, 'Sold 10', true], "IBKR's sale: a Sold line");
		const p = position_of(db, dec);
		assert.deepEqual([p.position, p.avg_cost, p.buys.length, p.fills.length], [500, 12.5, 2, 2]);
		assert.equal(position_of(db, ensure_symbol(db, 'NYSE:XYZ')), null, 'not held: nothing');
	});

	it("a fill's price: pence or pounds, whichever is near the average cost", () => {
		assert.equal(fill_price(1180, 11.69, true), 11.8);
		assert.equal(fill_price(11.8, 11.69, true), 11.8);
		assert.equal(fill_price(12.3, 12.5, false), 12.3);
	});
});

describe('a bond just bought: its history fetched straight away', () => {
	it("the Holdings' IBKR-priced symbols with no daily bars - not the ones saved already, not Yahoo's", async () => {
		const db = await memory_db();
		ensure_symbol(db, 'FINRA:IEP5906695', { isin: 'US451102CF29', con_id: 734698176 });
		const merc = ensure_symbol(db, 'FINRA:MERC5219084', { isin: 'US588056BB60', con_id: 499946139 });
		db.prepare("INSERT INTO bars (symbol_id, tf, t, o, h, l, c, v) VALUES (?, '1D', 1, 1, 1, 1, 1, 0)").run(merc);
		const r = build_holdings(db, [...positions, { con_id: 499946139, symbol: 'MERC 5 1/8 02/01/29', sec_type: 'BOND', exchange: '', currency: 'USD', position: 1000, avg_cost: 90 }]);
		const asked = [];
		const n = await prefetch_history(db, r.id, { refresh: async (db, s, base) => void asked.push([s.tv_symbol, base]) });
		assert.deepEqual(asked, [['FINRA:IEP5906695', '1D']]);
		assert.equal(n, 1);
		// one that fails (IBKR has no history for it) doesn't stop the rest
		const n2 = await prefetch_history(db, r.id, { refresh: async () => { throw new Error('HMDS query returned no data'); } });
		assert.equal(n2, 0);
	});
});
