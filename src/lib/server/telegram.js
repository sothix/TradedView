// @ts-check
/** @typedef {InstanceType<typeof import('better-sqlite3')>} Db */
/**
 * Telegram (a bot made with BotFather - the user has done it before). WRITTEN BUT OFF: nothing is sent unless
 * Settings has Telegram switched on (`telegram_enabled`) - the user, 24 Nov 2026: "write the telegram code but
 * leave it switched off for now in settings" (readme_ai.md rule 14). The bot's token and the chat id are in
 * `options` ('telegram'), never sent back to a page.
 */
import { get_option, set_option, get_setting } from './settings.js';

const g = /** @type {any} */ (globalThis);
/** @type {(url: string, init?: RequestInit) => Promise<Response>} */
let fetcher = (url, init) => {
	if (process.env.NODE_TEST_CONTEXT) return Promise.reject(new Error('no network in tests'));
	return g.fetch(url, init);
};
/** tests @param {any} f */
export const set_telegram_fetcher = (f) => (fetcher = f);

/** @param {Db} db @returns {{ token: string, chat_id: string }} */
export function telegram_config(db) {
	const c = get_option(db, 'telegram', {});
	return { token: String(c.token || ''), chat_id: String(c.chat_id || '') };
}

/** What a page may see: is it on, is a bot set, the chat id (not the token). @param {Db} db */
export function telegram_status(db) {
	const c = telegram_config(db);
	return { enabled: !!get_setting(db, 'telegram_enabled'), has_token: !!c.token, chat_id: c.chat_id };
}

/** @param {Db} db @param {{ token?: string, chat_id?: string }} patch ('' token = keep the one there) */
export function save_telegram(db, patch) {
	const c = telegram_config(db);
	const token = patch.token ? String(patch.token).trim() : c.token;
	if (token && !/^\d{5,}:[\w-]{20,}$/.test(token)) throw Object.assign(new Error("That doesn't look like a bot token (123456:ABC...)"), { status: 400 });
	const chat_id = patch.chat_id !== undefined ? String(patch.chat_id).trim() : c.chat_id;
	if (chat_id && !/^-?\d{3,}$/.test(chat_id)) throw Object.assign(new Error('A chat id is a number'), { status: 400 });
	set_option(db, 'telegram', { token, chat_id });
}

/** @param {string} token @param {string} method @param {any} [body] */
async function call(token, method, body) {
	const res = await fetcher(`https://api.telegram.org/bot${token}/${method}`, {
		method: body ? 'POST' : 'GET',
		headers: body ? { 'content-type': 'application/json' } : {},
		body: body ? JSON.stringify(body) : undefined,
		signal: AbortSignal.timeout(15000)
	});
	const j = await res.json().catch(() => ({}));
	if (!j.ok) throw new Error(`Telegram: ${j.description || res.status}`);
	return j.result;
}

/**
 * Sends a message - only when Telegram is switched on in Settings.
 * @param {Db} db @param {string} text @returns {Promise<'sent' | 'off' | 'not set up'>}
 */
export async function send_telegram(db, text) {
	if (!get_setting(db, 'telegram_enabled')) return 'off';
	const c = telegram_config(db);
	if (!c.token || !c.chat_id) return 'not set up';
	await call(c.token, 'sendMessage', { chat_id: c.chat_id, text: String(text).slice(0, 4000), disable_web_page_preview: true });
	return 'sent';
}

/**
 * The chat id: after the user has sent their bot a message, it's in the bot's updates. (Reading, not sending -
 * allowed while Telegram is off.) @param {Db} db
 */
export async function find_chat_id(db) {
	const c = telegram_config(db);
	if (!c.token) throw Object.assign(new Error('Put the bot token in first'), { status: 400 });
	const updates = await call(c.token, 'getUpdates');
	const chat = [...(updates || [])].reverse().map((u) => u.message?.chat || u.channel_post?.chat).find(Boolean);
	if (!chat) throw Object.assign(new Error('No message yet: send your bot any message in Telegram, then try again'), { status: 404 });
	return String(chat.id);
}
