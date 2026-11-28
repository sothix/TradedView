// @ts-check
/**
 * Minor currency units. Some exchanges quote in hundredths of the currency: London in pence (Yahoo "GBp",
 * TradingView / IBKR "GBX"), Johannesburg in cents ("ZAc"), Tel Aviv in agorot ("ILA"). The user wants pounds
 * (24 Nov 2026), so prices and dividends are divided by `div` when they come in and stored in the main
 * currency (readme_ai.md rule 13). Decided by the quote currency - never by how big a number looks.
 */

/** @type {Record<string, { currency: string, div: number }>} */
const MINOR = {
	GBp: { currency: 'GBP', div: 100 },
	GBX: { currency: 'GBP', div: 100 },
	ZAc: { currency: 'ZAR', div: 100 },
	ZAC: { currency: 'ZAR', div: 100 },
	ILA: { currency: 'ILS', div: 100 }
};

/**
 * @param {string | null | undefined} quote_currency as the source names it
 * @returns {{ currency: string, div: number }} the main currency and what to divide by
 */
export function main_currency(quote_currency) {
	const c = String(quote_currency || '');
	return MINOR[c] || { currency: c.toUpperCase(), div: 1 };
}
