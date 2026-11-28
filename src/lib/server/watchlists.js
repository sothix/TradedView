// @ts-check
/** @typedef {InstanceType<typeof import('better-sqlite3')>} Db */
/**
 * Watchlists: named lists of symbols with section titles between them (TradingView's ###SECTION rows), in the
 * order they were put. A symbol can have a colour flag (TradingView's red / orange / green ... lists).
 */
import { ensure_symbol } from './symbols.js';
import { get_setting, set_setting } from './settings.js';

/** Every list, with its count and its place among the starred ones (null = not starred). @param {Db} db */
export function list_watchlists(db) {
	const starred = get_setting(db, 'starred_watchlists');
	return /** @type {{ id: number, name: string, count: number }[]} */ (
		db.prepare("SELECT w.id, w.name, (SELECT COUNT(*) FROM watchlist_items i WHERE i.watchlist_id = w.id AND i.kind = 'symbol') AS count FROM watchlists w ORDER BY w.sort, w.name").all()
	).map((l) => ({ ...l, star: starred.includes(l.id) ? starred.indexOf(l.id) : null }));
}

/**
 * Stars a list (at the end of the circles, or at `at`) or takes its star off.
 * @param {Db} db @param {number} id @param {boolean} on @param {number} [at]
 */
export function star_watchlist(db, id, on, at) {
	const ids = new Set(/** @type {{ id: number }[]} */ (db.prepare('SELECT id FROM watchlists').all()).map((r) => r.id));
	const list = get_setting(db, 'starred_watchlists').filter((x) => x !== id && ids.has(x));
	if (on) {
		if (!ids.has(id)) throw Object.assign(new Error('No such watchlist'), { status: 404 });
		list.splice(at == null ? list.length : Math.max(0, Math.min(at, list.length)), 0, id);
	}
	set_setting(db, 'starred_watchlists', list);
}

/**
 * A list's rows, with each symbol's latest quote and flag.
 * @param {Db} db @param {number} watchlist_id
 */
export function watchlist_rows(db, watchlist_id) {
	return /** @type {any[]} */ (
		db
			.prepare(
				`SELECT i.id, i.kind, i.title, i.sort, s.id AS symbol_id, s.tv_symbol, s.exchange, s.ticker, s.name, s.currency, s.sec_type, s.status, s.logo,
				q.price, q.change, q.change_pct, q.at AS quote_at, q.delayed, f.flag
				FROM watchlist_items i
				LEFT JOIN symbols s ON s.id = i.symbol_id
				LEFT JOIN quotes q ON q.symbol_id = s.id
				LEFT JOIN symbol_flags f ON f.symbol_id = s.id
				WHERE i.watchlist_id = ? ORDER BY i.sort, i.id`
			)
			.all(watchlist_id)
	);
}

/** @param {Db} db @param {number} watchlist_id */
function next_sort(db, watchlist_id) {
	return /** @type {any} */ (db.prepare('SELECT COALESCE(MAX(sort), -1) + 1 AS s FROM watchlist_items WHERE watchlist_id = ?').get(watchlist_id)).s;
}

/** @param {Db} db @param {number} id */
function must_have_list(db, id) {
	if (!db.prepare('SELECT 1 FROM watchlists WHERE id = ?').get(id)) throw Object.assign(new Error('No such watchlist'), { status: 404 });
}

/**
 * Adds a symbol at the end (or after a row). Already in the list: nothing changes.
 * @param {Db} db @param {number} watchlist_id @param {string} tv_symbol @param {{ after_id?: number }} [o]
 * @returns {{ id: number, symbol_id: number, added: boolean }}
 */
export function add_to_watchlist(db, watchlist_id, tv_symbol, o = {}) {
	must_have_list(db, watchlist_id);
	const symbol_id = ensure_symbol(db, tv_symbol);
	/** @type {any} */
	const there = db.prepare('SELECT id FROM watchlist_items WHERE watchlist_id = ? AND symbol_id = ?').get(watchlist_id, symbol_id);
	if (there) return { id: there.id, symbol_id, added: false };
	let sort = next_sort(db, watchlist_id);
	if (o.after_id) {
		/** @type {any} */
		const after = db.prepare('SELECT sort FROM watchlist_items WHERE id = ? AND watchlist_id = ?').get(o.after_id, watchlist_id);
		if (after) {
			db.prepare('UPDATE watchlist_items SET sort = sort + 1 WHERE watchlist_id = ? AND sort > ?').run(watchlist_id, after.sort);
			sort = after.sort + 1;
		}
	}
	const info = db.prepare("INSERT INTO watchlist_items (watchlist_id, kind, symbol_id, sort) VALUES (?, 'symbol', ?, ?)").run(watchlist_id, symbol_id, sort);
	return { id: Number(info.lastInsertRowid), symbol_id, added: true };
}

/** @param {Db} db @param {number} watchlist_id @param {string} title */
export function add_section(db, watchlist_id, title) {
	must_have_list(db, watchlist_id);
	const t = String(title || '').trim().slice(0, 80);
	if (!t) throw Object.assign(new Error('A section needs a title'), { status: 400 });
	const info = db.prepare("INSERT INTO watchlist_items (watchlist_id, kind, title, sort) VALUES (?, 'section', ?, ?)").run(watchlist_id, t, next_sort(db, watchlist_id));
	return Number(info.lastInsertRowid);
}

/** @param {Db} db @param {number} item_id @param {string} title */
export function rename_section(db, item_id, title) {
	const t = String(title || '').trim().slice(0, 80);
	if (!t) throw Object.assign(new Error('A section needs a title'), { status: 400 });
	db.prepare("UPDATE watchlist_items SET title = ? WHERE id = ? AND kind = 'section'").run(t, item_id);
}

/** @param {Db} db @param {number} item_id */
export function remove_item(db, item_id) {
	db.prepare('DELETE FROM watchlist_items WHERE id = ?').run(item_id);
}

/**
 * Puts a list's rows in this order (drag and drop). Rows not named keep their place after the named ones.
 * @param {Db} db @param {number} watchlist_id @param {number[]} item_ids
 */
export function reorder(db, watchlist_id, item_ids) {
	must_have_list(db, watchlist_id);
	const rest = /** @type {{ id: number }[]} */ (db.prepare('SELECT id FROM watchlist_items WHERE watchlist_id = ? ORDER BY sort, id').all(watchlist_id))
		.map((r) => r.id)
		.filter((id) => !item_ids.includes(id));
	const set = db.prepare('UPDATE watchlist_items SET sort = ? WHERE id = ? AND watchlist_id = ?');
	db.transaction(() => [...item_ids, ...rest].forEach((id, i) => set.run(i, id, watchlist_id)))();
}

/** @param {Db} db @param {string} name @returns {number} */
export function create_watchlist(db, name) {
	const n = String(name || '').trim().slice(0, 80);
	if (!n) throw Object.assign(new Error('A watchlist needs a name'), { status: 400 });
	const sort = /** @type {any} */ (db.prepare('SELECT COALESCE(MAX(sort), -1) + 1 AS s FROM watchlists').get()).s;
	return Number(db.prepare('INSERT INTO watchlists (name, sort, created_at) VALUES (?, ?, ?)').run(n, sort, Date.now()).lastInsertRowid);
}

/** @param {Db} db @param {number} id @param {string} name */
export function rename_watchlist(db, id, name) {
	const n = String(name || '').trim().slice(0, 80);
	if (!n) throw Object.assign(new Error('A watchlist needs a name'), { status: 400 });
	must_have_list(db, id);
	db.prepare('UPDATE watchlists SET name = ? WHERE id = ?').run(n, id);
}

/** @param {Db} db @param {number} id */
export function delete_watchlist(db, id) {
	db.transaction(() => {
		db.prepare('DELETE FROM watchlist_items WHERE watchlist_id = ?').run(id);
		db.prepare('DELETE FROM watchlists WHERE id = ?').run(id);
		set_setting(db, 'starred_watchlists', get_setting(db, 'starred_watchlists').filter((x) => x !== id));
	})();
}

/** A colour flag on a symbol ('' takes it off). @param {Db} db @param {number} symbol_id @param {string} flag */
export function set_flag(db, symbol_id, flag) {
	if (!flag) db.prepare('DELETE FROM symbol_flags WHERE symbol_id = ?').run(symbol_id);
	else db.prepare('INSERT INTO symbol_flags (symbol_id, flag) VALUES (?, ?) ON CONFLICT(symbol_id) DO UPDATE SET flag = excluded.flag').run(symbol_id, String(flag).slice(0, 20));
}
