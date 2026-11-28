// @ts-nocheck
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { price_decimals } from '../src/lib/chart/format.js';

describe('how many decimals a price needs', () => {
	it('dollars with Yahoo single-precision noise need 2 (355.579987 is 355.58)', () => {
		assert.equal(price_decimals([355.579987, 358.540009, 351.230011, 12.3, 1234.5]), 2);
	});

	it('London pence in pounds need 4 (30.75p = 0.3075), a few need 3', () => {
		assert.equal(price_decimals([0.3075, 0.31, 0.2995]), 4);
		assert.equal(price_decimals([16.565, 28.9, 17.2]), 3);
	});

	it('small prices keep what they have, up to 6; nothing to go by is 2', () => {
		assert.equal(price_decimals([0.002345, 0.0024]), 6);
		assert.equal(price_decimals([]), 2);
	});
});
