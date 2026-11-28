// @ts-check
/** @typedef {InstanceType<typeof import('better-sqlite3')>} Db */
/**
 * Where a fired alert goes beyond the app: e-mail (Gmail) and Telegram, each only when switched on in Settings.
 * Also tells the user when IB Gateway has been gone for 15 minutes (its daily restart takes less).
 * The alert engine is started here: every new price is checked (quotes.js -> alerts.js).
 */
import { send_gmail } from './gmail.js';
import { send_telegram } from './telegram.js';
import { check_alerts } from './alerts.js';
import { on_quotes } from './quotes.js';
import { on_ibkr_status } from './ibkr.js';
import { send_live } from './live.js';
import { get_setting } from './settings.js';
import { register_service } from './services.js';

/** @param {number} at @param {string} tz */
const when = (at, tz) => new Date(at).toLocaleString('en-AU', { timeZone: tz, dateStyle: 'medium', timeStyle: 'short' });

/** @type {import('./alerts.js').Sender} */
export async function send_alert(db, event, channels) {
	/** @type {Record<string, string>} */
	const sent = {};
	const text = `🔔 ${event.message}\n${event.tv_symbol} at ${event.price}\n${when(event.at, get_setting(db, 'time_zone'))}`;
	if (channels.email) {
		try {
			sent.email = await send_gmail(db, { subject: `Alert: ${event.message}`, text: `${text}\n\n- TradedView` });
		} catch (/** @type {any} */ e) {
			sent.email = `error: ${e.message}`;
		}
	}
	if (channels.telegram) {
		try {
			sent.telegram = await send_telegram(db, text);
		} catch (/** @type {any} */ e) {
			sent.telegram = `error: ${e.message}`;
		}
	}
	return sent;
}

const g = /** @type {any} */ (globalThis);

register_service('alerts', (db) => {
	if (g.__tdv_alerts_started) return;
	g.__tdv_alerts_started = true;
	on_quotes((quotes) => {
		try {
			check_alerts(db, quotes, { send: send_alert });
		} catch (e) {
			console.error('alerts:', e);
		}
	});
	/** @type {any} */
	let lost_timer = null;
	let was_connected = false;
	on_ibkr_status((s) => {
		send_live({ type: 'ibkr', status: s });
		if (s.state === 'connected') {
			was_connected = true;
			clearTimeout(lost_timer);
			lost_timer = null;
		} else if (was_connected && !lost_timer) {
			lost_timer = setTimeout(() => {
				const text = 'IB Gateway has been disconnected for 15 minutes - bond prices and IBKR alerts are waiting.';
				send_gmail(db, { subject: 'TradedView: IBKR disconnected', text }).catch(() => {});
				send_telegram(db, text).catch(() => {});
			}, 15 * 60_000);
			lost_timer.unref?.();
		}
	});
});
