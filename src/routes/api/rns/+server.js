import db from '$lib/server/db';
import { api, body_of, bad, not_found } from '$lib/server/api';
import { claude_status, read_announcement } from '$lib/server/rns_reader';
import { set_watch, read_soon, read_figures_soon, london_symbol, announcement_of } from '$lib/server/rns';

/**
 * { code, id }: Claude reads one announcement now (the News list's "Read with Claude"), any symbol's.
 * { action: 'watch', code, on }: the News card's tick box - Claude reads this ticker's announcements by itself.
 * { action: 'figures', code }: the Financials page's "Read them" - Claude reads the ticker's results announcements
 *   (the last 3 years) for their figures, in the background; the page is told as each one is.
 */
export const POST = api(async ({ request }) => {
	const b = await body_of(request);
	if (b.action === 'watch') {
		if (!/^[A-Z0-9.]{1,12}$/i.test(String(b.code || ''))) throw bad('Which ticker?');
		const watch = set_watch(db, String(b.code), !!b.on);
		if (watch.on && claude_status(db).enabled) read_soon(db);
		return { watch };
	}
	if (!claude_status(db).enabled) throw bad('Claude is off - Settings');
	if (b.action === 'figures') {
		const code = String(b.code || '').toUpperCase();
		if (!/^[A-Z0-9.]{1,12}$/.test(code)) throw bad('Which ticker?');
		const s = london_symbol(db, code);
		read_figures_soon(db, [code], { days: 3 * 365, names: s?.name ? { [code]: s.name } : {} });
		return { reading: true };
	}
	const a = announcement_of(db, String(b.code || ''), String(b.id || ''));
	if (!a) throw not_found('No such announcement');
	const sym = london_symbol(db, a.code);
	return { read: await read_announcement(db, a, { name: sym?.name }) };
});
