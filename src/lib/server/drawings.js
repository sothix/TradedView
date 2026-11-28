// @ts-check
/** @typedef {InstanceType<typeof import('better-sqlite3')>} Db */
/**
 * Drawings on a symbol's chart: trend lines, horizontal lines (with a text label - the user's Bought / Sold
 * lines) and vertical lines (the user, 24 Nov 2026: "I normally just use the trendlines. diaginal, vertical
 * and horisontal"). Points are { time (unix seconds), price } in the main currency.
 */
import crypto from 'node:crypto';

export const KINDS = ['trend_line', 'horizontal_line', 'vertical_line'];

/** @param {any} row */
const parse = (row) => ({ ...row, points: JSON.parse(row.points), style: JSON.parse(row.style || '{}') });

/** @param {Db} db @param {number} symbol_id */
export function drawings_of(db, symbol_id) {
	return /** @type {any[]} */ (db.prepare('SELECT id, symbol_id, kind, points, style, updated_at FROM drawings WHERE symbol_id = ? ORDER BY created_at').all(symbol_id)).map(parse);
}

/**
 * Checks a drawing from a page and keeps only what belongs in one (pure - tested).
 * @param {any} d @returns {{ kind: string, points: { time: number, price: number }[], style: any }}
 */
export function clean_drawing(d) {
	if (!KINDS.includes(d?.kind)) throw Object.assign(new Error('Not a drawing this app knows'), { status: 400 });
	const need = d.kind === 'trend_line' ? 2 : 1;
	/** @type {{ time: number, price: number }[]} */
	const points = (Array.isArray(d.points) ? d.points : []).slice(0, need).map((/** @type {any} */ p) => ({ time: Math.round(Number(p.time)), price: Number(p.price) }));
	if (points.length !== need || points.some((p) => !Number.isFinite(p.time) || !Number.isFinite(p.price))) throw Object.assign(new Error('A drawing needs its points'), { status: 400 });
	const s = d.style || {};
	const color = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(s.color) ? s.color.toUpperCase() : '#2962FF';
	/** @type {any} */
	const style = {
		color,
		width: [1, 2, 3, 4].includes(Number(s.width)) ? Number(s.width) : 2,
		line_style: [0, 1, 2].includes(Number(s.line_style)) ? Number(s.line_style) : 0,
		text: String(s.text || '').slice(0, 60),
		extend_left: !!s.extend_left,
		extend_right: !!s.extend_right
	};
	// a Holdings line's buy days (hands on the line) stay when it is restyled
	const marks = d.kind === 'horizontal_line' && Array.isArray(s.marks) ? s.marks.map(Number).filter(Number.isFinite).map(Math.round).slice(0, 50) : [];
	if (marks.length) style.marks = marks;
	if (marks.length && s.mark_down) style.mark_down = true;
	return { kind: d.kind, points, style };
}

/**
 * Saves a drawing: a new one (no id) or a moved / restyled one.
 * @param {Db} db @param {number} symbol_id @param {any} d @param {number} [now]
 * @returns {any} the drawing as stored
 */
export function save_drawing(db, symbol_id, d, now = Date.now()) {
	const c = clean_drawing(d);
	const id = typeof d.id === 'string' && /^[\w-]{1,40}$/.test(d.id) ? d.id : crypto.randomBytes(9).toString('base64url');
	/** @type {any} */
	const there = db.prepare('SELECT symbol_id FROM drawings WHERE id = ?').get(id);
	if (there && there.symbol_id !== symbol_id) throw Object.assign(new Error('That drawing is on another chart'), { status: 409 });
	db.prepare(
		`INSERT INTO drawings (id, symbol_id, kind, points, style, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, points = excluded.points, style = excluded.style, updated_at = excluded.updated_at`
	).run(id, symbol_id, c.kind, JSON.stringify(c.points), JSON.stringify(c.style), now, now);
	return parse(db.prepare('SELECT id, symbol_id, kind, points, style, updated_at FROM drawings WHERE id = ?').get(id));
}

/** @param {Db} db @param {string} id */
export function delete_drawing(db, id) {
	db.transaction(() => {
		// an alert on the line goes with it
		db.prepare('DELETE FROM alerts WHERE drawing_id = ?').run(id);
		db.prepare('DELETE FROM drawings WHERE id = ?').run(id);
	})();
}

/**
 * A line's price at a time (for alerts on lines): horizontal = its price; a trend line goes on past its ends
 * only where it's extended. null when the time is off the line.
 * @param {any} d @param {number} t unix seconds
 */
export function line_price_at(d, t) {
	if (d.kind === 'horizontal_line') return d.points[0].price;
	if (d.kind !== 'trend_line') return null;
	const [a, b] = d.points[0].time <= d.points[1].time ? d.points : [d.points[1], d.points[0]];
	if (a.time === b.time) return null;
	if (t < a.time && !d.style?.extend_left) return null;
	if (t > b.time && !d.style?.extend_right) return null;
	return a.price + ((b.price - a.price) * (t - a.time)) / (b.time - a.time);
}
