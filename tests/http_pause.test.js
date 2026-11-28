// @ts-nocheck
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { get, set_fetcher, set_clock, paused_sites, on_pause_change, site_of } from '../src/lib/server/sources/http.js';

describe('a site that says too many requests is left alone', () => {
	it('5 minutes, then twice as long each time (up to an hour), back to 5 once it works; asked nothing meanwhile', async () => {
		let now = Date.UTC(2026, 10, 24, 12);
		set_clock(() => now);
		let status = 429;
		let asked = 0;
		set_fetcher(async () => (asked++, new Response('{"ok":1}', { status })));
		const told = [];
		on_pause_change((p) => told.push(p.length));
		const url = 'https://query1.finance.yahoo.com/v7/finance/spark?symbols=DEC';

		await assert.rejects(get(url, { retry_ms: 0 }), (e) => e.status === 429 && !e.paused);
		assert.equal(asked, 2, 'asked, and once more');
		assert.deepEqual(paused_sites().map((p) => [p.site, (p.until - now) / 60_000]), [['yahoo.com', 5]]);

		await assert.rejects(get('https://fc.yahoo.com', { raw: true, retry_ms: 0 }), (e) => e.paused, 'every Yahoo address is paused');
		assert.equal(asked, 2, 'not asked while paused');

		now += 5 * 60_000;
		await assert.rejects(get(url, { retry_ms: 0 }), (e) => e.status === 429);
		assert.equal((paused_sites()[0].until - now) / 60_000, 10, 'refused again: 10 minutes');
		for (const minutes of [20, 40, 60, 60]) {
			now = paused_sites()[0].until;
			await assert.rejects(get(url, { retry_ms: 0 }));
			assert.equal((paused_sites()[0].until - now) / 60_000, minutes);
		}

		now = paused_sites()[0].until;
		status = 200;
		assert.deepEqual(await get(url, { retry_ms: 0 }), { ok: 1 });
		assert.deepEqual(paused_sites(), [], 'working again');
		status = 429;
		await assert.rejects(get(url, { retry_ms: 0 }));
		assert.equal((paused_sites()[0].until - now) / 60_000, 5, 'back to 5 minutes');
		assert.ok(told.length >= 7 && told.includes(0), 'the status bar is told');
	});

	it('another site is not paused by Yahoo; a plain error is no pause', async () => {
		set_fetcher(async () => new Response('nope', { status: 500 }));
		await assert.rejects(get('https://iss.moex.com/iss/x.json', { retry_ms: 0 }), (e) => e.status === 500 && !e.paused);
		assert.equal(paused_sites().some((p) => p.site === 'iss.moex.com'), false);
		assert.equal(site_of('https://query2.finance.yahoo.com/x'), 'yahoo.com');
	});
});
