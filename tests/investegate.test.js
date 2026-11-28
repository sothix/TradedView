// @ts-nocheck
// The Investegate parsers, with short pieces of what it showed for SEIT and DEC on 24 Nov 2026.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parse_list, parse_body, parse_dividend, parse_results_date, kind_of, date_in, uk_time } from '../src/lib/server/sources/investegate.js';

const row = (when, provider, slug, id, headline) =>
	`<tr><td>${when}</td><td>${provider.toUpperCase()}</td><td><a href="https://www.investegate.co.uk/announcement/${provider}/sdcl-efficiency-income-trust--seit/${slug}/${id}">${headline}</a></td></tr>`;

describe('Investegate', () => {
	it('a company page: each announcement, its UK time as UTC (summer time and not), the provider', () => {
		const html = `<table>${row('21 Oct 2026 02:25 PM', 'rns', 'tr-1', 9834747, 'TR-1 Notification of Major Holdings')}${row('19 Mar 2026 04:05 PM', 'rns', 'interim-dividend-declaration', 9483159, 'Interim Dividend Declaration')}${row('29 Jul 2026 11:22 PM', 'gnw', 'notice-of-results', 9694550, 'Notice of Results &amp; Call')}<tr><td>no link</td></tr></table>`;
		const l = parse_list(html);
		assert.deepEqual(
			l.map((a) => [a.id, new Date(a.time * 1000).toISOString().slice(0, 16), a.provider, a.headline]),
			[
				['9834747', '2026-10-21T13:25', 'RNS', 'TR-1 Notification of Major Holdings'],
				['9483159', '2026-03-19T16:05', 'RNS', 'Interim Dividend Declaration'],
				['9694550', '2026-07-29T22:22', 'GNW', 'Notice of Results & Call']
			]
		);
		assert.equal(uk_time(2026, 0, 15, 12, 0), Date.UTC(2026, 0, 15, 12) / 1000, 'winter: UK = UTC');
	});

	it("an announcement's text starts after Investegate's AI summary", () => {
		const html = '<div>AI Summary blah 1.60 pence</div><p>Disclaimer*</p><p>SEIT is pleased to announce 1.59 pence per Ordinary Share.</p><p>This information is provided by RNS</p><footer>more</footer>';
		assert.equal(parse_body(html), 'SEIT is pleased to announce 1.59 pence per Ordinary Share.');
	});

	it("SEIT's declaration: 1.59p (in pounds), ex 26 Mar, register 27 Mar, paid 13 May", () => {
		const t =
			'SDCL Efficiency Income Trust plc is pleased to announce the third quarterly interim dividend in respect of the year ending 31 March 2026 of 1.59 pence per Ordinary Share. The shares will go ex-dividend on 26 March 2026 and the dividend will be paid on 13 May 2026 to shareholders on the register as at the close of business on 27 March 2026.';
		assert.deepEqual(parse_dividend(t), { amount: 0.0159, currency: 'GBP', ex_date: '2026-03-26', record_date: '2026-03-27', pay_date: '2026-05-13' });
	});

	it("DEC's declaration: 29 cents (the pence it also gives for sterling holders is not the amount); no ex-date stated", () => {
		const t =
			'Diversified Energy Company announced on February 26, 2026, a dividend in respect of the fourth quarter ended December 31, 2025, in the amount of 29 cents per share. The Company will pay the Q4 2025 Dividend on June 30, 2026, to those shareholders on the register on May 29, 2026. Shareholders who have elected to receive their dividends in GBP sterling will receive 21.567 pence per share.';
		assert.deepEqual(parse_dividend(t), { amount: 0.29, currency: 'USD', ex_date: null, record_date: '2026-05-29', pay_date: '2026-06-30' });
		assert.equal(parse_dividend('Director dealings: nothing else here'), null);
	});

	it('a notice of results: the day after "on", not the period end; a raised "th"; weekdays', () => {
		assert.equal(parse_results_date('SEIT will announce its results for the year ended 31 March 2026 on Thursday 25 June 2026.'), '2026-06-25');
		const dec = parse_body('<p>Disclaimer*</p><p>The Company plans to publish its results for the quarter ended June 30, 2026 (the "second quarter results") on Wednesday, August 5<sup>th</sup>, 2026, after the U.S. market close.</p>');
		assert.equal(parse_results_date(dec), '2026-08-05');
		assert.equal(parse_results_date('Results will follow in due course.'), null);
	});

	it('headlines: dividends, results notices, results - and what is none of those', () => {
		const k = (h) => kind_of(h);
		assert.deepEqual(
			['Interim Dividend Declaration', 'Dividend Declaration', 'Third Quarter Dividend Announcement', 'Q4 2025 Dividend Exchange Rate', 'Notice of Interim Results', 'Notice of Results', 'Results for the year ended 31 March 2026', 'Interim Results - 6 months ended 30 September 2025', 'Result of AGM', 'Results analysis from Kepler Trust Intelligence', 'Diversified Energy Results of the Court Meeting', 'TR-1 Notification of Major Holdings'].map(k),
			['dividend', 'dividend', 'dividend', 'other', 'results_notice', 'results_notice', 'results', 'results', 'other', 'other', 'other', 'other']
		);
		// THX (a gold miner): its own results count; a webinar about them, or drilling results, do not
		assert.deepEqual(
			['Q2 & H1 2026 FINANCIAL & OPERATING RESULTS', 'FIRST QUARTER 2026 FINANCIAL & OPERATING RESULTS', 'Investor Webinar to discuss Q3 2026 Results', 'HIGH-GRADE EXPLORATION RESULTS AT DOUTA PROJECT', 'Drilling Results from Segilola', 'Assay results confirm high grades'].map(k),
			['results', 'results', 'other', 'other', 'other', 'other']
		);
	});

	it('dates in the ways announcements write them', () => {
		assert.deepEqual(['26 March 2026', 'June 30, 2026', '1st Sept 2025', '30/06/2026', 'March 2026'].map(date_in), ['2026-03-26', '2026-06-30', '2025-09-01', '2026-06-30', null]);
	});
});
