// @ts-check
/** @typedef {InstanceType<typeof import('better-sqlite3')>} Db */
/**
 * E-mail alerts through Gmail: plain HTTPS to Google (no SDK), the login kept
 * in `options` ('gmail') - but asking only to SEND (scope gmail.send), as alerts need nothing else.
 *
 * Connecting: Settings > E-mail - the Google OAuth client's id and secret (Google Cloud console, a "Web
 * application" client with this app's /settings/gmail/callback as its redirect address), then Connect Gmail.
 */
import crypto from 'node:crypto';
import { get_option, set_option, get_setting } from './settings.js';

export const SCOPES = ['https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/userinfo.email'];

const g = /** @type {any} */ (globalThis);
/** @type {(url: string, init?: RequestInit) => Promise<Response>} */
let fetcher = (url, init) => {
	if (process.env.NODE_TEST_CONTEXT) return Promise.reject(new Error('no network in tests'));
	return g.fetch(url, init);
};
/** tests @param {any} f */
export const set_gmail_fetcher = (f) => (fetcher = f);

/** @param {Db} db @returns {{ client_id: string, client_secret: string, refresh_token: string, address: string }} */
export function gmail_config(db) {
	const c = get_option(db, 'gmail', {});
	return { client_id: String(c.client_id || ''), client_secret: String(c.client_secret || ''), refresh_token: String(c.refresh_token || ''), address: String(c.address || '') };
}

/** What a page may see (no secrets). @param {Db} db */
export function gmail_status(db) {
	const c = gmail_config(db);
	return { has_client: !!(c.client_id && c.client_secret), connected: !!c.refresh_token, address: c.address, enabled: !!get_setting(db, 'email_enabled'), to: get_setting(db, 'alert_email_to') };
}

/** @param {Db} db @param {{ client_id?: string, client_secret?: string }} patch ('' secret = keep it) */
export function save_gmail_client(db, patch) {
	const c = gmail_config(db);
	const client_id = patch.client_id !== undefined ? String(patch.client_id).trim() : c.client_id;
	const client_secret = patch.client_secret ? String(patch.client_secret).trim() : c.client_secret;
	// a different client: the old login doesn't belong to it
	const same = client_id === c.client_id;
	set_option(db, 'gmail', { client_id, client_secret, refresh_token: same ? c.refresh_token : '', address: same ? c.address : '' });
}

/** @param {Db} db */
export function disconnect_gmail(db) {
	const c = gmail_config(db);
	set_option(db, 'gmail', { ...c, refresh_token: '', address: '' });
}

/** where Google sends the sign-in back @param {string} origin */
export const gmail_redirect_uri = (origin) => `${origin}/settings/gmail/callback`;

const states = /** @type {Map<string, number>} */ (g.__tdv_gmail_states || (g.__tdv_gmail_states = new Map()));

/** Google's sign-in page. @param {Db} db @param {string} redirect_uri */
export function gmail_auth_url(db, redirect_uri) {
	const c = gmail_config(db);
	if (!c.client_id) return null;
	const state = crypto.randomBytes(16).toString('hex');
	states.set(state, Date.now());
	const q = new URLSearchParams({ client_id: c.client_id, redirect_uri, response_type: 'code', scope: SCOPES.join(' '), access_type: 'offline', prompt: 'consent', state });
	return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

/** was this sign-in started here, in the last 15 minutes? (used once) @param {string | null} state */
export function take_gmail_state(state) {
	const at = state ? states.get(state) : undefined;
	if (state) states.delete(state);
	return !!at && Date.now() - at < 15 * 60_000;
}

/** After the sign-in: the code becomes a refresh token, kept. @param {Db} db @param {string} code @param {string} redirect_uri */
export async function finish_gmail_connect(db, code, redirect_uri) {
	const c = gmail_config(db);
	const res = await fetcher('https://oauth2.googleapis.com/token', {
		method: 'POST',
		body: new URLSearchParams({ code, client_id: c.client_id, client_secret: c.client_secret, redirect_uri, grant_type: 'authorization_code' })
	});
	const t = await res.json();
	if (!t.refresh_token) throw new Error(t.error_description || t.error || 'Google did not return a login');
	let address = '';
	try {
		const who = await (await fetcher('https://www.googleapis.com/oauth2/v2/userinfo', { headers: { authorization: `Bearer ${t.access_token}` } })).json();
		address = String(who.email || '');
	} catch {
		address = '';
	}
	set_option(db, 'gmail', { ...c, refresh_token: t.refresh_token, address });
}

/** @type {{ token: string, expires: number, key: string } | null} */
let cached = null;

/** @param {Db} db */
async function access_token(db) {
	const c = gmail_config(db);
	if (!c.refresh_token) throw new Error('Gmail is not connected (Settings > E-mail)');
	if (cached && cached.key === c.refresh_token && cached.expires > Date.now() + 60_000) return cached.token;
	const res = await fetcher('https://oauth2.googleapis.com/token', {
		method: 'POST',
		body: new URLSearchParams({ client_id: c.client_id, client_secret: c.client_secret, refresh_token: c.refresh_token, grant_type: 'refresh_token' }),
		signal: AbortSignal.timeout(30_000)
	});
	const t = await res.json().catch(() => ({}));
	if (!t.access_token) throw new Error(`Gmail login failed: ${t.error_description || t.error || res.status} - reconnect in Settings > E-mail`);
	cached = { token: t.access_token, expires: Date.now() + (t.expires_in || 3600) * 1000, key: c.refresh_token };
	return cached.token;
}

/** A header word in UTF-8 (=?UTF-8?B?...?=) when it isn't plain ASCII. @param {string} s */
const header_word = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);

/**
 * The e-mail as Gmail wants it (pure - tested): base64url of a plain MIME message.
 * @param {{ to: string, subject: string, text: string }} m
 */
export function build_mime(m) {
	const lines = [
		`To: ${String(m.to).replace(/[\r\n]+/g, ' ')}`,
		`Subject: ${header_word(String(m.subject).replace(/[\r\n]+/g, ' '))}`,
		'MIME-Version: 1.0',
		'Content-Type: text/plain; charset=UTF-8',
		'Content-Transfer-Encoding: base64',
		'',
		Buffer.from(m.text, 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n')
	];
	return Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url');
}

/**
 * Sends an e-mail - only when e-mail alerts are on and Gmail is connected.
 * @param {Db} db @param {{ subject: string, text: string, to?: string }} m @returns {Promise<'sent' | 'off' | 'not set up'>}
 */
export async function send_gmail(db, m) {
	const s = gmail_status(db);
	if (!s.enabled) return 'off';
	const to = m.to || s.to || s.address;
	if (!s.connected || !to) return 'not set up';
	const token = await access_token(db);
	const res = await fetcher('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
		method: 'POST',
		headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
		body: JSON.stringify({ raw: build_mime({ to, subject: m.subject, text: m.text }) }),
		signal: AbortSignal.timeout(30_000)
	});
	if (!res.ok) throw new Error(`Gmail: ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`);
	return 'sent';
}
