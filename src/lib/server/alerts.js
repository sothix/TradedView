// @ts-check
/** @typedef {InstanceType<typeof import('better-sqlite3')>} Db */
/**
 * Alerts, TradingView's way: a symbol's price Crossing / Crossing up / Crossing down / Greater than / Less than
 * a value or a drawn line (a horizontal line's price, or where a trend line is now). Checked on every new price
 * (quotes.js); fired "Only once" (then off), "Once per bar" (once a day) or "Once per minute". An alert can run
 * out (expires_at).
 *
 * A fired alert: a line in the log (alert_events), a message to open pages (a toast, a sound, the browser's
 * notification), and - by the alert's own choice - an e-mail (Gmail) and a Telegram message (OFF in Settings
 * until the user turns it on - readme_ai.md rule 14).
 */
import crypto from 'node:crypto';
import { line_price_at } from './drawings.js';
import { symbol_by_id } from './symbols.js';
import { send_live } from './live.js';

export const CONDITIONS = {
	crossing: 'Crossing',
	crossing_up: 'Crossing Up',
	crossing_down: 'Crossing Down',
	greater: 'Greater Than',
	less: 'Less Than'
};
export const TRIGGERS = { once: 'Only once', once_per_bar: 'Once per bar (day)', once_per_minute: 'Once per minute' };

/**
 * Does the price meet the condition? (pure - tested) A crossing needs the price before.
 * @param {string} condition @param {number | null} before @param {number} now @param {number} target
 */
export function condition_met(condition, before, now, target) {
	if (condition === 'greater') return now > target;
	if (condition === 'less') return now < target;
	if (before == null) return false;
	const up = before < target && now >= target;
	const down = before > target && now <= target;
	if (condition === 'crossing_up') return up;
	if (condition === 'crossing_down') return down;
	return up || down;
}

/**
 * May it fire now, by its trigger? (pure - tested) @param {any} a @param {number} now ms
 */
export function trigger_allows(a, now) {
	if (!a.last_fired_at) return true;
	if (a.trigger === 'once_per_minute') return now - a.last_fired_at >= 60_000;
	if (a.trigger === 'once_per_bar') return Math.floor(a.last_fired_at / 86400000) !== Math.floor(now / 86400000);
	return true; // 'once' goes off when it fires
}

/** What it's checked against right now: its value, or its line's price now. @param {Db} db @param {any} a @param {number} now ms */
export function target_of(db, a, now) {
	if (a.kind === 'drawing' && a.drawing_id) {
		/** @type {any} */
		const row = db.prepare('SELECT kind, points, style FROM drawings WHERE id = ?').get(a.drawing_id);
		if (!row) return null;
		return line_price_at({ kind: row.kind, points: JSON.parse(row.points), style: JSON.parse(row.style || '{}') }, Math.floor(now / 1000));
	}
	return a.value;
}

/** @param {number} v */
const show = (v) => String(Math.round(v * 1e6) / 1e6);

/** The words of an alert ("DEC Crossing 12.57"). @param {any} a @param {any} sym @param {number | null} target */
export function default_message(a, sym, target) {
	const what = a.kind === 'drawing' ? `${/** @type {any} */ (CONDITIONS)[a.condition]} ${a.drawing_kind === 'trend_line' ? 'Trend Line' : 'Horizontal Line'}` : `${/** @type {any} */ (CONDITIONS)[a.condition]} ${target != null ? show(target) : ''}`;
	return `${sym?.ticker || ''} ${what}`.trim();
}

/**
 * Checks a new alert from a page and keeps what belongs (pure - tested).
 * @param {any} b
 */
export function clean_alert(b) {
	const kind = b?.kind === 'drawing' ? 'drawing' : 'price';
	const condition = b?.condition in CONDITIONS ? b.condition : 'crossing';
	const trigger = b?.trigger in TRIGGERS ? b.trigger : 'once';
	const value = kind === 'price' ? Number(b?.value) : null;
	if (kind === 'price' && !Number.isFinite(value)) throw Object.assign(new Error('An alert needs a price'), { status: 400 });
	if (kind === 'drawing' && !(typeof b?.drawing_id === 'string' && b.drawing_id)) throw Object.assign(new Error('Which line?'), { status: 400 });
	const expires_at = b?.expires_at ? Number(b.expires_at) : null;
	if (expires_at != null && !Number.isFinite(expires_at)) throw Object.assign(new Error('Not a date'), { status: 400 });
	const ch = b?.channels || {};
	return {
		kind,
		condition,
		trigger,
		value,
		drawing_id: kind === 'drawing' ? String(b.drawing_id) : null,
		expires_at,
		message: String(b?.message || '').slice(0, 300),
		channels: { app: true, email: !!ch.email, telegram: !!ch.telegram }
	};
}

/**
 * Saves an alert: a new one (no id) or a changed one. Saving switches it on and starts it afresh (the price
 * it last saw is forgotten, so a crossing needs a new crossing).
 * @param {Db} db @param {number} symbol_id @param {any} body @param {number} [now]
 */
export function save_alert(db, symbol_id, body, now = Date.now()) {
	const c = clean_alert(body);
	const sym = symbol_by_id(db, symbol_id);
	if (!sym) throw Object.assign(new Error('No such symbol'), { status: 404 });
	if (c.kind === 'drawing') {
		/** @type {any} */
		const d = db.prepare('SELECT symbol_id, kind FROM drawings WHERE id = ?').get(c.drawing_id);
		if (!d || d.symbol_id !== symbol_id) throw Object.assign(new Error('That line is not on this chart'), { status: 400 });
		if (d.kind === 'vertical_line') throw Object.assign(new Error('A vertical line has no price to cross'), { status: 400 });
	}
	const id = typeof body.id === 'string' && /^[\w-]{1,40}$/.test(body.id) ? body.id : crypto.randomBytes(9).toString('base64url');
	db.prepare(
		`INSERT INTO alerts (id, symbol_id, kind, condition, value, drawing_id, trigger, expires_at, message, channels, active, last_price, stop_reason, created_at, updated_at)
		VALUES (@id, @symbol_id, @kind, @condition, @value, @drawing_id, @trigger, @expires_at, @message, @channels, 1, NULL, NULL, @now, @now)
		ON CONFLICT(id) DO UPDATE SET symbol_id = excluded.symbol_id, kind = excluded.kind, condition = excluded.condition, value = excluded.value,
		drawing_id = excluded.drawing_id, trigger = excluded.trigger, expires_at = excluded.expires_at, message = excluded.message,
		channels = excluded.channels, active = 1, last_price = NULL, stop_reason = NULL, updated_at = excluded.updated_at`
	).run({ ...c, id, symbol_id, channels: JSON.stringify(c.channels), now });
	return alert_by_id(db, id);
}

/** @param {Db} db @param {string} id */
export function alert_by_id(db, id) {
	/** @type {any} */
	const a = db.prepare('SELECT * FROM alerts WHERE id = ?').get(id);
	return a ? present(db, a) : null;
}

/** an alert as a page sees it @param {Db} db @param {any} a */
function present(db, a) {
	const sym = symbol_by_id(db, a.symbol_id);
	/** @type {any} */
	const d = a.drawing_id ? db.prepare('SELECT kind FROM drawings WHERE id = ?').get(a.drawing_id) : null;
	const target = target_of(db, a, Date.now());
	const full = { ...a, drawing_kind: d?.kind || null };
	return {
		id: a.id,
		symbol_id: a.symbol_id,
		tv_symbol: sym?.tv_symbol,
		ticker: sym?.ticker,
		currency: sym?.currency,
		kind: a.kind,
		drawing_id: a.drawing_id,
		drawing_kind: d?.kind || null,
		condition: a.condition,
		value: a.value,
		target,
		trigger: a.trigger,
		expires_at: a.expires_at,
		message: a.message || default_message(full, sym, target),
		channels: JSON.parse(a.channels || '{}'),
		active: !!a.active,
		stop_reason: a.stop_reason,
		last_fired_at: a.last_fired_at,
		fire_count: a.fire_count,
		created_at: a.created_at
	};
}

/** Every alert, the active ones first. @param {Db} db */
export function list_alerts(db) {
	return /** @type {any[]} */ (db.prepare('SELECT * FROM alerts ORDER BY active DESC, created_at DESC').all()).map((a) => present(db, a));
}

/** The log, newest first. @param {Db} db @param {number} [limit] */
export function alert_log(db, limit = 200) {
	return /** @type {any[]} */ (
		db.prepare('SELECT e.*, s.tv_symbol, s.ticker FROM alert_events e LEFT JOIN symbols s ON s.id = e.symbol_id ORDER BY e.fired_at DESC LIMIT ?').all(limit)
	).map((e) => ({ ...e, sent: e.sent ? JSON.parse(e.sent) : {} }));
}

/** On or off. Switching on starts it afresh. @param {Db} db @param {string} id @param {boolean} on */
export function set_alert_active(db, id, on) {
	db.prepare('UPDATE alerts SET active = ?, last_price = NULL, stop_reason = ?, updated_at = ? WHERE id = ?').run(on ? 1 : 0, on ? null : 'Stopped', Date.now(), id);
}

/** @param {Db} db @param {string} id */
export function delete_alert(db, id) {
	db.prepare('DELETE FROM alerts WHERE id = ?').run(id);
}

/** @param {Db} db */
export function mark_log_seen(db) {
	db.prepare('UPDATE alert_events SET seen = 1 WHERE seen = 0').run();
}

/** @typedef {(db: Db, event: { id: number, message: string, tv_symbol: string, price: number, at: number }, channels: { email: boolean, telegram: boolean }) => Promise<Record<string, string>>} Sender */

/**
 * New prices: checks every active alert on those symbols. Returns what fired. (Tested with a stand-in sender.)
 * @param {Db} db @param {{ symbol_id: number, price: number }[]} quotes @param {{ now?: number, send?: Sender }} [o]
 */
export function check_alerts(db, quotes, o = {}) {
	const now = o.now ?? Date.now();
	/** @type {any[]} */
	const fired = [];
	for (const q of quotes) {
		const list = /** @type {any[]} */ (db.prepare('SELECT * FROM alerts WHERE symbol_id = ? AND active = 1').all(q.symbol_id));
		for (const a of list) {
			if (a.expires_at && now > a.expires_at) {
				db.prepare("UPDATE alerts SET active = 0, stop_reason = 'Expired', updated_at = ? WHERE id = ?").run(now, a.id);
				continue;
			}
			const target = target_of(db, a, now);
			const met = target != null && condition_met(a.condition, a.last_price, q.price, target) && trigger_allows(a, now);
			db.prepare('UPDATE alerts SET last_price = ? WHERE id = ?').run(q.price, a.id);
			if (!met) continue;
			const sym = symbol_by_id(db, a.symbol_id);
			/** @type {any} */
			const d = a.drawing_id ? db.prepare('SELECT kind FROM drawings WHERE id = ?').get(a.drawing_id) : null;
			const message = a.message || default_message({ ...a, drawing_kind: d?.kind }, sym, target);
			const off = a.trigger === 'once';
			db.prepare('UPDATE alerts SET last_fired_at = ?, fire_count = fire_count + 1, active = ?, stop_reason = ?, updated_at = ? WHERE id = ?').run(now, off ? 0 : 1, off ? 'Fired' : null, now, a.id);
			const info = db.prepare('INSERT INTO alert_events (alert_id, symbol_id, fired_at, price, message) VALUES (?, ?, ?, ?, ?)').run(a.id, a.symbol_id, now, q.price, message);
			const event = { id: Number(info.lastInsertRowid), alert_id: a.id, symbol_id: a.symbol_id, tv_symbol: sym?.tv_symbol, ticker: sym?.ticker, price: q.price, message, at: now };
			fired.push(event);
			send_live({ type: 'alert', event });
			const channels = JSON.parse(a.channels || '{}');
			if (o.send && (channels.email || channels.telegram)) {
				o.send(db, event, { email: !!channels.email, telegram: !!channels.telegram })
					.then((sent) => db.prepare('UPDATE alert_events SET sent = ? WHERE id = ?').run(JSON.stringify(sent), event.id))
					.catch((e) => db.prepare('UPDATE alert_events SET sent = ? WHERE id = ?').run(JSON.stringify({ error: String(e?.message || e) }), event.id));
			}
		}
	}
	return fired;
}
