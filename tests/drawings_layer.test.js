// @ts-nocheck
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { stack_labels, x_at } from '../src/lib/chart/drawings_layer.js';
import { bar_index_at } from '../src/lib/chart/time_map.js';

const day = (y, m, d) => Date.UTC(y, m - 1, d) / 1000;

describe('a line end between two bars', () => {
	// as lightweight-charts 5.3 does: whole bars 10 px apart, anything between two bars 0
	const ts = { logicalToCoordinate: (l) => (Number.isInteger(l) ? 100 + l * 10 : 0) };
	it('a whole bar is where the chart says; between two, in proportion (a weekly chart, the future)', () => {
		assert.equal(x_at(ts, 3), 130);
		assert.equal(x_at(ts, 3.25), 132.5);
		assert.equal(x_at(ts, -2.5), 75, 'before the first bar');
	});

	it('no chart data: none', () => {
		assert.equal(x_at({ logicalToCoordinate: () => null }, 1.5), null);
	});
});

describe('horizontal line texts', () => {
	it('each sits just above its line', () => {
		assert.deepEqual(stack_labels([100, 200]), [97, 197]);
	});

	it('a line on another (Average Cost on a Bought line) has its text above the other', () => {
		assert.deepEqual(stack_labels([250, 250]), [247, 233]);
		assert.deepEqual(stack_labels([250, 252, 250]), [247, 233, 219], 'a third goes higher still');
	});

	it('lines far enough apart are left alone', () => {
		assert.deepEqual(stack_labels([250, 264]), [247, 261]);
	});
});

describe('the bar a buy day falls in (a hand on the line)', () => {
	// Thu 19, Fri 20, Mon 23 Nov 2026 daily bars, 00:00 UTC
	const daily = [day(2026, 11, 19), day(2026, 11, 20), day(2026, 11, 23)];
	it("a daily chart: that day's bar; a weekend day, the Friday; before the bars, none; after the last, none", () => {
		assert.equal(bar_index_at(daily, day(2026, 11, 20)), 1);
		assert.equal(bar_index_at(daily, day(2026, 11, 22)), 1);
		assert.equal(bar_index_at(daily, day(2026, 11, 18)), null);
		assert.equal(bar_index_at(daily, day(2026, 11, 23)), 2);
		assert.equal(bar_index_at(daily, day(2026, 11, 26)), null);
	});

	it('a weekly chart: the week it is in', () => {
		const weekly = [day(2026, 11, 9), day(2026, 11, 16), day(2026, 11, 23)];
		assert.equal(bar_index_at(weekly, day(2026, 11, 19)), 1);
		assert.equal(bar_index_at(weekly, day(2026, 11, 25)), 2);
		assert.equal(bar_index_at(weekly, day(2026, 12, 1)), null);
	});

	it("an hourly chart: the day's first bar (00:00 is before the market opens)", () => {
		const hourly = [
			day(2026, 11, 20) + 19 * 3600,
			day(2026, 11, 20) + 20 * 3600,
			day(2026, 11, 23) + 14 * 3600,
			day(2026, 11, 23) + 15 * 3600
		];
		assert.equal(bar_index_at(hourly, day(2026, 11, 23)), 2);
		assert.equal(bar_index_at(hourly, day(2026, 11, 20)), 0);
		assert.equal(bar_index_at(hourly, day(2026, 11, 21)), 1, 'a Saturday: the last bar before it');
	});
});
