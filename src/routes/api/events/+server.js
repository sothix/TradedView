import db from '$lib/server/db';
import { api, not_found } from '$lib/server/api';
import { symbol_by_id } from '$lib/server/symbols';
import { events_of, refresh_events } from '$lib/server/events';
import { fundamentals_of, refresh_fundamentals, dividend_stats } from '$lib/server/fundamentals';
import { refresh_rns, rns_of } from '$lib/server/rns';
import { note_of } from '$lib/server/notes';
import { send_live } from '$lib/server/live';

/**
 * A symbol's dividends, earnings and splits (the chart's D / E / S markers), and its details panel: key stats,
 * EPS, dividend figures, income statement, London announcements (News) and the user's note. Yahoo is asked again
 * at most every 12 hours (dates) / a day (the rest), Investegate every 6 hours: its first page is waited for, the
 * rest comes after (the page is told: live "changed events").
 */
export const GET = api(async ({ url }) => {
	const sym = symbol_by_id(db, Number(url.searchParams.get('id')));
	if (!sym) throw not_found(`No symbol ${url.searchParams.get('id')}`);
	await Promise.all([
		refresh_events(db, sym),
		refresh_fundamentals(db, sym),
		refresh_rns(db, sym, { on_more: () => send_live({ type: 'changed', what: 'events', symbol_id: sym.id }) }).catch(() => null)
	]);
	const events = events_of(db, sym.id);
	const fundamentals = fundamentals_of(db, sym.id);
	return {
		symbol_id: sym.id,
		...events,
		fundamentals,
		dividend_stats: dividend_stats(events.dividends, Math.floor(Date.now() / 1000), fundamentals?.dividend_rate ?? null),
		news: rns_of(db, sym),
		note: note_of(db, sym.id)
	};
});
