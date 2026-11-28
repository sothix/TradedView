import db from '$lib/server/db';
import { api, body_of, bad } from '$lib/server/api';
import { news_feed, news_seen } from '$lib/server/rns';

/** The News tab: ?all=1 for every announcement of the watched tickers, else the important ones. */
export const GET = api(({ url }) => news_feed(db, { all: url.searchParams.get('all') === '1' }));

/** { action: 'seen' }: the tab was opened. */
export const POST = api(async ({ request }) => {
	const b = await body_of(request);
	if (b.action !== 'seen') throw bad('What?');
	news_seen(db);
	return { ok: true };
});
