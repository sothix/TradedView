// @ts-nocheck
// The JSON routes, on the in-memory database. Bars are put in the cache first (fresh), so no route here goes
// to the network.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { db, route, call } from './helpers/routes.js';
import { ensure_symbol, update_symbol } from '../src/lib/server/symbols.js';
import { create_watchlist } from '../src/lib/server/watchlists.js';
import { get_setting } from '../src/lib/server/settings.js';

const D = (y, m, d) => Date.UTC(y, m - 1, d) / 1000;
const dec = ensure_symbol(db, 'NYSE:DEC');
update_symbol(db, dec, { yahoo_symbol: 'DEC', quote_currency: 'USD', status: 'ok' });
for (let k = 0; k < 10; k++) db.prepare("INSERT INTO bars VALUES (?, '1D', ?, 12, 12.5, 11.5, 12.3, 1000)").run(dec, D(2026, 11, 2) + k * 86400);
db.prepare("INSERT INTO bar_fetches VALUES (?, '1D', 'yahoo', ?, 0, 0)").run(dec, Date.now() + 3600e3);
db.prepare("INSERT INTO dividends VALUES (?, '2026-08-27', 0.29, 'yahoo')").run(dec);

describe('/api/bars', () => {
	it('bars, dividends and drawings for a symbol', async () => {
		const mod = await route('api/bars/+server.js');
		const r = await call(mod, 'GET', { url: '/api/bars?symbol=NYSE:DEC&tf=1D' });
		assert.equal(r.status, 200);
		assert.equal(r.body.bars.length, 10);
		assert.equal(r.body.symbol.tv_symbol, 'NYSE:DEC');
		assert.deepEqual(r.body.dividends, [{ ex_date: '2026-08-27', amount: 0.29 }]);
		assert.deepEqual(r.body.drawings, []);
		const w = await call(mod, 'GET', { url: '/api/bars?symbol=NYSE:DEC&tf=1W' });
		assert.equal(w.body.bars.length, 2);
		const older = await call(mod, 'GET', { url: `/api/bars?symbol=NYSE:DEC&tf=1D&before=${D(2026, 11, 5)}` });
		assert.equal(older.body.bars.length, 3);
		assert.equal(older.body.dividends, undefined, 'only with the first page');
	});

	it('an unknown symbol is 404, a bad timeframe 400', async () => {
		const mod = await route('api/bars/+server.js');
		assert.equal((await call(mod, 'GET', { url: '/api/bars?symbol=NYSE:NOPE' })).status, 404);
		assert.equal((await call(mod, 'GET', { url: '/api/bars?symbol=NYSE:DEC&tf=2h' })).status, 400);
	});
});

describe('/api/events', () => {
	it("a symbol's dividends and earnings for the D and E markers (Yahoo not reachable in a test: what is here)", async () => {
		const mod = await route('api/events/+server.js');
		const r = await call(mod, 'GET', { url: `/api/events?id=${dec}` });
		assert.equal(r.status, 200);
		assert.deepEqual(r.body.dividends, [{ ex_day: Date.UTC(2026, 7, 27) / 1000, amount: 0.29, paid: null, pay_day: null }]);
		assert.deepEqual(r.body.earnings, []);
		assert.equal((await call(mod, 'GET', { url: '/api/events?id=999999' })).status, 404);
	});
});

describe('/api/notes', () => {
	it("the user's note on a symbol: saved, shown with its events, removed when emptied", async () => {
		const mod = await route('api/notes/+server.js');
		const r = await call(mod, 'POST', { json: { symbol_id: dec, text: '1.58*4=6.32' } });
		assert.equal(r.status, 200);
		assert.equal(r.body.note.text, '1.58*4=6.32');
		const ev = await call(await route('api/events/+server.js'), 'GET', { url: `/api/events?id=${dec}` });
		assert.equal(ev.body.note.text, '1.58*4=6.32');
		assert.ok('news' in ev.body);
		assert.equal((await call(mod, 'POST', { json: { symbol_id: dec, text: '' } })).body.note, null);
		assert.equal((await call(mod, 'POST', { json: { symbol_id: 999999, text: 'x' } })).status, 404);
	});
});

describe('Claude in Settings, and /api/rns', () => {
	it('the key is checked and kept; Test without the network fails cleanly; the tick box; reading needs Claude on', async () => {
		const { act, route: r2 } = await import('./helpers/routes.js');
		const settings = await r2('settings/+page.server.js');
		const bad = await act(settings, 'claude', { key: 'nope', enabled: 'on' });
		assert.equal(bad.failed, 400);
		const ok = await act(settings, 'claude', { key: 'sk-ant-api03-' + 'y'.repeat(40), enabled: '' });
		assert.equal(ok.saved, 'claude');
		const loaded = settings.load({ url: new URL('http://localhost/settings') });
		assert.deepEqual([loaded.claude.has_key, loaded.claude.enabled, 'key' in loaded.claude], [true, false, false]);
		const test = await act(settings, 'test_claude', {});
		assert.ok(test.failed >= 400, 'no Claude in tests');

		const rns = await route('api/rns/+server.js');
		assert.equal((await call(rns, 'POST', { json: { code: 'SEIT', id: '1' } })).status, 400, 'Claude off');
		const w = await call(rns, 'POST', { json: { action: 'watch', code: 'THX', on: true } });
		assert.deepEqual(w.body.watch, { on: true, held: false });
		assert.equal((await call(rns, 'POST', { json: { action: 'watch', code: 'not a ticker!', on: true } })).status, 400);
	});
});

describe('/api/news', () => {
	it('the important ones (none here), all of the watched; seen; the panel may be News', async () => {
		const mod = await route('api/news/+server.js');
		const r = await call(mod, 'GET', { url: '/api/news' });
		assert.equal(r.status, 200);
		assert.ok(Array.isArray(r.body.items));
		assert.equal((await call(mod, 'GET', { url: '/api/news?all=1' })).status, 200);
		assert.equal((await call(mod, 'POST', { json: { action: 'seen' } })).status, 200);
		assert.equal((await call(mod, 'POST', { json: { action: 'nope' } })).status, 400);
		const settings = await route('api/settings/+server.js');
		assert.equal((await call(settings, 'POST', { json: { key: 'right_panel', value: 'news' } })).body.settings.right_panel, 'news');
	});
});

describe('/api/watchlists', () => {
	it('open, add, a section, reorder, remove - new and existing rows', async () => {
		const mod = await route('api/watchlists/+server.js');
		const id = create_watchlist(db, 'Test');
		let r = await call(mod, 'POST', { json: { action: 'add', watchlist_id: id, tv_symbol: 'NYSE:DEC' } });
		assert.equal(r.status, 200);
		r = await call(mod, 'POST', { json: { action: 'add', watchlist_id: id, tv_symbol: 'LSE:SEIT' } });
		r = await call(mod, 'POST', { json: { action: 'add_section', watchlist_id: id, title: 'UK' } });
		const ids = r.body.rows.map((x) => x.id);
		r = await call(mod, 'POST', { json: { action: 'reorder', watchlist_id: id, item_ids: [ids[2], ids[1], ids[0]] } });
		assert.deepEqual(r.body.rows.map((x) => x.tv_symbol || x.title), ['UK', 'LSE:SEIT', 'NYSE:DEC']);
		r = await call(mod, 'POST', { json: { action: 'remove', watchlist_id: id, item_id: ids[0] } });
		assert.equal(r.body.rows.length, 2);
		r = await call(mod, 'POST', { json: { action: 'open', watchlist_id: id } });
		assert.equal(get_setting(db, 'active_watchlist_id'), id);
		const g = await call(mod, 'GET', { url: '/api/watchlists' });
		assert.equal(g.body.id, id);
		assert.equal(g.body.rows.length, 2);
		assert.equal((await call(mod, 'POST', { json: { action: 'zap' } })).status, 400);
		assert.equal((await call(mod, 'POST', { json: { action: 'add', watchlist_id: 999, tv_symbol: 'X:Y' } })).status, 404);
	});
});

describe('/api/drawings', () => {
	it('save a new line, move it, delete it', async () => {
		const mod = await route('api/drawings/+server.js');
		let r = await call(mod, 'POST', { json: { action: 'save', symbol_id: dec, drawing: { kind: 'horizontal_line', points: [{ time: D(2026, 9, 16), price: 12.5 }], style: { text: 'Bought', color: '#FFB74D' } } } });
		assert.equal(r.status, 200);
		const d = r.body.drawing;
		r = await call(mod, 'POST', { json: { action: 'save', symbol_id: dec, drawing: { ...d, points: [{ time: d.points[0].time, price: 12.6 }] } } });
		assert.equal(r.body.drawing.id, d.id);
		const g = await call(mod, 'GET', { url: `/api/drawings?symbol_id=${dec}` });
		assert.deepEqual(g.body.drawings.map((x) => x.points[0].price), [12.6]);
		await call(mod, 'POST', { json: { action: 'delete', id: d.id } });
		assert.equal((await call(mod, 'GET', { url: `/api/drawings?symbol_id=${dec}` })).body.drawings.length, 0);
		assert.equal((await call(mod, 'POST', { json: { action: 'save', symbol_id: dec, drawing: { kind: 'circle' } } })).status, 400);
	});
});

describe('/api/settings and /api/symbols', () => {
	it('the chart is saved as checked; other settings refused', async () => {
		const mod = await route('api/settings/+server.js');
		const r = await call(mod, 'POST', { json: { key: 'chart', value: { tv_symbol: 'lse:dec', tf: '1W', indicators: [{ type: 'sma', inputs: { length: 50, color: '#FF9800' } }] } } });
		assert.equal(r.status, 200);
		assert.deepEqual([r.body.settings.chart.tv_symbol, r.body.settings.chart.tf, r.body.settings.chart.indicators[0].inputs.length], ['LSE:DEC', '1W', 50]);
		assert.equal((await call(mod, 'POST', { json: { key: 'telegram_enabled', value: true } })).status, 400, 'Telegram is switched on in Settings, not here');
		assert.equal((await call(mod, 'POST', { json: { key: 'time_zone', value: 'Mars/Base' } })).status, 400);
	});

	it('the line between the watchlist and the details: 20% to 80%', async () => {
		const mod = await route('api/settings/+server.js');
		const at = async (value) => (await call(mod, 'POST', { json: { key: 'watch_split', value } })).body.settings.watch_split;
		assert.equal(await at(0.45), 0.45);
		assert.equal(await at(0.05), 0.2, 'at least a fifth for the watchlist');
		assert.equal(await at(0.97), 0.8, 'and for the details');
		assert.equal(await at('x'), 0.6);
	});

	it('search finds what is here (no network asked for in a test)', async () => {
		const { search_symbols } = await import('../src/lib/server/search.js');
		const r = await search_symbols(db, 'dec', { remote: false });
		assert.equal(r[0].tv_symbol, 'NYSE:DEC');
	});
});
