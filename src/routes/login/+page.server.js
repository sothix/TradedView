import { fail, redirect } from '@sveltejs/kit';
import db from '$lib/server/db';
import {
	SESSION_COOKIE,
	SESSION_DAYS,
	check_password,
	clear_failed_logins,
	create_session,
	end_session,
	has_password,
	login_allowed,
	note_failed_login,
	password_problem,
	set_password
} from '$lib/server/auth';
import { is_dev, is_loopback } from '$lib/server/is_dev';

/** @param {import('@sveltejs/kit').RequestEvent} event */
function address_of(event) {
	try {
		return event.getClientAddress();
	} catch {
		return '';
	}
}

/** Only `npm run dev`, from this computer, before there is a password (auth.js). @param {import('@sveltejs/kit').RequestEvent} event */
const may_set_first = (event) => is_dev && is_loopback(address_of(event)) && !has_password(db);

/** Back to where they were going - only somewhere in this app. @param {string | null} next */
const safe_next = (next) => (next && next.startsWith('/') && !/^\/[\/\\]/.test(next) && !next.includes('\\') && !next.startsWith('/login') ? next : '/');

/** @param {import('@sveltejs/kit').RequestEvent} event */
function sign_in(event) {
	const token = create_session(db, { user_agent: event.request.headers.get('user-agent') || '', address: address_of(event) });
	event.cookies.set(SESSION_COOKIE, token, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: event.url.protocol === 'https:',
		maxAge: SESSION_DAYS * 24 * 60 * 60
	});
}

export function load(event) {
	if (event.locals.signed_in && event.locals.session_id) redirect(303, safe_next(event.url.searchParams.get('next')));
	return { has_password: has_password(db), may_set_first: may_set_first(event) };
}

export const actions = {
	login: async (event) => {
		const address = address_of(event);
		if (!login_allowed(address)) return fail(429, { error: 'Too many wrong passwords. Wait 15 minutes and try again.' });
		const form = await event.request.formData();
		const password = String(form.get('password') || '');
		if (!has_password(db)) return fail(400, { error: 'No password has been set yet.' });
		if (!check_password(db, password)) {
			note_failed_login(address);
			return fail(400, { error: 'That password is not right.' });
		}
		clear_failed_logins(address);
		sign_in(event);
		redirect(303, safe_next(String(form.get('next') || '')));
	},

	set_first: async (event) => {
		if (!may_set_first(event)) return fail(403, { error: 'The password is set on the server: npm run set-password' });
		const form = await event.request.formData();
		const password = String(form.get('password') || '');
		const again = String(form.get('again') || '');
		const problem = password_problem(password);
		if (problem) return fail(400, { error: problem });
		if (password !== again) return fail(400, { error: 'The two passwords are not the same.' });
		set_password(db, password);
		sign_in(event);
		redirect(303, '/');
	},

	logout: async (event) => {
		end_session(db, event.cookies.get(SESSION_COOKIE) || '');
		event.cookies.delete(SESSION_COOKIE, { path: '/' });
		redirect(303, '/login');
	}
};
