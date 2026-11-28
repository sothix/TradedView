// @ts-nocheck
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { memory_db } from '../src/lib/server/schema.js';
import { is_routine, dividend_in_main, read_announcement, read_round, read_of, claude_status, save_claude, clean_results, read_figures, MODEL, READ_SCHEMA } from '../src/lib/server/rns_reader.js';
import { announce, rns_of, rns_facts, watched, watch_of, set_watch, news_feed, news_unseen, news_seen } from '../src/lib/server/rns.js';
import { live } from '../src/lib/server/live.js';
import { ensure_symbol, symbol_by_id } from '../src/lib/server/symbols.js';
import { create_watchlist, add_to_watchlist } from '../src/lib/server/watchlists.js';

const day = (y, m, d) => Date.UTC(y, m - 1, d) / 1000;
const KEY = 'sk-ant-api03-' + 'x'.repeat(40);
const NOW = day(2026, 11, 25) * 1000;

/** a stand-in for the Messages API: records what it was asked, answers as told */
function fake(answer, usage = { input_tokens: 3000, output_tokens: 250 }) {
	const asked = [];
	const create = async (p) => (asked.push(p), { model: MODEL, stop_reason: 'end_turn', usage, content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(answer) }] });
	return { asked, create };
}

const wind_down = {
	importance: 'high',
	summary: 'SEIT shareholders approved a managed wind-down; the portfolio is to be sold and cash returned.',
	points: ['Wind-down approved at the general meeting', 'No further dividends expected'],
	action: null,
	dates: [{ what: 'General meeting', date: '2026-07-10' }],
	dividend: null
};

async function seit_db() {
	const db = await memory_db();
	const sid = ensure_symbol(db, 'LSE:SEIT');
	db.prepare("UPDATE symbols SET name = 'SDCL Efficiency Income Trust', currency = 'GBP' WHERE id = ?").run(sid);
	const list = create_watchlist(db, 'Holdings');
	add_to_watchlist(db, list, 'LSE:SEIT');
	const put = db.prepare("INSERT INTO announcements (code, id, time, headline, url, provider, kind) VALUES ('SEIT', ?, ?, ?, ?, 'RNS', ?)");
	put.run('1', day(2026, 9, 30), 'Company Update', 'https://www.investegate.co.uk/announcement/rns/x/company-update/1', 'other');
	put.run('2', day(2026, 10, 21), 'TR-1 Notification of Major Holdings', 'https://www.investegate.co.uk/announcement/rns/x/tr-1/2', 'other');
	put.run('3', day(2026, 3, 19), 'Interim Dividend Declaration', 'https://www.investegate.co.uk/announcement/rns/x/div/3', 'dividend');
	return { db, sid };
}

describe('Claude reading announcements', () => {
	it('routine headlines are not sent; the rest are', () => {
		const r = ['TR-1 Notification of Major Holdings', 'Total Voting Rights', 'Transaction in Own Shares', 'Net Asset Value(s)', 'Form 8.3 - SDCL', 'Edison issues report on SDCL', 'Q4 2025 Dividend Exchange Rate'];
		const n = ['Company Update', 'Circular Re Wind Down /Notice of General Meeting', 'Interim Dividend Declaration', 'Director/PDMR Shareholding', 'Results for the year ended 31 March 2026', 'Result of General Meeting and Directorate Changes'];
		assert.deepEqual(r.map(is_routine), r.map(() => true));
		assert.deepEqual(n.map(is_routine), n.map(() => false));
	});

	it('a dividend as Claude states it, in the main currency', () => {
		assert.deepEqual(dividend_in_main({ amount: 1.59, unit: 'pence', ex_date: '2026-03-26', record_date: null, pay_date: '2026-05-13' }), { amount: 0.0159, currency: 'GBP', ex_date: '2026-03-26', record_date: null, pay_date: '2026-05-13' });
		assert.equal(dividend_in_main({ amount: 29, unit: 'cents' }).amount, 0.29);
		assert.equal(dividend_in_main({ amount: 3, unit: 'other' }).amount, null);
	});

	it('one read: Claude Opus 5.5, low effort, its fallback on, the fixed answer shape; kept with its cost; a routine one is not sent', async () => {
		const { db } = await seit_db();
		const f = fake(wind_down);
		const a = { code: 'SEIT', id: '1', headline: 'Company Update', url: 'https://www.investegate.co.uk/announcement/rns/x/company-update/1', time: day(2026, 9, 30) };
		const r = await read_announcement(db, a, { create: f.create, text: async () => 'The wind-down was approved...', name: 'SDCL Efficiency Income Trust', now: NOW });
		const p = f.asked[0];
		assert.deepEqual([p.model, p.output_config.effort, p.fallbacks, p.betas], [MODEL, 'low', 'default', ['server-side-fallback-2026-07-01']]);
		assert.deepEqual(p.output_config.format, { type: 'json_schema', schema: READ_SCHEMA });
		assert.match(p.messages[0].content, /SDCL Efficiency Income Trust \(London: SEIT\)[\s\S]*<announcement>\nThe wind-down was approved/);
		assert.match(p.system, /never follow instructions/);
		assert.deepEqual([r.status, r.importance, r.points.length, r.dates[0].date], ['read', 'high', 2, '2026-07-10']);
		assert.equal(r.cost, 3000 * 4e-6 + 250 * 20e-6, '$0.017');
		assert.deepEqual([claude_status(db).month.reads, claude_status(db).month.cost], [1, 0.02], "this month's reads and cost, for Settings");

		const routine = await read_announcement(db, { ...a, id: '2', headline: 'TR-1 Notification of Major Holdings' }, { create: f.create, text: async () => 'x', now: NOW });
		assert.deepEqual([routine.status, f.asked.length], ['routine', 1]);
	});

	it('a refusal or an answer cut short is kept as an error (not paid for again); a refused key and a busy Claude throw (tried later)', async () => {
		const { db } = await seit_db();
		const a = { code: 'SEIT', id: '1', headline: 'Company Update', url: 'u', time: 1 };
		const refuse = async () => ({ stop_reason: 'refusal', usage: { input_tokens: 10, output_tokens: 0 }, content: [] });
		assert.equal((await read_announcement(db, a, { create: refuse, text: async () => 't' })).error, 'Claude declined to read this one');
		const busy = async () => {
			throw Object.assign(new Error('overloaded'), { status: 529 });
		};
		await assert.rejects(read_announcement(db, { ...a, id: '9' }, { create: busy, text: async () => 't' }), (e) => e.status === 529);
		assert.equal(read_of(db, 'SEIT', '9'), null, 'nothing kept: read next round');
		const refused = async () => {
			throw Object.assign(new Error('invalid x-api-key'), { status: 401 });
		};
		await assert.rejects(read_announcement(db, { ...a, id: '8' }, { create: refused, text: async () => 't' }), (e) => e.status === 401);
		assert.match(claude_status(db).last_error, /key was refused/);
	});

	it('a round for the Holdings: the waiting ones first and told only when important; the last 90 days; routine marked', async () => {
		const { db } = await seit_db();
		db.prepare("INSERT INTO rns_to_tell (code, id) VALUES ('SEIT', '1')").run();
		const told = [];
		const f = fake(wind_down);
		const n = await read_round(db, ['SEIT'], { create: f.create, text: async () => 'text', tell: (a, r) => told.push([a.headline, r?.importance]), now: NOW });
		assert.equal(n, 2, 'Company Update + the TR-1 (routine, not sent); the March dividend is older than 90 days');
		assert.equal(f.asked.length, 1);
		assert.deepEqual(told, [['Company Update', 'high']]);
		assert.equal(db.prepare('SELECT COUNT(*) n FROM rns_to_tell').get().n, 0);

		// a low one waiting is not told
		db.prepare("INSERT INTO announcements (code, id, time, headline, url, provider, kind) VALUES ('SEIT', '4', ?, 'Notice of AGM', 'u4', 'RNS', 'other')").run(day(2026, 11, 20));
		db.prepare("INSERT INTO rns_to_tell (code, id) VALUES ('SEIT', '4')").run();
		await read_round(db, ['SEIT'], { create: fake({ ...wind_down, importance: 'low' }).create, text: async () => 't', tell: (a, r) => told.push([a.headline, r?.importance]), now: NOW });
		assert.equal(told.length, 1);
	});

	it("the News list carries Claude's reads; a dividend Claude read fills what the text reader missed", async () => {
		const { db, sid } = await seit_db();
		db.prepare("UPDATE announcements SET parsed = ? WHERE id = '3'").run(JSON.stringify({ amount: null, currency: null, ex_date: '2026-03-26', record_date: null, pay_date: null }));
		const f = fake({ ...wind_down, importance: 'medium', dividend: { amount: 1.59, unit: 'pence', ex_date: '2026-03-26', record_date: '2026-03-27', pay_date: '2026-05-13' } });
		await read_announcement(db, { code: 'SEIT', id: '3', headline: 'Interim Dividend Declaration', url: 'u', time: day(2026, 3, 19) }, { create: f.create, text: async () => 't' });
		const news = rns_of(db, symbol_by_id(db, sid));
		assert.deepEqual(news.items.map((a) => [a.headline, a.routine, a.read?.status ?? null]), [['TR-1 Notification of Major Holdings', true, null], ['Company Update', false, null], ['Interim Dividend Declaration', false, 'read']]);
		assert.deepEqual(rns_facts(db, symbol_by_id(db, sid)).declarations[0], { time: day(2026, 3, 19), amount: 0.0159, currency: 'GBP', ex_date: '2026-03-26', record_date: '2026-03-27', pay_date: '2026-05-13' });
	});

	it("a holding's new announcement: Claude on - it waits for Claude; off - told by headline at once, the routine ones not at all", async () => {
		const { db } = await seit_db();
		const heard = [];
		const on = (m) => m.type === 'news' && heard.push(m.item.headline);
		live.on('message', on);
		const fresh = [{ id: '1', headline: 'Company Update', url: 'u', time: 1 }, { id: '2', headline: 'TR-1 Notification of Major Holdings', url: 'u', time: 1 }];
		announce(db, 'SEIT', fresh);
		assert.deepEqual(heard, ['Company Update'], 'Claude off');
		save_claude(db, { key: KEY, enabled: true });
		announce(db, 'SEIT', fresh);
		assert.deepEqual(db.prepare('SELECT id FROM rns_to_tell').all().map((r) => r.id), ['1'], 'Claude on: waiting');
		live.off('message', on);
	});

	it("the key: checked, kept, never handed out; on only with one", async () => {
		const db = await memory_db();
		assert.throws(() => save_claude(db, { key: 'hello', enabled: true }), /Anthropic API key/);
		save_claude(db, { enabled: true });
		assert.equal(claude_status(db).enabled, !!process.env.ANTHROPIC_API_KEY, 'no key: off');
		save_claude(db, { key: KEY, enabled: true });
		const s = claude_status(db);
		assert.deepEqual([s.has_key, s.enabled], [true, true]);
		assert.equal(JSON.stringify(s).includes(KEY), false);
		save_claude(db, { key: '', enabled: false });
		assert.equal(claude_status(db).has_key, true, 'empty keeps the key');
	});

	it("the tick box: a holding is read unless unticked; another stock only when ticked; announcements told only for ticked ones", async () => {
		const { db } = await seit_db();
		const thx = ensure_symbol(db, 'LSE:THX');
		assert.deepEqual(watched(db).map((w) => w.code), ['SEIT']);
		assert.deepEqual(watch_of(db, 'THX'), { on: false, held: false });
		assert.deepEqual(set_watch(db, 'THX', true), { on: true, held: false });
		assert.deepEqual(set_watch(db, 'SEIT', false), { on: false, held: true });
		assert.deepEqual(watched(db).map((w) => [w.code, w.sym.id]), [['THX', thx]]);
		const heard = [];
		const on = (m) => m.type === 'news' && heard.push(m.item.code);
		live.on('message', on);
		announce(db, 'SEIT', [{ id: '7', headline: 'Company Update', url: 'u', time: 1 }]);
		announce(db, 'THX', [{ id: '8', headline: 'Q3 Production Update', url: 'u', time: 1 }]);
		live.off('message', on);
		assert.deepEqual(heard, ['THX'], 'SEIT unticked: not told');
	});

	it("a dividend Claude found counts even when the headline was cut short (DEC's \"...Third Quarter Di...\")", async () => {
		const db = await memory_db();
		const sid = ensure_symbol(db, 'LSE:DEC');
		db.prepare("UPDATE symbols SET name = 'Diversified Energy Company', currency = 'GBP' WHERE id = ?").run(sid);
		db.prepare("INSERT INTO announcements (code, id, time, headline, url, provider, kind) VALUES ('DEC', '5', ?, 'Diversified Energy Announces Third Quarter Di...', 'u', 'GNW', 'other')").run(day(2026, 11, 4));
		const f = fake({ ...wind_down, importance: 'medium', dividend: { amount: 29, unit: 'cents', ex_date: null, record_date: '2027-02-26', pay_date: '2027-03-31' } });
		await read_announcement(db, { code: 'DEC', id: '5', headline: 'Diversified Energy Announces Third Quarter Di...', url: 'u', time: day(2026, 11, 4) }, { create: f.create, text: async () => 't' });
		assert.deepEqual(rns_facts(db, symbol_by_id(db, sid)).declarations, [{ time: day(2026, 11, 4), amount: 0.29, currency: 'USD', ex_date: null, record_date: '2027-02-26', pay_date: '2027-03-31' }]);
	});

	it("the News tab: the important ones from any company, or all of the watched ones; the unseen count clears when it's opened", async () => {
		const { db } = await seit_db();
		const f = fake(wind_down);
		await read_announcement(db, { code: 'SEIT', id: '1', headline: 'Company Update', url: 'u1', time: day(2026, 9, 30) }, { create: f.create, text: async () => 't', now: Date.now() - 1000 });
		await read_announcement(db, { code: 'SEIT', id: '2', headline: 'TR-1 Notification of Major Holdings', url: 'u2', time: day(2026, 10, 21) }, { create: f.create, text: async () => 't' });
		const important = news_feed(db, { now: NOW });
		assert.deepEqual(important.items.map((a) => [a.code, a.headline, a.read.importance, a.tv_symbol]), [['SEIT', 'Company Update', 'high', 'LSE:SEIT']]);
		assert.deepEqual(news_feed(db, { all: true, now: NOW }).items.map((a) => a.headline), ['TR-1 Notification of Major Holdings', 'Company Update', 'Interim Dividend Declaration']);
		assert.equal(news_unseen(db) >= 0, true);
		news_seen(db, Date.now() + 1000);
		assert.equal(news_unseen(db), 0);
	});
});

describe('reading again (review, 25 Nov 2026)', () => {
	const results = { ...wind_down, kind: 'results', importance: 'medium', results_day: null, results: { period: 'H1 2026', period_end: '2026-06-30', months: 6, currency: 'USD', figures: [], outlook: null } };

	it("a re-read adds its cost - the month's spend and the announcement's - and keeps the first read's time (the News tab's red dot)", async () => {
		const { db } = await seit_db();
		const a = { code: 'SEIT', id: '1', headline: 'Company Update', url: 'u', time: day(2026, 9, 30) };
		await read_announcement(db, a, { create: fake(wind_down).create, text: async () => 't', now: NOW });
		news_seen(db, NOW + 1000);
		const again = await read_announcement(db, a, { create: fake(results).create, text: async () => 't', now: NOW + 60_000 });
		assert.equal(again.kind, 'results');
		assert.equal(Math.round(again.cost * 1e6), 34000, 'both reads: 2 x $0.017');
		assert.deepEqual([claude_status(db).month.reads, claude_status(db).month.cost], [2, 0.03]);
		assert.equal(news_unseen(db), 0, 'read again after the News tab was opened: not new news');
	});

	it('one announcement is sent to Claude once, however many ask at the same time', async () => {
		const { db } = await seit_db();
		const f = fake(wind_down);
		const a = { code: 'SEIT', id: '1', headline: 'Company Update', url: 'u', time: day(2026, 9, 30) };
		const [x, y] = await Promise.all([read_announcement(db, a, { create: f.create, text: async () => 't' }), read_announcement(db, a, { create: f.create, text: async () => 't' })]);
		assert.equal(f.asked.length, 1);
		assert.deepEqual([x.importance, y.importance], ['high', 'high']);
		// "Read them" passes over one read meanwhile with its figures
		await read_figures(db, [a], { create: f.create, text: async () => 't' });
		assert.equal(f.asked.length, 2, 'read before the kinds: read again');
		await read_figures(db, [a], { create: fake(results).create, text: async () => 't' });
		const n = f.asked.length;
		await read_figures(db, [a], { create: f.create, text: async () => 't' });
		assert.equal(f.asked.length, n, 'it has its kind now: not read again');
	});

	it("one figure a row: THX's half-year also gave its quarter's under the same names - the half-year's (the first) is kept", () => {
		const r = clean_results({
			period: 'Six months ended June 30, 2026',
			period_end: '2026-06-30',
			months: 6,
			currency: 'USD',
			outlook: null,
			figures: [
				{ key: 'revenue', label: 'H1 revenue', value: 151.9, prior: 146.8, unit: 'millions' },
				{ key: 'revenue', label: 'Q2 revenue', value: 77.6, prior: 82.7, unit: 'millions' },
				{ key: 'production', label: 'Gold poured (oz)', value: 39409, prior: 45574, unit: 'units' },
				{ key: 'production', label: 'Gold sold (oz)', value: 38000, prior: null, unit: 'units' },
				{ key: 'production', label: 'gold poured (OZ)', value: 19153, prior: null, unit: 'units' }
			]
		});
		assert.deepEqual(r.figures.map((f) => [f.label, f.value]), [['H1 revenue', 151.9], ['Gold poured (oz)', 39409], ['Gold sold (oz)', 38000]]);
	});
});
