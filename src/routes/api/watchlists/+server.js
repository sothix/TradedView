import db from '$lib/server/db';
import { api, body_of, bad, int } from '$lib/server/api';
import { get_setting, set_setting } from '$lib/server/settings';
import {
	list_watchlists,
	watchlist_rows,
	add_to_watchlist,
	add_section,
	rename_section,
	remove_item,
	reorder,
	create_watchlist,
	rename_watchlist,
	delete_watchlist,
	set_flag,
	star_watchlist
} from '$lib/server/watchlists';
import { symbol_by_id } from '$lib/server/symbols';
import { poll_quotes } from '$lib/server/quotes';
import { holdings_from_ibkr } from '$lib/server/holdings';
import { is_connected } from '$lib/server/ibkr';

/** The lists, and the rows of one (the open one unless ?id=). */
export const GET = api(({ url }) => {
	const lists = list_watchlists(db);
	let id = Number(url.searchParams.get('id') || get_setting(db, 'active_watchlist_id'));
	if (!lists.some((l) => l.id === id)) id = lists[0]?.id || 0;
	return { lists, id, rows: id ? watchlist_rows(db, id) : [] };
});

/** Changes to the lists. { action, ... } -> the open list's rows again. */
export const POST = api(async ({ request }) => {
	const b = await body_of(request);
	let id = b.watchlist_id ? int(b.watchlist_id, 'watchlist_id') : 0;
	/** @type {any} */
	let extra = {};
	switch (b.action) {
		case 'open':
			set_setting(db, 'active_watchlist_id', id);
			// prices for the newly opened list straight away (in the background)
			poll_quotes(db, watchlist_rows(db, id).filter((r) => r.symbol_id && r.status === 'ok').map((r) => symbol_by_id(db, r.symbol_id))).catch(() => {});
			break;
		case 'add':
			extra = add_to_watchlist(db, id, String(b.tv_symbol || ''), { after_id: b.after_id ? int(b.after_id, 'after_id') : undefined });
			break;
		case 'add_section':
			extra = { id: add_section(db, id, b.title) };
			break;
		case 'rename_section':
			rename_section(db, int(b.item_id, 'item_id'), b.title);
			break;
		case 'remove':
			remove_item(db, int(b.item_id, 'item_id'));
			break;
		case 'reorder':
			reorder(db, id, (b.item_ids || []).map((/** @type {any} */ x) => int(x, 'item_ids')));
			break;
		case 'create':
			id = create_watchlist(db, b.name);
			set_setting(db, 'active_watchlist_id', id);
			break;
		case 'rename':
			rename_watchlist(db, id, b.name);
			break;
		case 'delete':
			delete_watchlist(db, id);
			id = list_watchlists(db)[0]?.id || 0;
			set_setting(db, 'active_watchlist_id', id);
			break;
		case 'flag':
			set_flag(db, int(b.symbol_id, 'symbol_id'), String(b.flag || ''));
			break;
		case 'star':
			star_watchlist(db, int(b.star_id, 'star_id'), !!b.on, b.at == null ? undefined : int(b.at, 'at'));
			break;
		case 'holdings': {
			if (!is_connected()) throw Object.assign(new Error('IB Gateway is not connected - Holdings come from the IBKR account'), { status: 503 });
			const h = await holdings_from_ibkr(db);
			id = h.id;
			set_setting(db, 'active_watchlist_id', id);
			extra = { holdings: h.count };
			break;
		}
		default:
			throw bad(`Unknown action ${b.action}`);
	}
	return { lists: list_watchlists(db), id, rows: id ? watchlist_rows(db, id) : [], ...extra };
});
