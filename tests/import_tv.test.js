// @ts-nocheck
// The sample TradingView files (import/tradingview: 10 well-known stocks), into an in-memory database - with
// the symbol checks stood in for (no network in a test): London in pence, as Yahoo has them.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { memory_db } from '../src/lib/server/schema.js';
import {
	import_watchlists,
	import_bonds,
	import_drawings,
	import_alerts,
	import_starred,
	import_buy_days,
	delete_trade_lines,
	renamed
} from '../src/lib/server/import_tv.js';
import { ensure_symbol, resolve_symbol, symbol_by_tv } from '../src/lib/server/symbols.js';
import { get_setting } from '../src/lib/server/settings.js';

const read = (f) =>
	JSON.parse(fs.readFileSync(new URL(`../import/tradingview/${f}`, import.meta.url), 'utf8'));
const lists = read('watchlists.json');
const alerts = read('alerts.json');
const drawings = read('drawings.json');
const bonds = read('bonds.json');

/** Yahoo, roughly: London in pence (FAIR in euros), the rest in dollars */
const fake_yahoo = {
	yahoo_meta: async (s) => {
		const currency = s === 'FAIR.L' ? 'EUR' : s.endsWith('.L') ? 'GBp' : 'USD';
		return {
			quote_currency: currency,
			name: `name of ${s}`,
			exchange: 'x',
			instrument: 'EQUITY',
			time_zone: 'UTC'
		};
	},
	yahoo_search: async () => []
};

async function imported() {
	const db = await memory_db();
	import_watchlists(db, lists);
	import_bonds(db, bonds);
	for (const a of alerts.rows) ensure_symbol(db, renamed(a.symbol));
	for (const s of Object.keys(drawings.out)) ensure_symbol(db, renamed(s));
	for (const row of db.prepare("SELECT * FROM symbols WHERE status = 'new'").all())
		await resolve_symbol(db, row, fake_yahoo);
	const d = import_drawings(db, drawings);
	const a = import_alerts(db, alerts);
	return { db, d, a };
}

describe('importing the TradingView watchlists', () => {
	it('2 lists (the coloured lists become flags), in name order, with sections; 10 stocks', async () => {
		const db = await memory_db();
		const r = import_watchlists(db, lists);
		assert.deepEqual([r.lists, r.flags, r.symbols], [2, 3, 10]);
		const names = db
			.prepare('SELECT name FROM watchlists ORDER BY sort')
			.all()
			.map((x) => x.name);
		assert.deepEqual(names, ['Big Tech', 'Dividends']);
		const tech = db.prepare("SELECT id FROM watchlists WHERE name = 'Big Tech'").get().id;
		const rows = db
			.prepare(
				'SELECT kind, title, symbol_id FROM watchlist_items WHERE watchlist_id = ? ORDER BY sort'
			)
			.all(tech);
		assert.equal(rows.length, 9);
		assert.deepEqual(rows[0], { kind: 'section', title: 'Hardware', symbol_id: null });
		assert.equal(rows.filter((x) => x.kind === 'section').length, 2);
		const flag = (tv) =>
			db
				.prepare(
					'SELECT f.flag FROM symbol_flags f JOIN symbols s ON s.id = f.symbol_id WHERE s.tv_symbol = ?'
				)
				.get(tv)?.flag;
		assert.deepEqual(
			[flag('NASDAQ:NVDA'), flag('NYSE:KO'), flag('LSE:ULVR'), flag('NASDAQ:AAPL')],
			['red', 'green', 'green', undefined]
		);
	});

	it('Big Tech is the open one, and FB came in as META', async () => {
		const db = await memory_db();
		import_watchlists(db, lists);
		const tech = db.prepare("SELECT id FROM watchlists WHERE name = 'Big Tech'").get().id;
		assert.equal(get_setting(db, 'active_watchlist_id'), tech);
		const tvs = db
			.prepare(
				'SELECT s.tv_symbol FROM watchlist_items i JOIN symbols s ON s.id = i.symbol_id WHERE i.watchlist_id = ? ORDER BY i.sort'
			)
			.all(tech)
			.map((x) => x.tv_symbol);
		assert.deepEqual(tvs, [
			'NASDAQ:AAPL',
			'NASDAQ:NVDA',
			'NASDAQ:TSLA',
			'NASDAQ:MSFT',
			'NASDAQ:GOOGL',
			'NASDAQ:AMZN',
			'NASDAQ:META'
		]);
		assert.equal(symbol_by_tv(db, 'NASDAQ:FB'), null);
	});

	it('the starred lists come over in TradingView order, after any starred here', async () => {
		const db = await memory_db();
		import_watchlists(db, lists);
		const { set_setting } = await import('../src/lib/server/settings.js');
		const own = db
			.prepare("INSERT INTO watchlists (name, sort, created_at) VALUES ('Holdings', -1, 0)")
			.run().lastInsertRowid;
		set_setting(db, 'starred_watchlists', [Number(own)]);
		assert.equal(import_starred(db, read('starred.json')), 2);
		const names = get_setting(db, 'starred_watchlists').map(
			(sid) => db.prepare('SELECT name FROM watchlists WHERE id = ?').get(sid).name
		);
		assert.deepEqual(names, ['Holdings', 'Big Tech', 'Dividends']);
		import_starred(db, read('starred.json'));
		assert.equal(get_setting(db, 'starred_watchlists').length, 3, 'again: the same');
	});

	it('running it again gives the same', async () => {
		const db = await memory_db();
		const first = import_watchlists(db, lists);
		const again = import_watchlists(db, lists);
		assert.equal(again.symbols, 0);
		assert.equal(again.items, first.items);
		assert.equal(db.prepare('SELECT COUNT(*) n FROM watchlists').get().n, 2);
	});

	it('the symbols get their sources: Yahoo, the Moscow Exchange, FRED, IBKR for bonds', async () => {
		const db = await memory_db();
		for (const tv of ['RUS:SBER', 'FRED:DHHNGSP', 'ECONOMICS:USIRYY', 'TVC:US10Y', 'NYSE:PBR.A'])
			ensure_symbol(db, tv);
		assert.equal(symbol_by_tv(db, 'RUS:SBER').source, 'moex');
		assert.equal(symbol_by_tv(db, 'FRED:DHHNGSP').source, 'fred');
		assert.equal(symbol_by_tv(db, 'ECONOMICS:USIRYY').status, 'unmatched');
		assert.equal(symbol_by_tv(db, 'TVC:US10Y').yahoo_symbol, '^TNX');
		assert.deepEqual(JSON.parse(symbol_by_tv(db, 'NYSE:PBR.A').ibkr_contract), {
			symbol: 'PBR A',
			sec_type: 'STK',
			exchange: 'SMART',
			primary_exchange: 'NYSE',
			currency: 'USD'
		});
		assert.equal(import_bonds(db, bonds), 0, 'the sample has no bonds');
		const example = {
			bonds: {
				'FINRA:ABC1000001': { isin: 'US000000AA11', name: 'Example Corp 5% 2030', con_id: 111111 },
				'FINRA:ABC1000002': { isin: 'US000000AA22', name: 'Example Corp 6% 2032', con_id: null }
			}
		};
		assert.equal(import_bonds(db, example), 2);
		const one = symbol_by_tv(db, 'FINRA:ABC1000001');
		assert.deepEqual(
			[one.source, one.sec_type, one.isin, one.ibkr_con_id, one.status],
			['ibkr', 'bond', 'US000000AA11', 111111, 'ok']
		);
		const two = symbol_by_tv(db, 'FINRA:ABC1000002');
		assert.deepEqual([two.isin, two.ibkr_con_id, two.status], ['US000000AA22', null, 'needs_ibkr']);
	});
});

describe('pence become pounds', () => {
	it('London symbols are stored in GBP with price_div 100; US in dollars; FAIR stays in euros', async () => {
		const { db } = await imported();
		const shel = symbol_by_tv(db, 'LSE:SHEL');
		assert.deepEqual(
			[shel.quote_currency, shel.currency, shel.price_div, shel.yahoo_symbol],
			['GBp', 'GBP', 100, 'SHEL.L']
		);
		const aapl = symbol_by_tv(db, 'NASDAQ:AAPL');
		assert.deepEqual([aapl.currency, aapl.price_div, aapl.yahoo_symbol], ['USD', 1, 'AAPL']);
		const fair = ensure_symbol(db, 'LSE:FAIR');
		await resolve_symbol(
			db,
			db.prepare('SELECT * FROM symbols WHERE id = ?').get(fair),
			fake_yahoo
		);
		assert.deepEqual(
			[symbol_by_tv(db, 'LSE:FAIR').currency, symbol_by_tv(db, 'LSE:FAIR').price_div],
			['EUR', 1]
		);
	});

	it('trend, horizontal and vertical lines come over (pence in pounds); Bought / Sold lines do not (IBKR draws those)', async () => {
		const { db, d } = await imported();
		assert.deepEqual(d, { drawings: 4, skipped: 3, trade_lines: 1 });
		assert.deepEqual(
			db
				.prepare('SELECT kind FROM drawings ORDER BY kind')
				.all()
				.map((r) => r.kind),
			['horizontal_line', 'trend_line', 'trend_line', 'vertical_line']
		);
		const style = JSON.parse(
			db.prepare("SELECT style FROM drawings WHERE id = 'tv_aapl01'").get().style
		);
		assert.deepEqual(style, {
			color: '#FFEB3B',
			width: 2,
			line_style: 0,
			text: '',
			extend_left: false,
			extend_right: true
		});
		assert.deepEqual(
			JSON.parse(db.prepare("SELECT points FROM drawings WHERE id = 'tv_shel01'").get().points),
			[
				{ time: 1641254400, price: 16.5 },
				{ time: 1712880000, price: 28.9 }
			]
		);
		assert.equal(
			JSON.parse(db.prepare("SELECT style FROM drawings WHERE id = 'tv_nvda01'").get().style).text,
			'10-for-1 split'
		);
	});

	it('Bought / Sold lines brought over before are deleted; one with an alert on it stays', async () => {
		const { db } = await imported();
		const sid = symbol_by_tv(db, 'NASDAQ:AAPL').id;
		const put = (id, text) =>
			db
				.prepare(
					'INSERT INTO drawings (id, symbol_id, kind, points, style, created_at, updated_at) VALUES (?, ?, \'horizontal_line\', \'[{"time":1,"price":12.5}]\', ?, 1, 1)'
				)
				.run(id, sid, JSON.stringify({ text }));
		put('tv_a', 'Bought');
		put('tv_b', 'SOLD');
		put('tv_c', 'Bought');
		put('tv_d', 'Buy zone');
		put('own_e', 'Bought');
		db.prepare(
			"INSERT INTO alerts (id, symbol_id, kind, drawing_id, created_at, updated_at) VALUES ('al', ?, 'drawing', 'tv_c', 1, 1)"
		).run(sid);
		assert.equal(delete_trade_lines(db), 3);
		assert.deepEqual(
			db
				.prepare("SELECT id FROM drawings WHERE kind = 'horizontal_line' ORDER BY id")
				.all()
				.map((r) => r.id),
			['own_e', 'tv_c', 'tv_d', 'tv_ko01']
		);
	});

	it('the alerts in pounds, with their wording redone', async () => {
		const { db, a } = await imported();
		assert.deepEqual(a, { alerts: 8, active: 6 });
		const alert = (id) => db.prepare('SELECT * FROM alerts WHERE id = ?').get(`tv_${id}`);
		const shel = alert(900000003);
		assert.deepEqual([shel.value, shel.message, shel.active], [28, 'SHEL Crossing 28', 1]);
		assert.deepEqual(JSON.parse(shel.channels), { app: true, email: false, telegram: true });
		assert.deepEqual([alert(900000007).value, alert(900000007).message], [45, 'ULVR Crossing 45']);
		assert.deepEqual(
			[alert(900000001).value, alert(900000001).message],
			[250, 'AAPL Crossing 250'],
			'dollars stay'
		);
		assert.equal(alert(900000008).message, 'Tesla above 300', 'its own wording is kept');
		const googl = alert(900000004);
		assert.deepEqual([googl.active, googl.stop_reason], [0, 'Fired (TradingView)']);
	});

	it('a horizontal-line alert becomes a price alert; a trend-line one is kept, off', async () => {
		const { db } = await imported();
		const ko = db.prepare('SELECT * FROM alerts WHERE tv_id = 900000005').get();
		assert.deepEqual([ko.kind, ko.value, ko.message, ko.active], ['price', 60, 'Below support', 1]);
		const nvda = db.prepare('SELECT * FROM alerts WHERE tv_id = 900000006').get();
		assert.deepEqual([nvda.kind, nvda.active], ['drawing', 0]);
		assert.match(nvda.stop_reason, /Ran out/);
	});

	it('importing again changes nothing', async () => {
		const { db } = await imported();
		const before = db.prepare('SELECT id, value, message, active FROM alerts ORDER BY id').all();
		import_alerts(db, alerts);
		import_drawings(db, drawings);
		assert.deepEqual(
			db.prepare('SELECT id, value, message, active FROM alerts ORDER BY id').all(),
			before
		);
		assert.equal(db.prepare('SELECT COUNT(*) n FROM drawings').get().n, 4);
	});

	it('the hands become buy days (00:00 UTC of their day), once', async () => {
		const { db } = await imported();
		assert.deepEqual(import_buy_days(db, drawings), { buy_days: 2 });
		assert.deepEqual(import_buy_days(db, drawings), { buy_days: 0 }, 'again: nothing new');
		const days = (tv) =>
			db
				.prepare(
					'SELECT b.day FROM buy_days b JOIN symbols s ON s.id = b.symbol_id WHERE s.tv_symbol = ?'
				)
				.all(tv)
				.map((r) => r.day);
		assert.deepEqual(days('NASDAQ:AAPL'), [Date.UTC(2025, 3, 8) / 1000]);
		assert.deepEqual(days('NYSE:KO'), [Date.UTC(2024, 10, 1) / 1000]);
	});
});
