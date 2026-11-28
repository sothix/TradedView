import { error } from '@sveltejs/kit';
import db from '$lib/server/db';
import { symbol_by_tv } from '$lib/server/symbols';
import { fundamentals_of, refresh_fundamentals } from '$lib/server/fundamentals';
import { financials_of } from '$lib/server/rns';

/**
 * A symbol's Financials page (the user, 25 Nov 2026: "if claude is going to read the reports we could have a
 * financials page"): the figures Claude took from its results announcements (London-listed companies), and
 * Yahoo's income statement, balance sheet and cash flow. /financials/LSE%3ASEIT
 */
export async function load({ params }) {
	// "LSE%3ASEIT": decoded once more if it still is (a stray "%" is taken as it is, not a 500)
	const raw = params.symbol || '';
	let tv = raw;
	try {
		tv = decodeURIComponent(raw);
	} catch {
		tv = raw;
	}
	const sym = symbol_by_tv(db, tv);
	if (!sym) error(404, 'No such symbol');
	let yahoo = fundamentals_of(db, sym.id);
	// kept from before the whole statements were asked for (25 Nov 2026), or never asked: asked now
	if (!yahoo?.statements) {
		await refresh_fundamentals(db, sym, { force: !!yahoo });
		yahoo = fundamentals_of(db, sym.id);
	}
	return {
		symbol: { id: sym.id, tv_symbol: sym.tv_symbol, ticker: sym.ticker, name: sym.name, exchange: sym.exchange, currency: sym.currency },
		yahoo: yahoo ? { statements: yahoo.statements || null, financial_currency: yahoo.financial_currency || null, eps: yahoo.eps || [], fetched_at: yahoo.fetched_at } : null,
		rns: financials_of(db, sym)
	};
}
