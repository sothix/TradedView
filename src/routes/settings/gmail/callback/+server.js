import { redirect } from '@sveltejs/kit';
import db from '$lib/server/db';
import { take_gmail_state, finish_gmail_connect, gmail_redirect_uri } from '$lib/server/gmail';

/** Google sends the Gmail sign-in back here (Settings > E-mail > Connect Gmail). */
export async function GET({ url }) {
	if (!take_gmail_state(url.searchParams.get('state'))) redirect(303, '/settings?gmail=expired');
	const code = url.searchParams.get('code');
	if (!code) redirect(303, `/settings?gmail=${encodeURIComponent(url.searchParams.get('error') || 'cancelled')}`);
	let result = 'connected';
	try {
		await finish_gmail_connect(db, code, gmail_redirect_uri(url.origin));
	} catch (/** @type {any} */ e) {
		result = String(e?.message || e).slice(0, 120);
	}
	redirect(303, `/settings?gmail=${encodeURIComponent(result)}`);
}
