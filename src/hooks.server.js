import db from '$lib/server/db';
import { SESSION_COOKIE, session_of } from '$lib/server/auth';
import { DEV_NO_LOGIN } from '$lib/server/config';
import { is_dev, is_loopback } from '$lib/server/is_dev';
import { start_services } from '$lib/server/services';
// these register their background work with services.js when loaded
import '$lib/server/ibkr';
import '$lib/server/quotes';
import '$lib/server/notify';
import '$lib/server/holdings';
import '$lib/server/backup';
import '$lib/server/rns';

/** Open without signing in: the login page itself. (Static files never reach this hook.) */
const OPEN = /^\/(login\/?$|favicon\.svg$|robots\.txt$)/;

/** @param {import('@sveltejs/kit').RequestEvent} event */
function address_of(event) {
	try {
		return event.getClientAddress();
	} catch {
		return '';
	}
}

/**
 * Every request: signed in, or only the login page. A page goes to /login (and back afterwards); an /api call
 * gets 401. SvelteKit's own CSRF check (vite.config.js) refuses form posts from another site before this runs.
 * @type {import('@sveltejs/kit').Handle}
 */
export async function handle({ event, resolve }) {
	const token = event.cookies.get(SESSION_COOKIE) || '';
	const session = token ? session_of(db, token) : null;
	event.locals.session_id = session?.id || '';
	// `npm run dev` with TDV_DEV_NO_LOGIN=1, from this computer only - never in the built app (is_dev.js)
	event.locals.signed_in = !!session || (is_dev && DEV_NO_LOGIN && is_loopback(address_of(event)));

	const path = event.url.pathname;
	if (!event.locals.signed_in && !OPEN.test(path)) {
		if (path.startsWith('/api/')) {
			return new Response(JSON.stringify({ error: 'Not signed in' }), { status: 401, headers: { 'content-type': 'application/json' } });
		}
		const next = path === '/' ? '' : `?next=${encodeURIComponent(path + event.url.search)}`;
		return new Response(null, { status: 303, headers: { location: `/login${next}` } });
	}

	const res = await resolve(event);
	res.headers.set('X-Frame-Options', 'DENY');
	res.headers.set('X-Content-Type-Options', 'nosniff');
	res.headers.set('Referrer-Policy', 'same-origin');
	return res;
}

/**
 * The server has started: the background work (IBKR connection, prices, alerts, backups) - once per server,
 * not again on a hot reload (services.js).
 * @type {import('@sveltejs/kit').ServerInit}
 */
export async function init() {
	start_services(db);
}
