// @ts-nocheck
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parse_ibkr_bars, contract_of, ibkr_duration } from '../src/lib/server/ibkr.js';

describe('IBKR', () => {
	it('is read-only: no order call anywhere in the app (readme_ai.md rule 10)', () => {
		const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
		for (const f of walk(new URL('../src', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')).filter((f) => /\.(js|svelte)$/.test(f))) {
			const text = fs.readFileSync(f, 'utf8');
			assert.doesNotMatch(text, /\b(placeOrder|placeNewOrder|modifyOrder|cancelOrder|cancelAllOrders|exerciseOptions|getNextValidOrderId)\s*\(/, f);
		}
	});

	it('daily bars: YYYYMMDD at 00:00 UTC; pence divided by the magnifier', () => {
		const bars = parse_ibkr_bars([{ time: '20261124', open: 968, high: 975, low: 960, close: 970, volume: 5000 }, { time: '20261125', open: null }], '1D', 100);
		assert.deepEqual(bars, [{ t: Date.UTC(2026, 10, 24) / 1000, o: 9.68, h: 9.75, l: 9.6, c: 9.7, v: 5000 }]);
	});

	it('intraday bars: epoch seconds; a bond has no volume (-1)', () => {
		assert.deepEqual(parse_ibkr_bars([{ time: '1795545000', open: 98.5, high: 98.6, low: 98.4, close: 98.55, volume: -1 }], '1h'), [{ t: 1795545000, o: 98.5, h: 98.6, l: 98.4, c: 98.55, v: 0 }]);
	});

	it('the contract: a bond by its id, a stock from its hint', () => {
		assert.deepEqual(contract_of({ ibkr_con_id: 734698176, sec_type: 'bond' }), { conId: 734698176, exchange: 'SMART', secType: 'BOND' });
		assert.deepEqual(contract_of({ ibkr_contract: JSON.stringify({ symbol: 'DEC', sec_type: 'STK', exchange: 'SMART', primary_exchange: 'LSE', currency: 'GBP' }) }), { symbol: 'DEC', secType: 'STK', exchange: 'SMART', primaryExch: 'LSE', currency: 'GBP' });
		assert.equal(contract_of({}), null);
	});
});

describe("how much of IBKR's history is asked for", () => {
	const now = Date.UTC(2026, 10, 25, 12);
	const day = (y, m, d) => Date.UTC(y, m - 1, d) / 1000;
	it("the first time all of it (a bond's 3 years); afterwards only the days since the last bar (3 years took a minute)", () => {
		assert.equal(ibkr_duration('20 Y', true, 0, now), '3 Y');
		assert.equal(ibkr_duration('20 Y', false, 0, now), '20 Y');
		assert.equal(ibkr_duration('20 Y', true, day(2026, 11, 14), now), '13 D');
		assert.equal(ibkr_duration('1 Y', false, day(2026, 11, 25), now), '7 D', 'at least a week (2 D came back "no data")');
		assert.equal(ibkr_duration('20 Y', true, day(2024, 1, 1), now), '3 Y', 'over a year since: all of it again');
	});
});
