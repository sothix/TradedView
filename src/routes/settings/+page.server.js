import { fail, redirect } from '@sveltejs/kit';
import db from '$lib/server/db';
import { get_settings, save_alert_settings, set_telegram_enabled, save_time_zone, change_password, symbol_counts } from '$lib/server/settings_page';
import { telegram_status, save_telegram, find_chat_id, send_telegram } from '$lib/server/telegram';
import { gmail_status, save_gmail_client, disconnect_gmail, gmail_auth_url, gmail_redirect_uri, send_gmail } from '$lib/server/gmail';
import { ibkr_status } from '$lib/server/ibkr';
import { backup_status } from '$lib/server/backup';
import { claude_status, save_claude, test_claude, figures_todo, FIGURES_COST_EACH } from '$lib/server/rns_reader';
import { read_soon, read_figures_soon, watched } from '$lib/server/rns';
import { IBKR } from '$lib/server/config';
import { SESSION_COOKIE, SESSION_DAYS, create_session } from '$lib/server/auth';

/** @param {any} e */
const failed = (e) => fail(e?.status || 500, { error: String(e?.message || e) });

export function load({ url }) {
	const s = get_settings(db);
	return {
		settings: { time_zone: s.time_zone, alert_channels: s.alert_channels, email_enabled: s.email_enabled, alert_email_to: s.alert_email_to },
		telegram: telegram_status(db),
		gmail: { ...gmail_status(db), redirect_uri: gmail_redirect_uri(url.origin) },
		ibkr: { ...ibkr_status(), host: IBKR.host, port: IBKR.port, client_id: IBKR.client_id, enabled: IBKR.enabled },
		symbols: symbol_counts(db),
		backup: backup_status(db),
		claude: claude_status(db),
		// the watched tickers' results of the last 12 months Claude hasn't taken the figures from (read on "Read them" only)
		figures: (() => {
			const n = figures_todo(db, watched(db).map((w) => w.code), { days: 365 }).length;
			return { todo: n, cost: Math.round(n * FIGURES_COST_EACH * 100) / 100 };
		})(),
		gmail_result: url.searchParams.get('gmail') || ''
	};
}

export const actions = {
	alerts: async ({ request }) => {
		const f = await request.formData();
		try {
			save_alert_settings(db, { email_enabled: f.get('email_enabled') === 'on', alert_email_to: String(f.get('alert_email_to') || ''), default_email: f.get('default_email') === 'on', default_telegram: f.get('default_telegram') === 'on' });
			return { saved: 'alerts' };
		} catch (e) {
			return failed(e);
		}
	},

	telegram: async ({ request }) => {
		const f = await request.formData();
		try {
			save_telegram(db, { token: String(f.get('token') || ''), chat_id: String(f.get('chat_id') || '') });
			set_telegram_enabled(db, f.get('enabled') === 'on');
			return { saved: 'telegram' };
		} catch (e) {
			return failed(e);
		}
	},

	find_chat_id: async () => {
		try {
			const chat_id = await find_chat_id(db);
			save_telegram(db, { chat_id });
			return { saved: 'telegram', note: `Chat id found: ${chat_id}` };
		} catch (e) {
			return failed(e);
		}
	},

	test_telegram: async () => {
		try {
			const r = await send_telegram(db, '✅ TradedView: Telegram alerts work.');
			if (r !== 'sent') return fail(400, { error: r === 'off' ? 'Telegram is switched off - nothing was sent' : 'Telegram is not set up' });
			return { saved: 'telegram', note: 'Sent - look in Telegram' };
		} catch (e) {
			return failed(e);
		}
	},

	gmail_client: async ({ request }) => {
		const f = await request.formData();
		try {
			save_gmail_client(db, { client_id: String(f.get('client_id') || ''), client_secret: String(f.get('client_secret') || '') });
			return { saved: 'gmail' };
		} catch (e) {
			return failed(e);
		}
	},

	gmail_connect: async ({ url }) => {
		const go = gmail_auth_url(db, gmail_redirect_uri(url.origin));
		if (!go) return fail(400, { error: 'Put in the Google client id and secret first' });
		redirect(303, go);
	},

	gmail_disconnect: async () => {
		disconnect_gmail(db);
		return { saved: 'gmail' };
	},

	test_email: async () => {
		try {
			const r = await send_gmail(db, { subject: 'TradedView: test', text: '✅ E-mail alerts work.\n\n- TradedView' });
			if (r !== 'sent') return fail(400, { error: r === 'off' ? 'E-mail alerts are switched off - nothing was sent' : 'Gmail is not connected, or there is no address to send to' });
			return { saved: 'gmail', note: 'Sent - look in your inbox' };
		} catch (e) {
			return failed(e);
		}
	},

	claude: async ({ request }) => {
		const f = await request.formData();
		try {
			save_claude(db, { key: String(f.get('key') || ''), enabled: f.get('enabled') === 'on' });
			// on: the Holdings' last 90 days are read now (a round at a time, in the background)
			if (claude_status(db).enabled) read_soon(db);
			return { saved: 'claude' };
		} catch (e) {
			return failed(e);
		}
	},

	// the watched stocks' results of the last 12 months, read for their figures (each costs money: only on the button)
	read_figures: async () => {
		if (!claude_status(db).enabled) return fail(400, { error: 'Claude is off - turn it on first' });
		read_figures_soon(db, watched(db).map((w) => w.code), { days: 365 });
		return { saved: 'claude', note: 'Claude is reading them - the Financials pages fill in as it goes' };
	},
	test_claude: async () => {
		try {
			const r = await test_claude(db);
			return { saved: 'claude', note: `Claude answered "${r.reply}" (${r.model})` };
		} catch (/** @type {any} */ e) {
			return fail(e?.status === 401 ? 400 : e?.status || 500, { error: e?.status === 401 ? 'The Anthropic API key was refused' : String(e?.message || e) });
		}
	},

	time_zone: async ({ request }) => {
		const f = await request.formData();
		try {
			save_time_zone(db, String(f.get('time_zone') || ''));
			return { saved: 'time_zone' };
		} catch (e) {
			return failed(e);
		}
	},

	password: async (event) => {
		const f = await event.request.formData();
		try {
			change_password(db, String(f.get('current') || ''), String(f.get('password') || ''), String(f.get('again') || ''));
		} catch (e) {
			return failed(e);
		}
		// every browser was signed out: this one carries on
		const token = create_session(db, { user_agent: event.request.headers.get('user-agent') || '' });
		event.cookies.set(SESSION_COOKIE, token, { path: '/', httpOnly: true, sameSite: 'lax', secure: event.url.protocol === 'https:', maxAge: SESSION_DAYS * 86400 });
		return { saved: 'password', note: 'Password changed. Other browsers have to sign in again.' };
	}
};
