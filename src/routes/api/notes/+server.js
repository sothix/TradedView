import db from '$lib/server/db';
import { api, body_of, not_found, int } from '$lib/server/api';
import { symbol_by_id } from '$lib/server/symbols';
import { save_note } from '$lib/server/notes';

/** { symbol_id, text }: the user's note on a symbol (empty: removed). */
export const POST = api(async ({ request }) => {
	const b = await body_of(request);
	const id = int(b.symbol_id, 'symbol_id');
	if (!symbol_by_id(db, id)) throw not_found(`No symbol ${id}`);
	return { note: save_note(db, id, String(b.text ?? '')) };
});
