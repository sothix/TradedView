// @ts-nocheck
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { memory_db } from '../src/lib/server/schema.js';
import { rns_code, refresh_rns, rns_of, rns_facts, with_declarations, sort_again } from '../src/lib/server/rns.js';
import { events_of } from '../src/lib/server/events.js';
import { note_of, save_note } from '../src/lib/server/notes.js';
import { ensure_symbol, symbol_by_id } from '../src/lib/server/symbols.js';

const day = (y, m, d) => Date.UTC(y, m - 1, d) / 1000;
const ann = (id, t, headline) => ({ id: String(id), time: t, headline, url: `https://www.investegate.co.uk/announcement/rns/x/y/${id}`, provider: 'RNS' });

async function seit_db() {
	const db = await memory_db();
	const sid = ensure_symbol(db, 'LSE:SEIT');
	db.prepare("UPDATE symbols SET name = 'SDCL Efficiency Income Trust', currency = 'GBP' WHERE id = ?").run(sid);
	db.prepare("INSERT INTO dividends (symbol_id, ex_date, amount, source) VALUES (?, '2025-12-18', 0.0159, 'yahoo'), (?, '2026-03-26', 0.0159, 'yahoo')").run(sid, sid);
	return { db, sid };
}

const texts = {
	'9483159': 'The third quarterly interim dividend of 1.59 pence per Ordinary Share. The shares will go ex-dividend on 26 March 2026 and the dividend will be paid on 13 May 2026 to shareholders on the register as at the close of business on 27 March 2026.',
	'9632802': 'SEIT will announce its results for the year ended 31 March 2026 on Thursday 25 June 2026.',
	'9900001': 'A further interim dividend of 1.20 pence per Ordinary Share. The shares will go ex-dividend on 10 December 2026 and the dividend will be paid on 20 January 2027.'
};

describe('London announcements (RNS)', () => {
	it("a symbol's London ticker: its own on the LSE, else the LSE listing of the same name; none for a US-only one", async () => {
		const db = await memory_db();
		ensure_symbol(db, 'LSE:DEC');
		db.prepare("UPDATE symbols SET name = 'Diversified Energy Company' WHERE tv_symbol = 'LSE:DEC'").run();
		const nyse = ensure_symbol(db, 'NYSE:DEC');
		db.prepare("UPDATE symbols SET name = 'Diversified Energy Company' WHERE id = ?").run(nyse);
		const nly = ensure_symbol(db, 'NYSE:NLY');
		assert.equal(rns_code(db, symbol_by_id(db, nyse)), 'DEC');
		assert.equal(rns_code(db, symbol_by_id(db, nly)), null);
	});

	it('the first time three pages, then the newest only after 6 hours; declarations and notices read once; new ones told', async () => {
		const { db, sid } = await seit_db();
		const pages = [];
		const read = [];
		const told = [];
		const o = {
			now: day(2026, 11, 24) * 1000,
			wait: true,
			sleep_ms: 0,
			list: async (code, page) => (pages.push(`${code} ${page}`), page === 1 ? [ann(9834747, day(2026, 10, 21), 'TR-1 Notification of Major Holdings'), ann(9632802, day(2026, 6, 23), 'Notice of Results')] : page === 2 ? [ann(9483159, day(2026, 3, 19), 'Interim Dividend Declaration'), ann(9635404, day(2026, 6, 25) + 25200, 'Results for the year ended 31 March 2026')] : []),
			announcement: async (url) => (read.push(url.split('/').pop()), texts[url.split('/').pop()] || ''),
			announce: (db, code, fresh) => told.push(...fresh.map((a) => a.headline))
		};
		await refresh_rns(db, symbol_by_id(db, sid), o);
		assert.deepEqual(pages, ['SEIT 1', 'SEIT 2', 'SEIT 3']);
		assert.deepEqual(read.sort(), ['9483159', '9632802']);
		assert.deepEqual(told, [], 'the first time: nothing is "new"');
		assert.deepEqual(rns_of(db, symbol_by_id(db, sid)).items.map((a) => a.headline), ['TR-1 Notification of Major Holdings', 'Results for the year ended 31 March 2026', 'Notice of Results', 'Interim Dividend Declaration']);

		await refresh_rns(db, symbol_by_id(db, sid), { ...o, now: o.now + 3600_000 });
		assert.equal(pages.length, 3, 'within 6 hours: not asked');

		o.list = async (code, page) => (pages.push(`${code} ${page}`), [ann(9900001, day(2026, 11, 25), 'Interim Dividend Declaration'), ann(9834747, day(2026, 10, 21), 'TR-1 Notification of Major Holdings')]);
		await refresh_rns(db, symbol_by_id(db, sid), { ...o, now: o.now + 7 * 3600_000 });
		assert.deepEqual(pages.slice(3), ['SEIT 1']);
		assert.deepEqual(told, ['Interim Dividend Declaration']);

		// what they add: payment dates, the declared dividend, results days (an E)
		const f = rns_facts(db, symbol_by_id(db, sid));
		assert.deepEqual(f.results.map((r) => [r.day, r.from]).sort(), [['2026-06-25', 'notice'], ['2026-06-25', 'results']]);
		const e = events_of(db, sid);
		assert.deepEqual(
			e.dividends.map((d) => [new Date(d.ex_day * 1000).toISOString().slice(0, 10), d.amount, d.pay_day && new Date(d.pay_day * 1000).toISOString().slice(0, 10), !!d.declared]),
			[
				['2025-12-18', 0.0159, null, false],
				['2026-03-26', 0.0159, '2026-05-13', false],
				['2026-12-10', 0.012, '2027-01-20', true]
			]
		);
		assert.deepEqual(e.earnings.map((x) => [x.day, x.from]), [[day(2026, 6, 25), 'rns']], 'one E for the day, not two');
	});

	it("declarations: matched by ex-date, or (DEC's state none) by a record date up to 6 days on; another currency's amount is not used", () => {
		const divs = [{ ex_day: day(2026, 5, 29), amount: 0.29, paid: null, pay_day: null }];
		const dec = [{ amount: 0.29, currency: 'USD', ex_date: null, record_date: '2026-05-29', pay_date: '2026-06-30' }, { amount: 0.29, currency: 'USD', ex_date: null, record_date: '2026-08-28', pay_date: '2026-09-30' }];
		const usd = with_declarations(divs, dec, 'USD');
		assert.deepEqual(usd.map((d) => [d.ex_day, d.amount, d.pay_day, !!d.declared]), [[day(2026, 5, 29), 0.29, day(2026, 6, 30), false], [day(2026, 8, 27), 0.29, day(2026, 9, 30), true]]);
		assert.equal(with_declarations(divs, dec, 'GBP')[1].amount, null, 'LSE:DEC is in pounds: the cents are not its amount');
	});

	it('an Investegate failure is kept; a pause (429) is tried again next time', async () => {
		const { db, sid } = await seit_db();
		const fail = async () => {
			throw Object.assign(new Error('investegate.co.uk is paused'), { status: 429, paused: true });
		};
		await refresh_rns(db, symbol_by_id(db, sid), { list: fail, wait: true, sleep_ms: 0 });
		assert.equal(db.prepare('SELECT COUNT(*) n FROM rns_fetches').get().n, 0);
	});
});

describe('notes', () => {
	it('kept per symbol; an empty one is removed', async () => {
		const db = await memory_db();
		const sid = ensure_symbol(db, 'LSE:SEIT');
		assert.equal(note_of(db, sid), null);
		assert.equal(save_note(db, sid, '1.58*4=6.32', 1000).text, '1.58*4=6.32');
		assert.equal(save_note(db, sid, 'wind down: watch the tender\r\nprice', 2000).text, 'wind down: watch the tender\nprice');
		assert.equal(save_note(db, sid, '   '), null);
		assert.equal(note_of(db, sid), null);
	});
});

describe('sorting saved announcements again', () => {
	it("one sorted wrongly before (a webinar as results) is put right, and what was read from it as that is cleared", async () => {
		const db = await memory_db();
		db.prepare("INSERT INTO announcements (code, id, time, headline, url, provider, kind, parsed) VALUES ('THX', '1', 1, 'Investor Webinar to discuss Q3 2026 Results', 'u', 'RNS', 'results', '{\"day\":\"2026-11-06\"}'), ('THX', '2', 1, 'Q2 & H1 2026 FINANCIAL & OPERATING RESULTS', 'u', 'RNS', 'results', '{\"day\":\"2026-08-11\"}')").run();
		assert.equal(sort_again(db), 1);
		assert.deepEqual(db.prepare('SELECT id, kind, parsed FROM announcements ORDER BY id').all(), [
			{ id: '1', kind: 'other', parsed: null },
			{ id: '2', kind: 'results', parsed: '{"day":"2026-08-11"}' }
		]);
		assert.equal(sort_again(db), 0, 'again: nothing to change');
	});
});
