// @ts-nocheck
// The Financials page (the user, 25 Nov 2026: "if claude is going to read the reports we could have a financials
// page"): Claude's kinds and figures from results announcements, the E markers they make, the database column
// added, the page's tables, Yahoo's whole statements and the routes. No network, no Claude (stand-ins only).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { memory_db, init_schema } from '../src/lib/server/schema.js';
import { clean_results, results_ish, figures_todo, read_figures, read_announcement, read_of, READ_SCHEMA, MODEL } from '../src/lib/server/rns_reader.js';
import { rns_facts, financials_of } from '../src/lib/server/rns.js';
import { events_of } from '../src/lib/server/events.js';
import { parse_fundamentals } from '../src/lib/server/sources/yahoo.js';
import { kind_of } from '../src/lib/server/sources/investegate.js';
import { ensure_symbol, symbol_by_id } from '../src/lib/server/symbols.js';
import { figure_text, figure_change, headline_figures, figures_table, period_kinds, statement_text, with_derived } from '../src/lib/figures.js';
import { route, call, act, db as route_db } from './helpers/routes.js';

const day = (y, m, d) => Date.UTC(y, m - 1, d) / 1000;
const NOW = day(2026, 11, 25) * 1000;
const url = (id) => `https://www.investegate.co.uk/announcement/rns/x/y/${id}`;

/** a stand-in for the Messages API (as rns_reader.test.js's) */
function fake(answer) {
	const asked = [];
	const create = async (p) => (asked.push(p), { model: MODEL, stop_reason: 'end_turn', usage: { input_tokens: 20000, output_tokens: 900 }, content: [{ type: 'text', text: JSON.stringify(answer) }] });
	return { asked, create };
}

// DEC's second quarter 2026 as Claude might answer it (figures cut down)
const q2 = {
	kind: 'results',
	importance: 'medium',
	summary: 'Second-quarter revenue roughly doubled to $403m after the Maverick deal; the 29c dividend is kept.',
	points: ['Revenue $403.1m', 'Adjusted EPS 62c'],
	action: null,
	dates: [{ what: 'Dividend paid', date: '2026-09-30' }],
	dividend: { amount: 29, unit: 'cents', ex_date: null, record_date: '2026-08-28', pay_date: '2026-09-30' },
	results_day: null,
	results: {
		period: 'Q2 2026',
		period_end: '2026-06-30',
		months: 3,
		currency: 'USD',
		figures: [
			{ key: 'revenue', label: 'Total revenue', value: 403.1, prior: 210.2, unit: 'millions' },
			{ key: 'net_profit', label: 'Net income', value: 85.4, prior: -12.1, unit: 'millions' },
			{ key: 'eps_adjusted', label: 'Adjusted EPS', value: 62, prior: 45, unit: 'cents' }
		],
		outlook: 'Full-year guidance kept.'
	}
};

describe("Claude's kinds and figures", () => {
	it('what Claude gives is kept as it should be: unknown keys and units, and bad numbers, are dropped', () => {
		const r = clean_results({
			period: 'Q2 2026',
			period_end: '2026-06-30',
			months: 3,
			currency: 'USD',
			figures: [
				{ key: 'revenue', label: 'Revenue', value: 403.1, prior: 210.2, unit: 'millions' },
				{ key: 'made_up', label: 'x', value: 1, prior: null, unit: 'millions' },
				{ key: 'eps_basic', label: 'EPS', value: 0.34, prior: 'n/a', unit: 'dollars' },
				{ key: 'net_profit', label: 'Net', value: Number.NaN, prior: null, unit: 'millions' },
				{ key: 'cash', label: 'Cash', value: 5, prior: null, unit: 'buckets' }
			],
			outlook: null
		});
		assert.deepEqual(r.figures.map((f) => [f.key, f.value, f.prior]), [['revenue', 403.1, 210.2], ['eps_basic', 0.34, null]]);
		assert.deepEqual([r.months, r.currency, r.period_end], [3, 'USD', '2026-06-30']);
		const odd = clean_results({ period: 'x', period_end: 'June 2026', months: 7, currency: 'other', figures: 'none', outlook: 'Up' });
		assert.deepEqual([odd.months, odd.currency, odd.period_end, odd.figures, odd.outlook], [null, null, null, [], 'Up']);
		assert.equal(clean_results(null), null);
	});

	it('which headlines may be results (Investegate cuts long ones short) - and which are not', () => {
		const yes = ['Diversified Energy Reports Second Quarter 202...', 'Interim Results - 6 months ended 30 September 2025', 'Half-year Financial Report', 'Annual Financial Report', 'Q1 2026 OPERATING UPDATE', 'THOR EXPLORATIONS ANNOUNCES THIRD QUARTER 202...', 'Trading Update', 'Notice of Results'];
		const no = ['Investor Webinar to discuss Q3 2026 Results', 'Result of AGM', 'Results of Annual General Meeting', 'HIGH-GRADE EXPLORATION RESULTS AT DOUTA PROJECT', 'TR-1 Notification of Major Holdings', 'Interim Dividend Declaration', 'Edison issues report on SDCL', 'Portfolio Update', 'Board Update', 'CEO Interview – Azteca in Production', 'Result of Oversubscribed WRAP Retail Offer', 'Result of GM', 'Diversified Energy Announces Third Quarter Di...', 'Diversified Energy Announces Second Quarter D...'];
		assert.deepEqual(yes.filter((h) => !results_ish(h)), []);
		assert.deepEqual(no.filter(results_ish), []);
		// THX is Thor ExplorationS: its own results are results (exploration results are not)
		assert.deepEqual([kind_of('THOR EXPLORATIONS ANNOUNCES THIRD QUARTER 2026 RESULTS'), kind_of('HIGH-GRADE EXPLORATION RESULTS AT DOUTA PROJECT')], ['results', 'other']);
	});

	it("the results to read for their figures: not read, or read before Claude gave kinds; the last year's (or 3)", async () => {
		const db = await memory_db();
		const put = db.prepare("INSERT INTO announcements (code, id, time, headline, url, provider, kind) VALUES (?, ?, ?, ?, ?, 'RNS', 'other')");
		put.run('DEC', 'q2', day(2026, 8, 5), 'Diversified Energy Reports Second Quarter 202...', url('q2'));
		put.run('DEC', 'q3', day(2026, 11, 4), 'Diversified Energy Reports Third Quarter 2026...', url('q3'));
		put.run('DEC', 'q1', day(2026, 5, 6), 'Diversified Energy Reports First Quarter 2026...', url('q1'));
		put.run('DEC', 'agm', day(2026, 5, 8), 'Results of Annual General Meeting', url('agm'));
		put.run('DEC', 'fy24', day(2025, 3, 18), 'Diversified Energy Reports Record Year', url('fy24'));
		put.run('SEIT', 'fy', day(2026, 6, 25), 'Results for the year ended 31 March 2026', url('fy'));
		const read = db.prepare("INSERT INTO announcement_reads (code, id, status, kind, read_at) VALUES ('DEC', ?, 'read', ?, 1)");
		read.run('q3', null); // read before kinds and figures: again
		read.run('q1', 'results'); // read with them: not again
		assert.deepEqual(figures_todo(db, ['DEC'], { now: NOW }).map((a) => a.id), ['q3', 'q2']);
		assert.deepEqual(figures_todo(db, ['DEC'], { now: NOW, days: 3 * 365 }).map((a) => a.id), ['q3', 'q2', 'fy24']);
		assert.deepEqual(figures_todo(db, [], { now: NOW }), []);
	});

	it('a read keeps the kind, the figures and a dividend; reading a list goes one after another', async () => {
		const db = await memory_db();
		const put = db.prepare("INSERT INTO announcements (code, id, time, headline, url, provider, kind) VALUES ('DEC', ?, ?, ?, ?, 'GNW', 'other')");
		put.run('q2', day(2026, 8, 5), 'Diversified Energy Reports Second Quarter 202...', url('q2'));
		put.run('q3', day(2026, 11, 4), 'Diversified Energy Reports Third Quarter 2026...', url('q3'));
		const f = fake(q2);
		const r = await read_announcement(db, { code: 'DEC', ...db.prepare("SELECT * FROM announcements WHERE id = 'q2'").get() }, { create: f.create, text: async () => 'the text', now: NOW });
		assert.equal(f.asked[0].output_config.format.schema, READ_SCHEMA);
		assert.ok(['kind', 'results', 'results_day'].every((k) => READ_SCHEMA.required.includes(k)));
		assert.equal(r.kind, 'results');
		assert.deepEqual(r.results.figures.map((x) => x.key), ['revenue', 'net_profit', 'eps_adjusted']);
		assert.deepEqual([r.results.period, r.results.outlook, r.dividend.amount, r.dividend.currency], ['Q2 2026', 'Full-year guidance kept.', 0.29, 'USD']);

		// a results date: its day kept, no figures (a notice carries none)
		const g = fake({ ...q2, kind: 'results_date', results_day: '2026-11-04', results: q2.results, dividend: null });
		await read_announcement(db, { code: 'DEC', id: 'q3', headline: 'Notice of Results', url: url('q3'), time: day(2026, 10, 20) }, { create: g.create, text: async () => 'x', now: NOW });
		assert.deepEqual([read_of(db, 'DEC', 'q3').results_day, read_of(db, 'DEC', 'q3').results], ['2026-11-04', null]);

		const h = fake(q2);
		db.prepare("DELETE FROM announcement_reads").run();
		const n = await read_figures(db, figures_todo(db, ['DEC'], { now: NOW }), { create: h.create, text: async () => 'x', now: NOW });
		assert.equal(n, 2);
		assert.equal(h.asked.length, 2);
		assert.deepEqual(figures_todo(db, ['DEC'], { now: NOW }), [], 'nothing left to read');
	});

	it("Claude off: reading a list is refused (each one costs the user's money)", async () => {
		const db = await memory_db();
		await assert.rejects(read_figures(db, [{ code: 'DEC', id: '1' }]), (e) => e.status === 400);
	});
});

describe('E markers from what Claude read', () => {
	it("a cut-short headline read as results is an E (with its figures); a webinar, or results that aren't the company's, are not; a results date is; results with a dividend are both", async () => {
		const db = await memory_db();
		const sid = ensure_symbol(db, 'LSE:DEC');
		db.prepare("UPDATE symbols SET name = 'Diversified Energy Company', currency = 'GBP' WHERE id = ?").run(sid);
		const put = db.prepare("INSERT INTO announcements (code, id, time, headline, url, provider, kind) VALUES ('DEC', ?, ?, ?, ?, 'RNS', ?)");
		put.run('q2', day(2026, 8, 5) + 12 * 3600, 'Diversified Energy Reports Second Quarter 202...', url('q2'), 'other');
		put.run('web', day(2026, 8, 6), 'Investor Webinar to discuss Q2 2026 Results', url('web'), 'other');
		put.run('ph2', day(2026, 9, 1), 'Positive Phase 2 Results', url('ph2'), 'results');
		put.run('notice', day(2026, 10, 20), 'Notice of Results', url('notice'), 'results_notice');
		const read = db.prepare('INSERT INTO announcement_reads (code, id, status, importance, summary, kind, results, results_day, dividend, read_at) VALUES (\'DEC\', ?, \'read\', ?, ?, ?, ?, ?, ?, 1)');
		read.run('q2', 'medium', q2.summary, 'results', JSON.stringify(clean_results(q2.results)), null, JSON.stringify({ amount: 0.29, currency: 'USD', ex_date: null, record_date: '2026-08-28', pay_date: '2026-09-30' }));
		read.run('web', 'low', 'A webinar.', 'other', null, null, null);
		read.run('ph2', 'medium', 'Trial results.', 'other', null, null, null);
		read.run('notice', 'low', 'Results on 4 November.', 'results_date', null, '2026-11-04', null);

		const f = rns_facts(db, symbol_by_id(db, sid));
		assert.deepEqual(f.results.map((r) => [r.day, r.from]), [['2026-08-05', 'results'], ['2026-11-04', 'notice']]);
		assert.deepEqual(f.declarations.map((d) => [d.record_date, d.pay_date, d.amount]), [['2026-08-28', '2026-09-30', 0.29]]);

		const e = events_of(db, sid).earnings;
		assert.deepEqual(e.map((x) => x.day), [day(2026, 8, 5), day(2026, 11, 4)]);
		assert.equal(e[0].reported.period, 'Q2 2026');
		assert.equal(e[0].summary, q2.summary);
		assert.equal(e[0].url, url('q2'));
		assert.equal(e[1].reported ?? null, null, 'a results date has no figures');

		// not read yet: the headline's guess (the Phase 2 results would be an E)
		db.prepare("DELETE FROM announcement_reads WHERE id = 'ph2'").run();
		assert.ok(rns_facts(db, symbol_by_id(db, sid)).results.some((r) => r.day === '2026-09-01'));
	});

	it("the Financials page's part: the periods read, newest first; how many are left and about what they cost", async () => {
		const db = await memory_db();
		const sid = ensure_symbol(db, 'LSE:DEC');
		db.prepare("INSERT INTO announcements (code, id, time, headline, url, provider, kind) VALUES ('DEC', 'q2', ?, 'Diversified Energy Reports Second Quarter 202...', ?, 'RNS', 'other'), ('DEC', 'q3', ?, 'Diversified Energy Reports Third Quarter 2026...', ?, 'RNS', 'other')").run(day(2026, 8, 5), url('q2'), Math.floor(Date.now() / 1000) - 86400, url('q3'));
		db.prepare("INSERT INTO announcement_reads (code, id, status, summary, kind, results, read_at) VALUES ('DEC', 'q2', 'read', 's', 'results', ?, 1)").run(JSON.stringify(clean_results(q2.results)));
		const f = financials_of(db, symbol_by_id(db, sid));
		assert.deepEqual([f.code, f.reported.length, f.reported[0].results.period, f.todo, f.cost, f.claude, f.reading], ['DEC', 1, 'Q2 2026', 1, 0.08, false, false]);
		const nly = ensure_symbol(db, 'NYSE:NLY');
		assert.deepEqual(financials_of(db, symbol_by_id(db, nly)).code, null, 'not listed in London');
	});
});

describe('a database made before: the columns added', () => {
	it('announcement_reads gets kind, results and results_day; what was there stays; twice is fine', async () => {
		const { default: Database } = await import('better-sqlite3');
		const db = new Database(':memory:');
		db.exec(
			'CREATE TABLE announcement_reads (code TEXT NOT NULL, id TEXT NOT NULL, status TEXT NOT NULL, importance TEXT, summary TEXT, points TEXT, action TEXT, dates TEXT, dividend TEXT, model TEXT, input_tokens INTEGER, output_tokens INTEGER, cost REAL, error TEXT, read_at INTEGER NOT NULL, PRIMARY KEY (code, id)) WITHOUT ROWID'
		);
		db.prepare("INSERT INTO announcement_reads (code, id, status, summary, read_at) VALUES ('SEIT', '1', 'read', 'kept', 1)").run();
		init_schema(db);
		init_schema(db);
		const cols = db.prepare('PRAGMA table_info(announcement_reads)').all().map((c) => c.name);
		assert.ok(['kind', 'results', 'results_day'].every((c) => cols.includes(c)));
		assert.deepEqual(db.prepare('SELECT summary, kind FROM announcement_reads').get(), { summary: 'kept', kind: null });
	});
});

describe("the page's tables", () => {
	it('a figure as the announcement states it', () => {
		assert.deepEqual(
			[figure_text(12.34, 'millions', 'GBP'), figure_text(-4.1, 'billions', 'USD'), figure_text(150.4, 'millions', 'USD'), figure_text(1234.4, 'millions', 'EUR'), figure_text(6.32, 'pence'), figure_text(29, 'cents'), figure_text(5.2, 'percent'), figure_text(25400, 'units'), figure_text(null, 'pence')],
			['£12.3m', '−$4.1bn', '$150m', '€1,234m', '6.32p', '29c', '5.2%', '25,400', '—']
		);
	});

	it('against the year before: none across zero, none for a percentage; the E card picks the headline figures', () => {
		assert.equal(Math.round(figure_change({ value: 403.1, prior: 210.2, unit: 'millions' })), 92);
		assert.equal(figure_change({ value: 85.4, prior: -12.1, unit: 'millions' }), null);
		assert.equal(figure_change({ value: 5, prior: 4, unit: 'percent' }), null);
		assert.equal(figure_change({ value: 5, prior: null, unit: 'pence' }), null);
		const f = (key) => ({ key, label: key, value: 1, prior: null, unit: 'millions' });
		assert.deepEqual(headline_figures([f('nav_per_share'), f('cash'), f('revenue'), f('eps_adjusted'), f('net_profit'), f('profit_before_tax')]).map((x) => x.key), ['revenue', 'profit_before_tax', 'eps_adjusted', 'nav_per_share']);
	});

	// SEIT's results as Claude might have read them (newest first, as financials_of gives them)
	const seit = [
		{ id: 'fy26', time: day(2026, 6, 25), results: { period: 'Year ended 31 March 2026', period_end: '2026-03-31', months: 12, currency: 'GBP', figures: [{ key: 'nav_per_share', label: 'NAV per share', value: 77.8, prior: 87.4, unit: 'pence' }, { key: 'dividend_per_share', label: 'Dividends', value: 6.36, prior: 6.32, unit: 'pence' }, { key: 'other', label: 'Portfolio valuation', value: 1110, prior: 1205, unit: 'millions' }] } },
		{ id: 'h1', time: day(2025, 12, 8), results: { period: 'Six months to 30 September 2025', period_end: '2025-09-30', months: 6, currency: 'GBP', figures: [{ key: 'nav_per_share', label: 'NAV per share', value: 82.1, prior: 89.9, unit: 'pence' }] } },
		{ id: 'fy25', time: day(2025, 6, 26), results: { period: 'Year ended 31 March 2025', period_end: '2025-03-31', months: 12, currency: 'GBP', figures: [{ key: 'nav_per_share', label: 'NAV per share', value: 87.4, prior: 92.0, unit: 'pence' }] } }
	];

	it('periods oldest first; the year before from the comparatives where no column has it; rows in a fixed order', () => {
		assert.deepEqual(period_kinds(seit), [[12, 'Annual'], [6, 'Half-year']]);
		const t = figures_table(seit, 12);
		assert.deepEqual(t.cols.map((c) => [c.label, c.from_prior]), [['Year to Mar 2024', true], ['Year ended 31 March 2025', false], ['Year ended 31 March 2026', false]]);
		assert.deepEqual(t.rows.map((r) => r.name), ['Dividend per share', 'NAV per share', 'Portfolio valuation']);
		assert.deepEqual(t.cols.map((c) => c.cells.get('nav_per_share')?.value), [92.0, 87.4, 77.8]);
		assert.equal(t.cols[2].cells.get('other:portfolio valuation').value, 1110);
		const h = figures_table(seit, 6);
		assert.deepEqual(h.cols.map((c) => [c.label, c.cells.get('nav_per_share').value]), [['Half to Sep 2024', 89.9], ['Six months to 30 September 2025', 82.1]]);
	});

	it("Yahoo's statement lines: money in m / bn, a pound share's in pence; net margin and book value per share worked out", () => {
		assert.deepEqual(
			[statement_text(84_100_000, 'money', 'GBP'), statement_text(-2_922_317_000, 'money', 'USD'), statement_text(-0.081, 'per_share', 'GBP'), statement_text(4.58, 'per_share', 'USD'), statement_text(1_085_419_558, 'count'), statement_text(-104.6, 'percent'), statement_text(null, 'money', 'USD')],
			['£84.1m', '−$2.92bn', '−8.1p', '$4.58', '1,085.4m', '−104.6%', '—']
		);
		const d = with_derived({ revenue: 100, net_income: 25, equity: 844.5e6, shares: 1085.4e6 });
		assert.equal(d.net_margin, 25);
		assert.equal(Math.round(d.book_per_share * 1000) / 1000, 0.778);
		assert.deepEqual([with_derived({ revenue: -84, net_income: -87 }).net_margin, with_derived({ equity: 5, shares: 0 }).book_per_share], [null, null]);
	});

	it("Yahoo's answer: the whole statements by period end (DEC, 25 Nov 2026, cut down)", () => {
		const r = (raw) => ({ raw });
		const series = {
			timeseries: {
				result: [
					{ meta: { type: ['annualTotalRevenue'] }, annualTotalRevenue: [{ asOfDate: '2024-12-31', reportedValue: r(794841000) }, { asOfDate: '2025-12-31', reportedValue: r(1611455000) }] },
					{ meta: { type: ['annualStockholdersEquity'] }, annualStockholdersEquity: [{ asOfDate: '2025-12-31', reportedValue: r(984058000) }] },
					{ meta: { type: ['annualDilutedEPS'] }, annualDilutedEPS: [null, { asOfDate: '2025-12-31', reportedValue: r(4.58) }] },
					{ meta: { type: ['quarterlyNetDebt'] }, quarterlyNetDebt: [{ asOfDate: '2026-09-30', reportedValue: r(3096794000) }] }
				]
			}
		};
		const f = parse_fundamentals({}, series);
		assert.deepEqual(f.statements.annual.map((x) => [x.date, x.revenue, x.equity, x.diluted_eps, x.net_income]), [['2024-12-31', 794841000, null, null, null], ['2025-12-31', 1611455000, 984058000, 4.58, null]]);
		assert.deepEqual(f.statements.quarterly.map((x) => [x.date, x.net_debt]), [['2026-09-30', 3096794000]]);
	});
});

describe('the Financials routes', () => {
	it('the page: a symbol (Yahoo refused under test: no statements); an unknown one is 404', async () => {
		ensure_symbol(route_db, 'LSE:SEIT');
		const page = await route('financials/[symbol]/+page.server.js');
		const d = await page.load({ params: { symbol: encodeURIComponent('LSE:SEIT') } });
		assert.deepEqual([d.symbol.tv_symbol, d.rns.code, d.rns.claude, d.rns.todo], ['LSE:SEIT', 'SEIT', false, 0]);
		await assert.rejects(page.load({ params: { symbol: 'NOPE:XX' } }), (e) => e.status === 404);
	});

	it('"Read them": refused while Claude is off (the page, and Settings)', async () => {
		const rns = await route('api/rns/+server.js');
		assert.equal((await call(rns, 'POST', { json: { action: 'figures', code: 'SEIT' } })).status, 400);
		const settings = await route('settings/+page.server.js');
		const r = await act(settings, 'read_figures', {});
		assert.equal(r.failed, 400);
		const loaded = settings.load({ url: new URL('http://localhost/settings') });
		assert.deepEqual(loaded.figures, { todo: 0, cost: 0 });
	});
});
