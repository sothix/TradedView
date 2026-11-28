import db from '$lib/server/db';
import { api, body_of, bad, int } from '$lib/server/api';
import { list_alerts, alert_log, save_alert, set_alert_active, delete_alert, mark_log_seen } from '$lib/server/alerts';
import { telegram_status } from '$lib/server/telegram';
import { gmail_status } from '$lib/server/gmail';
import { get_setting } from '$lib/server/settings';
import { send_live } from '$lib/server/live';

/** The alerts, the log, and whether e-mail / Telegram are on (for the dialog's ticks). */
export const GET = api(() => {
	const tg = telegram_status(db);
	const gm = gmail_status(db);
	return {
		alerts: list_alerts(db),
		log: alert_log(db),
		channels: {
			defaults: get_setting(db, 'alert_channels'),
			email: { on: gm.enabled && gm.connected, note: !gm.connected ? 'Gmail is not connected (Settings)' : !gm.enabled ? 'E-mail alerts are off (Settings)' : '' },
			telegram: { on: tg.enabled && tg.has_token && !!tg.chat_id, note: !tg.enabled ? 'Telegram is off (Settings)' : !tg.has_token || !tg.chat_id ? 'Telegram is not set up (Settings)' : '' }
		}
	};
});

/**
 * { action: 'save', symbol_id, alert }  new or changed (switched on afresh)
 * { action: 'active', id, on }          on / off
 * { action: 'delete', id }
 * { action: 'seen' }                    the log has been looked at
 */
export const POST = api(async ({ request }) => {
	const b = await body_of(request);
	if (b.action === 'save') {
		const alert = save_alert(db, int(b.symbol_id, 'symbol_id'), b.alert || {});
		send_live({ type: 'changed', what: 'alerts' });
		return { alert };
	}
	if (b.action === 'active') set_alert_active(db, String(b.id || ''), !!b.on);
	else if (b.action === 'delete') delete_alert(db, String(b.id || ''));
	else if (b.action === 'seen') mark_log_seen(db);
	else throw bad(`Unknown action ${b.action}`);
	send_live({ type: 'changed', what: 'alerts' });
	return { alerts: list_alerts(db) };
});
