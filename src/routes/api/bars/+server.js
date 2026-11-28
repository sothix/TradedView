import db from '$lib/server/db';
import { api, not_found } from '$lib/server/api';
import { symbol_by_tv, symbol_by_id } from '$lib/server/symbols';
import { get_bars, dividends_of, splits_of } from '$lib/server/bars';
import { drawings_of } from '$lib/server/drawings';
import { position_of } from '$lib/server/holdings';

/** The chart's data for a symbol: bars (with more to come?), dividends, splits, drawings, the IBKR position. */
export const GET = api(async ({ url }) => {
	const q = url.searchParams;
	const sym = q.get('id') ? symbol_by_id(db, Number(q.get('id'))) : symbol_by_tv(db, q.get('symbol') || '');
	if (!sym) throw not_found(`No symbol ${q.get('symbol') || q.get('id')}`);
	const tf = q.get('tf') || '1D';
	const before = q.get('before') ? Number(q.get('before')) : undefined;
	const limit = q.get('limit') ? Number(q.get('limit')) : undefined;
	const r = await get_bars(db, symbol_by_id(db, sym.id), tf, { before, limit });
	const first_page = !before;
	return {
		symbol: { id: sym.id, tv_symbol: sym.tv_symbol, exchange: sym.exchange, ticker: sym.ticker, name: sym.name, currency: sym.currency, sec_type: sym.sec_type, source: sym.source, status: sym.status },
		tf,
		bars: r.bars,
		more: r.more,
		stale: r.stale || '',
		updating: !!r.updating,
		...(first_page ? { dividends: dividends_of(db, sym.id), splits: splits_of(db, sym.id), drawings: drawings_of(db, sym.id), position: position_of(db, sym.id) } : {})
	};
});
