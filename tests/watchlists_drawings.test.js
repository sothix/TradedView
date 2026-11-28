// @ts-nocheck
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { memory_db } from '../src/lib/server/schema.js';
import { star_watchlist, create_watchlist, add_to_watchlist, add_section, watchlist_rows, reorder, remove_item, delete_watchlist, set_flag, rename_watchlist, list_watchlists } from '../src/lib/server/watchlists.js';
import { save_drawing, drawings_of, delete_drawing, clean_drawing, line_price_at } from '../src/lib/server/drawings.js';
import { ensure_symbol } from '../src/lib/server/symbols.js';
import { clean_chart_setting } from '../src/lib/server/chart_setting.js';

describe('watchlists', () => {
	it('a new list: symbols, a section, the order, a flag', async () => {
		const db = await memory_db();
		const id = create_watchlist(db, ' Holdings ');
		const a = add_to_watchlist(db, id, 'NYSE:DEC');
		const b = add_to_watchlist(db, id, 'lse:dec');
		assert.equal(add_to_watchlist(db, id, 'NYSE:DEC').added, false, 'already there');
		const s = add_section(db, id, 'BONDS');
		const c = add_to_watchlist(db, id, 'FINRA:IEP5906695', { after_id: a.id });
		assert.deepEqual(watchlist_rows(db, id).map((r) => r.tv_symbol || `#${r.title}`), ['NYSE:DEC', 'FINRA:IEP5906695', 'LSE:DEC', '#BONDS']);
		reorder(db, id, [s, c.id]);
		assert.deepEqual(watchlist_rows(db, id).map((r) => r.tv_symbol || `#${r.title}`), ['#BONDS', 'FINRA:IEP5906695', 'NYSE:DEC', 'LSE:DEC']);
		set_flag(db, b.symbol_id, 'red');
		assert.equal(watchlist_rows(db, id).find((r) => r.tv_symbol === 'LSE:DEC').flag, 'red');
		set_flag(db, b.symbol_id, '');
		assert.equal(watchlist_rows(db, id).find((r) => r.tv_symbol === 'LSE:DEC').flag, null);
		remove_item(db, c.id);
		assert.equal(watchlist_rows(db, id).length, 3);
		rename_watchlist(db, id, 'Mine');
		assert.deepEqual(list_watchlists(db), [{ id, name: 'Mine', count: 2, star: null }]);
		const other = create_watchlist(db, 'Other');
		star_watchlist(db, other, true);
		star_watchlist(db, id, true, 0);
		assert.deepEqual(list_watchlists(db).map((l) => [l.name, l.star]), [['Mine', 0], ['Other', 1]], 'starred, in order');
		star_watchlist(db, id, false);
		assert.deepEqual(list_watchlists(db).map((l) => l.star), [null, 0]);
		star_watchlist(db, id, true);
		assert.throws(() => add_section(db, id, '  '), /needs a title/);
		delete_watchlist(db, id);
		assert.equal(db.prepare('SELECT COUNT(*) n FROM watchlist_items').get().n, 0);
		assert.deepEqual(list_watchlists(db).map((l) => [l.name, l.star]), [['Other', 0]], 'a deleted list loses its star');
		assert.throws(() => add_to_watchlist(db, id, 'NYSE:X'), /No such watchlist/);
	});
});

describe('drawings', () => {
	it('new, then moved and restyled (the same id), then deleted with its alert', async () => {
		const db = await memory_db();
		const sid = ensure_symbol(db, 'NYSE:DEC');
		const d = save_drawing(db, sid, { kind: 'horizontal_line', points: [{ time: 100, price: 12.5 }], style: { color: '#ffb74d', text: 'Bought' } });
		assert.equal(d.style.color, '#FFB74D');
		const moved = save_drawing(db, sid, { ...d, points: [{ time: 100, price: 12.75 }], style: { ...d.style, width: 3 } });
		assert.equal(moved.id, d.id);
		assert.deepEqual(drawings_of(db, sid).map((x) => [x.points[0].price, x.style.width]), [[12.75, 3]]);
		db.prepare("INSERT INTO alerts (id, symbol_id, kind, drawing_id, created_at, updated_at) VALUES ('a1', ?, 'drawing', ?, 0, 0)").run(sid, d.id);
		const other = ensure_symbol(db, 'LSE:DEC');
		assert.throws(() => save_drawing(db, other, d), /another chart/);
		delete_drawing(db, d.id);
		assert.equal(drawings_of(db, sid).length, 0);
		assert.equal(db.prepare('SELECT COUNT(*) n FROM alerts').get().n, 0);
	});

	it('a Holdings line keeps its buy days when restyled; other lines get none', () => {
		const h = clean_drawing({ kind: 'horizontal_line', points: [{ time: 1, price: 12.5 }], style: { color: '#ff0000', marks: [1785196800, 'x', 1781568000.4] } });
		assert.deepEqual(h.style.marks, [1785196800, 1781568000]);
		assert.equal(clean_drawing({ kind: 'trend_line', points: [{ time: 1, price: 1 }, { time: 2, price: 2 }], style: { marks: [1] } }).style.marks, undefined);
	});

	it('only good drawings are kept', () => {
		assert.throws(() => clean_drawing({ kind: 'fib' }), /Not a drawing/);
		assert.throws(() => clean_drawing({ kind: 'trend_line', points: [{ time: 1, price: 1 }] }), /needs its points/);
		const c = clean_drawing({ kind: 'trend_line', points: [{ time: 1.4, price: '2' }, { time: 5, price: 3 }, { time: 9, price: 9 }], style: { width: 9, text: 'x'.repeat(99), color: 'javascript:' } });
		assert.deepEqual(c.points, [{ time: 1, price: 2 }, { time: 5, price: 3 }]);
		assert.deepEqual([c.style.width, c.style.text.length, c.style.color], [2, 60, '#2962FF']);
	});

	it("a line's price at a time", () => {
		const t = { kind: 'trend_line', points: [{ time: 100, price: 10 }, { time: 200, price: 20 }], style: {} };
		assert.equal(line_price_at(t, 150), 15);
		assert.equal(line_price_at(t, 250), null, 'past its end');
		assert.equal(line_price_at({ ...t, style: { extend_right: true } }, 250), 25);
		assert.equal(line_price_at({ kind: 'horizontal_line', points: [{ time: 1, price: 7 }] }, 999), 7);
		assert.equal(line_price_at({ kind: 'vertical_line', points: [{ time: 1, price: 7 }] }, 1), null);
	});
});

describe('the chart setting', () => {
	it('keeps only what belongs', () => {
		const c = clean_chart_setting({ tv_symbol: 'lse:dec', tf: '3h', chart_type: 'renko', indicators: [{ type: 'sma', inputs: { length: 50 } }, { type: 'sma', id: 'x', inputs: {} }, { type: 'sma', id: 'x' }, { type: 'nope' }] });
		assert.equal(c.tv_symbol, 'LSE:DEC');
		assert.equal(c.tf, '1D');
		assert.equal(c.chart_type, 'candles');
		assert.deepEqual(c.indicators.map((i) => i.id), ['sma_0', 'x', 'x_']);
		assert.equal(c.indicators[0].inputs.length, 50);
	});
});

describe('one stock under two names', () => {
	it('merged: list places (not twice in a list), alerts and their history, drawings, the note move; the cache and the old row go', async () => {
		const { merge_symbols, symbol_by_tv } = await import('../src/lib/server/symbols.js');
		const { save_note, note_of } = await import('../src/lib/server/notes.js');
		const db = await memory_db();
		const old = ensure_symbol(db, 'NASDAQ:TRIN');
		const now = ensure_symbol(db, 'NYSE:TRIN');
		const a = create_watchlist(db, 'Unemployed Value Degen');
		const b = create_watchlist(db, 'Watchlist');
		add_to_watchlist(db, a, 'NASDAQ:TRIN');
		add_to_watchlist(db, b, 'NASDAQ:TRIN');
		add_to_watchlist(db, b, 'NYSE:TRIN');
		db.prepare("INSERT INTO alerts (id, symbol_id, kind, value, created_at, updated_at) VALUES ('al1', ?, 'price', 15, 1, 1)").run(old);
		db.prepare("INSERT INTO alert_events (alert_id, symbol_id, fired_at, price, message) VALUES ('al1', ?, 1, 15, 'TRIN Crossing 15')").run(old);
		save_drawing(db, old, { kind: 'horizontal_line', points: [{ time: 1, price: 16 }], style: { text: 'Bought' } });
		save_note(db, old, 'BDC, 13% yield');
		db.prepare("INSERT INTO bars (symbol_id, tf, t, o, h, l, c, v) VALUES (?, '1D', 1, 1, 1, 1, 1, 1)").run(old);
		merge_symbols(db, old, now);
		assert.equal(symbol_by_tv(db, 'NASDAQ:TRIN'), null);
		assert.deepEqual(db.prepare('SELECT watchlist_id, symbol_id FROM watchlist_items ORDER BY watchlist_id').all(), [{ watchlist_id: a, symbol_id: now }, { watchlist_id: b, symbol_id: now }], 'once in each list');
		assert.equal(db.prepare('SELECT symbol_id FROM alerts').get().symbol_id, now);
		assert.equal(db.prepare('SELECT symbol_id FROM alert_events').get().symbol_id, now);
		assert.equal(drawings_of(db, now).length, 1);
		assert.equal(note_of(db, now).text, 'BDC, 13% yield');
		assert.equal(db.prepare('SELECT COUNT(*) n FROM bars WHERE symbol_id = ?').get(old).n, 0);
		assert.throws(() => merge_symbols(db, now, now), /same symbol/);
	});
});
