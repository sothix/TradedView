import db from '$lib/server/db';
import { api, body_of, bad, int, not_found } from '$lib/server/api';
import { drawings_of, save_drawing, delete_drawing } from '$lib/server/drawings';
import { symbol_by_id } from '$lib/server/symbols';
import { send_live } from '$lib/server/live';

export const GET = api(({ url }) => ({ drawings: drawings_of(db, int(url.searchParams.get('symbol_id'), 'symbol_id')) }));

/** { action: 'save', symbol_id, drawing } | { action: 'delete', id } */
export const POST = api(async ({ request }) => {
	const b = await body_of(request);
	if (b.action === 'save') {
		const symbol_id = int(b.symbol_id, 'symbol_id');
		if (!symbol_by_id(db, symbol_id)) throw not_found('No such symbol');
		const drawing = save_drawing(db, symbol_id, b.drawing);
		send_live({ type: 'changed', what: 'drawings', symbol_id });
		return { drawing };
	}
	if (b.action === 'delete') {
		delete_drawing(db, String(b.id || ''));
		send_live({ type: 'changed', what: 'drawings' });
		return { ok: true };
	}
	throw bad(`Unknown action ${b.action}`);
});
