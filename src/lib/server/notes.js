// @ts-check
/** @typedef {InstanceType<typeof import('better-sqlite3')>} Db */
/**
 * The user's own notes on a symbol (the details panel, as TradingView's Notes - the user, 24 Nov 2026: "then my
 * notes should I make any"). One text a symbol; an empty one is removed.
 */

/** @param {Db} db @param {number} symbol_id @returns {{ text: string, updated_at: number } | null} */
export function note_of(db, symbol_id) {
	return /** @type {any} */ (db.prepare('SELECT text, updated_at FROM notes WHERE symbol_id = ?').get(symbol_id)) || null;
}

/** @param {Db} db @param {number} symbol_id @param {string} text @param {number} [now] */
export function save_note(db, symbol_id, text, now = Date.now()) {
	const t = String(text ?? '').replace(/\r\n/g, '\n').slice(0, 20000);
	if (!t.trim()) {
		db.prepare('DELETE FROM notes WHERE symbol_id = ?').run(symbol_id);
		return null;
	}
	db.prepare('INSERT INTO notes (symbol_id, text, updated_at) VALUES (?, ?, ?) ON CONFLICT(symbol_id) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at').run(symbol_id, t, now);
	return note_of(db, symbol_id);
}
