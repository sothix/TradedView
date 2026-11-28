// @ts-nocheck
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { memory_db } from '../src/lib/server/schema.js';
import { condition_met, trigger_allows, save_alert, check_alerts, list_alerts, set_alert_active, alert_log, clean_alert } from '../src/lib/server/alerts.js';
import { ensure_symbol, update_symbol } from '../src/lib/server/symbols.js';
import { save_drawing } from '../src/lib/server/drawings.js';
import { send_telegram, save_telegram, telegram_status, set_telegram_fetcher } from '../src/lib/server/telegram.js';
import { build_mime, send_gmail } from '../src/lib/server/gmail.js';
import { set_setting } from '../src/lib/server/settings.js';
import { save_alert_settings, change_password } from '../src/lib/server/settings_page.js';
import { set_password, check_password } from '../src/lib/server/auth.js';

async function setup() {
	const db = await memory_db();
	const id = ensure_symbol(db, 'LSE:THX');
	update_symbol(db, id, { yahoo_symbol: 'THX.L', quote_currency: 'GBp', status: 'ok' });
	return { db, id };
}

describe('alert conditions', () => {
	it('crossing, up, down, greater, less', () => {
		assert.equal(condition_met('crossing', 0.42, 0.43, 0.43), true);
		assert.equal(condition_met('crossing', 0.44, 0.43, 0.43), true);
		assert.equal(condition_met('crossing', 0.41, 0.42, 0.43), false);
		assert.equal(condition_met('crossing', null, 0.5, 0.43), false, 'a crossing needs a price before');
		assert.equal(condition_met('crossing_up', 0.44, 0.42, 0.43), false);
		assert.equal(condition_met('crossing_down', 0.44, 0.42, 0.43), true);
		assert.equal(condition_met('greater', null, 0.5, 0.43), true);
		assert.equal(condition_met('less', null, 0.5, 0.43), false);
	});

	it('triggers', () => {
		const t = Date.UTC(2026, 10, 24, 10);
		assert.equal(trigger_allows({ trigger: 'once_per_minute', last_fired_at: t }, t + 30e3), false);
		assert.equal(trigger_allows({ trigger: 'once_per_minute', last_fired_at: t }, t + 61e3), true);
		assert.equal(trigger_allows({ trigger: 'once_per_bar', last_fired_at: t }, t + 3600e3), false);
		assert.equal(trigger_allows({ trigger: 'once_per_bar', last_fired_at: t }, t + 86400e3), true);
	});

	it('a new alert is checked', () => {
		assert.throws(() => clean_alert({ value: 'x' }), /needs a price/);
		assert.deepEqual(clean_alert({ value: '0.43', condition: 'nope', trigger: 'nope', channels: { email: 1 } }), { kind: 'price', condition: 'crossing', trigger: 'once', value: 0.43, drawing_id: null, expires_at: null, message: '', channels: { app: true, email: true, telegram: false } });
	});
});

describe('the alert engine', () => {
	it('THX crossing £0.43: quiet until it crosses, fires once, then is off', async () => {
		const { db, id } = await setup();
		const a = save_alert(db, id, { value: 0.43, condition: 'crossing', channels: { email: true } });
		assert.equal(a.message, 'THX Crossing 0.43');
		const sent = [];
		const send = async (db_, event, ch) => (sent.push({ event, ch }), { email: 'off' });
		assert.deepEqual(check_alerts(db, [{ symbol_id: id, price: 0.41 }], { send }), []);
		assert.deepEqual(check_alerts(db, [{ symbol_id: id, price: 0.42 }], { send }), []);
		const fired = check_alerts(db, [{ symbol_id: id, price: 0.435 }], { send });
		assert.equal(fired.length, 1);
		assert.equal(fired[0].message, 'THX Crossing 0.43');
		assert.deepEqual(sent[0].ch, { email: true, telegram: false });
		assert.equal(list_alerts(db)[0].active, false);
		assert.equal(list_alerts(db)[0].stop_reason, 'Fired');
		assert.deepEqual(check_alerts(db, [{ symbol_id: id, price: 0.42 }], { send }), [], 'off now');
		assert.equal(alert_log(db).length, 1);
		// switched on again: needs a new crossing
		set_alert_active(db, a.id, true);
		assert.deepEqual(check_alerts(db, [{ symbol_id: id, price: 0.45 }], { send }), []);
	});

	it('an EXISTING alert changed and saved: the same alert, on again, afresh', async () => {
		const { db, id } = await setup();
		const a = save_alert(db, id, { value: 0.43 });
		check_alerts(db, [{ symbol_id: id, price: 0.41 }]);
		const b = save_alert(db, id, { id: a.id, value: 0.5, condition: 'greater', trigger: 'once_per_minute' });
		assert.equal(b.id, a.id);
		assert.deepEqual([b.value, b.condition, b.active], [0.5, 'greater', true]);
		assert.equal(list_alerts(db).length, 1);
		const now = Date.now();
		assert.equal(check_alerts(db, [{ symbol_id: id, price: 0.51 }], { now }).length, 1);
		assert.equal(check_alerts(db, [{ symbol_id: id, price: 0.52 }], { now: now + 10e3 }).length, 0, 'once per minute');
		assert.equal(check_alerts(db, [{ symbol_id: id, price: 0.52 }], { now: now + 70e3 }).length, 1);
	});

	it('on a trend line: the line where it is now', async () => {
		const { db, id } = await setup();
		const t0 = Date.UTC(2026, 10, 1) / 1000;
		const d = save_drawing(db, id, { kind: 'trend_line', points: [{ time: t0, price: 0.4 }, { time: t0 + 10 * 86400, price: 0.5 }], style: { extend_right: true } });
		const a = save_alert(db, id, { kind: 'drawing', drawing_id: d.id, condition: 'crossing_up' });
		assert.equal(a.message, 'THX Crossing Up Trend Line');
		const now = (t0 + 20 * 86400) * 1000; // the line is at 0.60 then
		check_alerts(db, [{ symbol_id: id, price: 0.55 }], { now });
		assert.equal(check_alerts(db, [{ symbol_id: id, price: 0.59 }], { now }).length, 0);
		assert.equal(check_alerts(db, [{ symbol_id: id, price: 0.61 }], { now }).length, 1);
		assert.throws(() => save_alert(db, ensure_symbol(db, 'NYSE:DEC'), { kind: 'drawing', drawing_id: d.id }), /not on this chart/);
	});

	it('runs out', async () => {
		const { db, id } = await setup();
		save_alert(db, id, { value: 1, condition: 'greater', expires_at: 1000 });
		assert.equal(check_alerts(db, [{ symbol_id: id, price: 2 }], { now: 2000 }).length, 0);
		assert.equal(list_alerts(db)[0].stop_reason, 'Expired');
	});
});

describe('Telegram is written but OFF', () => {
	it('nothing is sent while it is off - even set up', async () => {
		const { db } = await setup();
		const calls = [];
		set_telegram_fetcher(async (url) => (calls.push(url), new Response(JSON.stringify({ ok: true, result: {} }))));
		save_telegram(db, { token: '123456789:ABCdefGHIjklMNOpqrSTUvwxYZ012345', chat_id: '987654321' });
		assert.deepEqual(telegram_status(db), { enabled: false, has_token: true, chat_id: '987654321' });
		assert.equal(await send_telegram(db, 'hello'), 'off');
		assert.equal(calls.length, 0);
		set_setting(db, 'telegram_enabled', true);
		assert.equal(await send_telegram(db, 'hello'), 'sent');
		assert.equal(calls.length, 1);
		assert.match(calls[0], /api\.telegram\.org\/bot123456789:.*\/sendMessage$/);
		assert.throws(() => save_telegram(db, { token: 'nope' }), /bot token/);
	});
});

describe('e-mail', () => {
	it('off unless switched on and connected', async () => {
		const { db } = await setup();
		assert.equal(await send_gmail(db, { subject: 's', text: 't' }), 'off');
		save_alert_settings(db, { email_enabled: true, alert_email_to: 'me@example.com', default_email: true, default_telegram: false });
		assert.equal(await send_gmail(db, { subject: 's', text: 't' }), 'not set up');
		assert.throws(() => save_alert_settings(db, { alert_email_to: 'nope' }), /Not an e-mail/);
	});

	it('the message as Gmail wants it', () => {
		const raw = build_mime({ to: 'me@example.com\r\nBcc: x@y', subject: 'Alert: THX Crossing 0.43 🔔', text: 'hi' });
		const text = Buffer.from(raw, 'base64url').toString('utf8');
		assert.match(text, /^To: me@example.com Bcc: x@y\r\n/, 'no header injection');
		assert.match(text, /Subject: =\?UTF-8\?B\?/);
		assert.match(text, /aGk=/);
	});
});

describe('changing the password', () => {
	it('needs the current one', async () => {
		const { db } = await setup();
		set_password(db, 'the first password');
		assert.throws(() => change_password(db, 'wrong', 'a second password', 'a second password'), /current password/);
		assert.throws(() => change_password(db, 'the first password', 'a second password', 'different'), /not the same/);
		change_password(db, 'the first password', 'a second password', 'a second password');
		assert.equal(check_password(db, 'a second password'), true);
	});
});
