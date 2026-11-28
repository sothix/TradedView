import db from '$lib/server/db';
import { api, body_of, bad, int, not_found } from '$lib/server/api';
import { search_symbols } from '$lib/server/search';
import { ensure_symbol, resolve_symbol, symbol_by_id, symbol_by_tv, update_symbol, list_symbols } from '$lib/server/symbols';
import * as yahoo from '$lib/server/sources/yahoo';

/** ?q= search; ?all=1 every symbol (the Fix symbols screen) */
export const GET = api(async ({ url }) => {
	if (url.searchParams.get('all')) return { symbols: list_symbols(db) };
	return { results: await search_symbols(db, url.searchParams.get('q') || '') };
});

/**
 * { action: 'add', tv_symbol, yahoo_symbol? }  a symbol picked from the search (checked with Yahoo)
 * { action: 'retry', id }                        check an unmatched symbol again
 * { action: 'set_yahoo', id, yahoo_symbol }      point a symbol at a Yahoo name by hand (Fix symbols)
 */
export const POST = api(async ({ request }) => {
	const b = await body_of(request);
	const deps = { yahoo_meta: yahoo.meta, yahoo_search: yahoo.search };
	if (b.action === 'add') {
		const tv = String(b.tv_symbol || '').toUpperCase();
		if (!/^[A-Z0-9_]+:[A-Z0-9.!/_-]+$/.test(tv)) throw bad('Not a symbol name (EXCHANGE:TICKER)');
		const id = ensure_symbol(db, tv);
		const row = symbol_by_id(db, id);
		if (b.yahoo_symbol && !row.yahoo_symbol && row.source === 'yahoo') update_symbol(db, id, { yahoo_symbol: String(b.yahoo_symbol) });
		if (row.status === 'new') await resolve_symbol(db, symbol_by_id(db, id), deps);
		return { symbol: symbol_by_id(db, id) };
	}
	if (b.action === 'retry') {
		const row = symbol_by_id(db, int(b.id, 'id'));
		if (!row) throw not_found('No such symbol');
		await resolve_symbol(db, row, deps);
		return { symbol: symbol_by_id(db, row.id) };
	}
	if (b.action === 'set_yahoo') {
		const row = symbol_by_id(db, int(b.id, 'id'));
		if (!row) throw not_found('No such symbol');
		const y = String(b.yahoo_symbol || '').trim().toUpperCase();
		if (!y) throw bad('Which Yahoo symbol?');
		const m = await yahoo.meta(y);
		if (!m) throw bad(`Yahoo has no ${y}`);
		update_symbol(db, row.id, { yahoo_symbol: y, quote_currency: m.quote_currency, name: row.name || m.name, status: 'ok', status_note: null, source: 'yahoo' });
		// the old source's bars are not this one's
		db.prepare('DELETE FROM bars WHERE symbol_id = ?').run(row.id);
		db.prepare('DELETE FROM bar_fetches WHERE symbol_id = ?').run(row.id);
		return { symbol: symbol_by_id(db, row.id) };
	}
	if (b.action === 'get') {
		const row = symbol_by_tv(db, String(b.tv_symbol || ''));
		if (!row) throw not_found('No such symbol');
		return { symbol: row };
	}
	throw bad(`Unknown action ${b.action}`);
});
