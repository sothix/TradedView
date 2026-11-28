// @ts-check
/** @typedef {InstanceType<typeof import('better-sqlite3')>} Db */
/**
 * London company announcements (the user, 24 Nov 2026: "Yes do all that!"): RNS and the other services, from
 * Investegate (sources/investegate.js), kept by the London ticker - a symbol listed elsewhere too (NYSE:DEC) uses
 * its London listing's (LSE:DEC, the same name).
 *
 *  - the list: the first time three pages (some years back), then the newest page, at most every 6 hours - when
 *    the symbol's chart opens, and every 6 hours for the Holdings (the service below)
 *  - dividend declarations and results notices are read (their text, once each) in the background: payment
 *    dates, a dividend declared before Yahoo has it, the day results come out; a results announcement is an E
 *  - a new announcement for a holding: told on the page, and by e-mail / Telegram as alerts are
 */
import * as investegate from './sources/investegate.js';
import { register_service } from './services.js';
import { send_live } from './live.js';
import { get_setting } from './settings.js';
import { send_gmail } from './gmail.js';
import { send_telegram } from './telegram.js';
import { claude_status, read_round, reads_of, is_routine, tell_waiting_by_headline, read_of, figures_todo, read_figures, FIGURES_COST_EACH } from './rns_reader.js';
import { get_option, set_option } from './settings.js';

const STALE_MS = 6 * 3600_000;
const FIRST_PAGES = 3;
const DAY = 86400;

/**
 * The London ticker whose announcements a symbol has: its own on the LSE; else the LSE listing with the same name.
 * @param {Db} db @param {any} sym @returns {string | null}
 */
export function rns_code(db, sym) {
	if (!sym) return null;
	if (sym.exchange === 'LSE') return String(sym.ticker).replace(/\.$/, '').toUpperCase();
	if (!sym.name) return null;
	/** @type {any} */
	const twin = db.prepare("SELECT ticker FROM symbols WHERE exchange = 'LSE' AND LOWER(name) = LOWER(?) LIMIT 1").get(sym.name);
	return twin ? String(twin.ticker).replace(/\.$/, '').toUpperCase() : null;
}

/**
 * Keeps a page of announcements; the ones not seen before are returned.
 * @param {Db} db @param {string} code @param {{ id: string, time: number, headline: string, url: string, provider: string }[]} items
 */
export function store_list(db, code, items) {
	const add = db.prepare('INSERT OR IGNORE INTO announcements (code, id, time, headline, url, provider, kind) VALUES (?, ?, ?, ?, ?, ?, ?)');
	/** @type {typeof items} */
	const fresh = [];
	db.transaction(() => {
		for (const a of items) if (add.run(code, a.id, a.time, a.headline, a.url, a.provider, investegate.kind_of(a.headline)).changes) fresh.push(a);
	})();
	return fresh;
}

/** the UK day (YYYY-MM-DD) of a time @param {number} t unix seconds */
const uk_day = (t) => new Date(t * 1000).toLocaleDateString('en-CA', { timeZone: 'Europe/London' });

/**
 * Sorts the saved announcements again by their headline (after kind_of changes): one whose kind changes has what
 * was read from it as that kind cleared, so it is read again as the right one.
 * @param {Db} db @returns {number} how many changed
 */
export function sort_again(db) {
	const put = db.prepare('UPDATE announcements SET kind = ?, parsed = NULL WHERE code = ? AND id = ?');
	let n = 0;
	db.transaction(() => {
		for (const a of /** @type {any[]} */ (db.prepare('SELECT code, id, headline, kind FROM announcements').all())) {
			const k = investegate.kind_of(a.headline);
			if (k !== a.kind) {
				put.run(k, a.code, a.id);
				n++;
			}
		}
	})();
	return n;
}

/**
 * Reads the declarations and results notices not read yet (and dates the results announcements). A few at a time.
 * @param {Db} db @param {string} code @param {{ announcement: (url: string) => Promise<string>, sleep_ms?: number }} deps
 */
export async function read_bodies(db, code, deps) {
	const put = db.prepare('UPDATE announcements SET parsed = ? WHERE code = ? AND id = ?');
	// a results announcement: the day it came out is the results day (no text needed)
	for (const r of /** @type {any[]} */ (db.prepare("SELECT id, time FROM announcements WHERE code = ? AND kind = 'results' AND parsed IS NULL").all(code))) put.run(JSON.stringify({ day: uk_day(r.time) }), code, r.id);
	const todo = /** @type {any[]} */ (db.prepare("SELECT id, url, kind FROM announcements WHERE code = ? AND kind IN ('dividend', 'results_notice') AND parsed IS NULL ORDER BY time DESC LIMIT 16").all(code));
	for (const a of todo) {
		const text = await deps.announcement(a.url);
		const parsed = a.kind === 'dividend' ? investegate.parse_dividend(text) : { day: investegate.parse_results_date(text) };
		put.run(JSON.stringify(parsed || {}), code, a.id);
		if (deps.sleep_ms !== 0) await new Promise((r) => setTimeout(r, deps.sleep_ms ?? 600));
	}
	return todo.length;
}

/**
 * Asks Investegate again when the last time is over 6 hours ago. The first page is waited for; the older pages
 * (the first time) and the declarations' text come after - `on_more` is told then (or waited for: `wait`).
 * New announcements (after the first time) go to `announce`. A 429 (Investegate paused) leaves it for next time.
 * @param {Db} db @param {any} sym a symbols row
 * @param {{ now?: number, force?: boolean, wait?: boolean, list?: typeof investegate.list, announcement?: typeof investegate.announcement, sleep_ms?: number, on_more?: () => void, announce?: (db: Db, code: string, fresh: any[]) => void }} [o]
 * @returns {Promise<{ code: string, fresh: any[] } | null>}
 */
export async function refresh_rns(db, sym, o = {}) {
	const code = rns_code(db, sym);
	if (!code) return null;
	const now = o.now ?? Date.now();
	/** @type {any} */
	const last = db.prepare('SELECT at FROM rns_fetches WHERE code = ?').get(code);
	if (last && !o.force && now - last.at < STALE_MS) return { code, fresh: [] };
	const list = o.list || investegate.list;
	const first_time = !db.prepare('SELECT 1 FROM announcements WHERE code = ? LIMIT 1').get(code);
	let fresh;
	try {
		fresh = store_list(db, code, await list(code, 1));
	} catch (/** @type {any} */ e) {
		if (e?.status !== 429) db.prepare('INSERT INTO rns_fetches (code, at, error) VALUES (?, ?, ?) ON CONFLICT(code) DO UPDATE SET at = excluded.at, error = excluded.error').run(code, now, String(e?.message || e).slice(0, 200));
		return { code, fresh: [] };
	}
	db.prepare('INSERT INTO rns_fetches (code, at, error) VALUES (?, ?, NULL) ON CONFLICT(code) DO UPDATE SET at = excluded.at, error = NULL').run(code, now);
	if (!first_time && fresh.length) (o.announce || announce)(db, code, fresh);
	const more = (async () => {
		if (first_time) {
			for (let p = 2; p <= FIRST_PAGES; p++) {
				if (o.sleep_ms !== 0) await new Promise((r) => setTimeout(r, o.sleep_ms ?? 800));
				store_list(db, code, await list(code, p));
			}
		}
		const read = await read_bodies(db, code, { announcement: o.announcement || investegate.announcement, sleep_ms: o.sleep_ms });
		if ((first_time || read) && o.on_more) o.on_more();
	})();
	if (o.wait) await more;
	else more.catch((/** @type {any} */ e) => e?.status === 429 || console.warn(`RNS ${code}:`, e?.message));
	return { code, fresh: first_time ? [] : fresh };
}

/** The newest announcements of a symbol (the details panel's News), each with what Claude made of it (`read`). @param {Db} db @param {any} sym @param {number} [limit] */
export function rns_of(db, sym, limit = 30) {
	const code = rns_code(db, sym);
	if (!code) return null;
	const reads = reads_of(db, code);
	const items = /** @type {any[]} */ (db.prepare('SELECT id, time, headline, url, provider, kind FROM announcements WHERE code = ? ORDER BY time DESC LIMIT ?').all(code, limit)).map((a) => ({
		...a,
		routine: is_routine(a.headline),
		read: reads.get(a.id) || null
	}));
	return { code, items, claude: claude_status(db).enabled, watch: watch_of(db, code) };
}

/**
 * What a symbol's announcements state: dividend declarations { time, amount, currency, ex_date, record_date,
 * pay_date } and results days { day, from: 'results' | 'notice' }.
 * @param {Db} db @param {any} sym
 */
export function rns_facts(db, sym) {
	const code = rns_code(db, sym);
	if (!code) return { declarations: [], results: [] };
	const rows = /** @type {any[]} */ (
		db
			.prepare(
				`SELECT a.id, a.time, a.url, a.kind, a.parsed, r.dividend AS claude, r.kind AS read_kind, r.results AS figures, r.results_day, r.summary
				FROM announcements a LEFT JOIN announcement_reads r ON r.code = a.code AND r.id = a.id
				WHERE a.code = ? AND (a.kind IN ('dividend', 'results', 'results_notice') OR r.dividend IS NOT NULL OR r.kind IN ('results', 'results_date'))
				ORDER BY a.time`
			)
			.all(code)
	);
	const declarations = [];
	const results = [];
	for (const r of rows) {
		const parsed = r.parsed ? JSON.parse(r.parsed) : {};
		// a dividend: a declaration's text, and one Claude found whatever the headline (Investegate cuts long ones
		// short: DEC's "...Third Quarter Di..." was its Q3 dividend, 25 Nov 2026) - what the text reader couldn't
		// find, Claude may have (in the main currency)
		const c = r.claude ? JSON.parse(r.claude) : null;
		if (r.kind === 'dividend' || c) {
			const p = r.kind === 'dividend' ? { ...parsed } : {};
			if (c) for (const k of ['amount', 'currency', 'ex_date', 'record_date', 'pay_date']) if (p[k] == null) p[k] = c[k] ?? null;
			if (p.ex_date || p.record_date || p.pay_date) declarations.push({ time: r.time, ...p });
		}
		// results and results dates: Claude's kind once it has read it (the E markers), the headline's guess before
		const kind = r.read_kind ? /** @type {Record<string, string>} */ ({ results: 'results', results_date: 'results_notice' })[r.read_kind] || 'none' : r.kind;
		if (kind === 'results') results.push({ day: uk_day(r.time), from: 'results', id: r.id, url: r.url, summary: r.read_kind ? r.summary : null, figures: r.figures ? JSON.parse(r.figures) : null });
		else if (kind === 'results_notice' && (r.results_day || parsed.day)) results.push({ day: r.results_day || parsed.day, from: 'notice' });
	}
	return { declarations, results };
}

/**
 * Dividends with what the declarations add (pure - tested): a payment date for the dividend a declaration is
 * for (the same ex-date, or - DEC's state none - a record date 0 to 6 days after the ex-date), and a dividend
 * declared but not yet in the price source's data (its amount only when in the symbol's currency).
 * @param {{ ex_day: number, amount: number | null, paid?: number | null, pay_day: number | null, declared?: boolean }[]} dividends
 * @param {any[]} declarations @param {string} currency the symbol's main currency
 */
export function with_declarations(dividends, declarations, currency) {
	const t = (/** @type {string} */ d) => Date.parse(`${d}T00:00:00Z`) / 1000;
	const out = dividends.map((d) => ({ ...d }));
	for (const x of declarations) {
		const ex = x.ex_date ? t(x.ex_date) : null;
		const rec = x.record_date ? t(x.record_date) : null;
		const match = out.find((d) => (ex != null ? d.ex_day === ex : rec != null && rec - d.ex_day >= 0 && rec - d.ex_day <= 6 * DAY));
		const pay = x.pay_date ? t(x.pay_date) : null;
		if (match) {
			if (match.pay_day == null && pay != null) match.pay_day = pay;
			continue;
		}
		// declared, not in the data yet: only one still to come (an old declaration with no match is left alone)
		const day = ex ?? (rec != null ? rec - DAY : null);
		const last = out.length ? out[out.length - 1].ex_day : 0;
		if (day == null || day <= last) continue;
		out.push({ ex_day: day, amount: x.currency === currency ? x.amount : null, paid: null, pay_day: pay, declared: true });
	}
	return out.sort((a, b) => a.ex_day - b.ex_day);
}

/** The symbols in the Holdings list (IBKR's positions). @param {Db} db */
const holdings = (db) =>
	/** @type {any[]} */ (db.prepare("SELECT s.* FROM symbols s JOIN watchlist_items i ON i.symbol_id = s.id JOIN watchlists w ON w.id = i.watchlist_id WHERE w.name = 'Holdings' AND w.tv_id IS NULL").all());

/**
 * The London tickers Claude reads by itself (and whose new announcements are told): the Holdings' unless the user
 * turned one off, and any other the user turned on (the News card's tick box).
 * @param {Db} db @returns {{ code: string, sym: any }[]}
 */
export function watched(db) {
	const choice = new Map(/** @type {any[]} */ (db.prepare('SELECT code, on_ FROM rns_watch').all()).map((r) => [r.code, !!r.on_]));
	/** @type {Map<string, any>} */
	const out = new Map();
	for (const s of holdings(db)) {
		const code = rns_code(db, s);
		if (code && choice.get(code) !== false && !out.has(code)) out.set(code, s);
	}
	for (const [code, on] of choice) {
		if (!on || out.has(code)) continue;
		const s = london_symbol(db, code);
		if (s) out.set(code, s);
	}
	return [...out].map(([code, sym]) => ({ code, sym }));
}

/** The LSE symbol a London ticker belongs to (its name for Claude, the symbol a news item opens). @param {Db} db @param {string} code */
export function london_symbol(db, code) {
	return /** @type {any} */ (db.prepare("SELECT * FROM symbols WHERE exchange = 'LSE' AND UPPER(ticker) = ? LIMIT 1").get(String(code).toUpperCase())) || null;
}

/** One saved announcement (to read it now). @param {Db} db @param {string} code @param {string} id */
export function announcement_of(db, code, id) {
	return /** @type {any} */ (db.prepare('SELECT code, id, headline, url, time FROM announcements WHERE code = ? AND id = ?').get(String(code), String(id))) || null;
}

/** Whether Claude reads a ticker by itself, and whether that's because it is held. @param {Db} db @param {string} code */
export function watch_of(db, code) {
	/** @type {any} */
	const c = db.prepare('SELECT on_ FROM rns_watch WHERE code = ?').get(code);
	const held = holdings(db).some((s) => rns_code(db, s) === code);
	return { on: c ? !!c.on_ : held, held };
}

/** The tick box. @param {Db} db @param {string} code @param {boolean} on */
export function set_watch(db, code, on) {
	db.prepare('INSERT INTO rns_watch (code, on_) VALUES (?, ?) ON CONFLICT(code) DO UPDATE SET on_ = excluded.on_').run(String(code).toUpperCase(), on ? 1 : 0);
	return watch_of(db, code);
}

/**
 * Tells the user about an announcement: on the page, and by e-mail / Telegram when alerts go there (Settings) -
 * with what Claude made of it when it has read it.
 * @param {Db} db @param {{ code: string, headline: string, url: string, time: number }} a @param {any} read rns_reader's, or null
 */
export function tell(db, a, read) {
	const channels = get_setting(db, 'alert_channels');
	const flag = read?.importance === 'high' ? '🔴 ' : read?.importance === 'medium' ? '🟠 ' : '';
	const message = `${flag}${a.code}: ${a.headline}`;
	send_live({ type: 'news', item: { code: a.code, headline: a.headline, url: a.url, time: a.time, message: read?.summary ? `${message} - ${read.summary}` : message } });
	const lines = [message, read?.summary, ...(read?.points || []).map((/** @type {string} */ p) => `- ${p}`), read?.action ? `To do: ${read.action}` : null, a.url].filter(Boolean);
	const text = `📰 ${lines.join('\n')}`;
	if (channels?.email) send_gmail(db, { subject: `RNS: ${message}`, text: `${text}\n\n- TradedView` }).catch(() => {});
	if (channels?.telegram) send_telegram(db, text).catch(() => {});
}

/**
 * New announcements for a watched ticker (a holding, or ticked). With Claude on: they wait for it (rns_to_tell) and only the important ones are
 * told; without: each one that isn't routine is told by its headline.
 * @param {Db} db @param {string} code @param {{ id: string, headline: string, url: string, time: number }[]} fresh
 */
export function announce(db, code, fresh) {
	if (!watched(db).some((w) => w.code === code)) return;
	const news = fresh.filter((a) => !is_routine(a.headline));
	if (!news.length) return;
	if (claude_status(db).enabled) {
		const add = db.prepare('INSERT OR IGNORE INTO rns_to_tell (code, id) VALUES (?, ?)');
		for (const a of news) add.run(code, a.id);
		read_soon(db);
	} else for (const a of news) tell(db, { ...a, code }, null);
}

const g = /** @type {any} */ (globalThis);
/** Claude reads the watched tickers' waiting / recent announcements, one round at a time (never two at once). @param {Db} db */
export function read_soon(db) {
	if (g.__tdv_rns_reading) return g.__tdv_rns_reading;
	const w = watched(db);
	const codes = w.map((x) => x.code);
	/** @type {Record<string, string>} */
	const names = Object.fromEntries(w.map((x) => [x.code, x.sym.name || x.sym.ticker]));
	g.__tdv_rns_reading = read_round(db, codes, { tell: (a, read) => tell(db, a, read), names, on_read: (code) => send_live({ type: 'changed', what: 'news', code }) })
		.catch((/** @type {any} */ e) => {
			// the key refused: the waiting ones are told by headline rather than not at all
			if (e?.status === 401 || e?.status === 403) tell_waiting_by_headline(db, (a, read) => tell(db, a, read));
			else console.warn('Claude reading RNS:', e?.message);
		})
		.finally(() => (g.__tdv_rns_reading = null));
	return g.__tdv_rns_reading;
}

/**
 * The Financials page's announcements part: each period's figures as Claude took them from the results (newest
 * first), and how many results announcements (the last 3 years) it hasn't read for them yet.
 * @param {Db} db @param {any} sym a symbols row
 */
export function financials_of(db, sym) {
	const code = rns_code(db, sym);
	if (!code) return { code: null, reported: [], todo: 0, cost: 0, claude: claude_status(db).enabled, reading: false };
	const reported = /** @type {any[]} */ (
		db
			.prepare(
				`SELECT a.id, a.time, a.headline, a.url, r.kind, r.summary, r.results FROM announcement_reads r JOIN announcements a ON a.code = r.code AND a.id = r.id
				WHERE r.code = ? AND r.results IS NOT NULL ORDER BY a.time DESC`
			)
			.all(code)
	).map((r) => ({ ...r, results: JSON.parse(r.results) }));
	const todo = figures_todo(db, [code], { days: 3 * 365 }).length;
	return { code, reported, todo, cost: Math.round(todo * FIGURES_COST_EACH * 100) / 100, claude: claude_status(db).enabled, reading: !!g.__tdv_figures_busy?.has(code) };
}

/**
 * Claude reads these tickers' results announcements for their figures (the Financials page's and Settings' "Read
 * them" - never by itself: each costs money), after anything it is reading already. The page is told as each one is.
 * @param {Db} db @param {string[]} codes @param {{ days?: number, names?: Record<string, string> }} [o]
 */
export function read_figures_soon(db, codes, o = {}) {
	const days = o.days ?? 365;
	/** @type {Set<string>} */
	const busy = (g.__tdv_figures_busy ??= new Set());
	const mine = codes.filter((c) => !busy.has(c));
	if (!mine.length) return g.__tdv_figures_chain || Promise.resolve(0);
	for (const c of mine) busy.add(c);
	const names = { ...Object.fromEntries(watched(db).map((x) => [x.code, x.sym.name || x.sym.ticker])), ...(o.names || {}) };
	g.__tdv_figures_chain = (g.__tdv_figures_chain || Promise.resolve())
		.then(() => read_figures(db, figures_todo(db, mine, { days }), { names, on_read: (code) => send_live({ type: 'changed', what: 'news', code }) }))
		.catch((/** @type {any} */ e) => console.warn('Claude reading results:', e?.message))
		.finally(() => {
			for (const c of mine) busy.delete(c);
			send_live({ type: 'changed', what: 'financials', codes: mine });
		});
	return g.__tdv_figures_chain;
}

/**
 * The News tab (the user, 25 Nov 2026: "a news tab that shows all the important news for me"): newest first.
 * Important (the default): every announcement Claude rated high or medium, any company's. All: every
 * announcement of the tickers Claude reads by itself (watched), routine ones too. Each with the symbol to open.
 * @param {Db} db @param {{ all?: boolean, limit?: number, now?: number }} [o]
 */
export function news_feed(db, o = {}) {
	const now = o.now ?? Date.now();
	const w = watched(db);
	/** @type {Map<string, any>} the symbol a ticker opens: the watched one (a holding's own listing), else its London one */
	const sym_of = new Map(w.map((x) => [x.code, x.sym]));
	const codes = w.map((x) => x.code);
	const since = Math.floor(now / 1000) - 365 * 86400;
	const rows = /** @type {any[]} */ (
		o.all
			? codes.length
				? db.prepare(`SELECT a.code, a.id, a.time, a.headline, a.url, a.provider, a.kind FROM announcements a WHERE a.code IN (${codes.map(() => '?').join(',')}) AND a.time > ? ORDER BY a.time DESC LIMIT ?`).all(...codes, since, o.limit ?? 150)
				: []
			: db
					.prepare("SELECT a.code, a.id, a.time, a.headline, a.url, a.provider, a.kind FROM announcements a JOIN announcement_reads r ON r.code = a.code AND r.id = a.id WHERE r.status = 'read' AND r.importance IN ('high', 'medium') AND a.time > ? ORDER BY a.time DESC LIMIT ?")
					.all(since, o.limit ?? 150)
	);
	const items = rows.map((a) => {
		let s = sym_of.get(a.code);
		if (!s) {
			s = london_symbol(db, a.code);
			sym_of.set(a.code, s);
		}
		return { ...a, routine: is_routine(a.headline), read: read_of(db, a.code, a.id), tv_symbol: s?.tv_symbol || `LSE:${a.code}`, name: s?.name || a.code };
	});
	return { items, unseen: news_unseen(db), claude: claude_status(db).enabled };
}

/** Important announcements since the News tab was last opened (the red dot on its icon). @param {Db} db */
export function news_unseen(db) {
	const seen = Number(get_option(db, 'news_seen_at', 0)) || 0;
	/** @type {any} */
	const r = db.prepare("SELECT COUNT(*) AS n FROM announcements a JOIN announcement_reads r ON r.code = a.code AND r.id = a.id WHERE r.status = 'read' AND r.importance IN ('high', 'medium') AND r.read_at > ? AND a.time > ?").get(seen, Math.floor(Date.now() / 1000) - 30 * 86400);
	return r.n;
}

/** The News tab was opened: nothing unseen. @param {Db} db @param {number} [now] */
export function news_seen(db, now = Date.now()) {
	set_option(db, 'news_seen_at', now);
}

register_service('rns', (db) => {
	const g = /** @type {any} */ (globalThis);
	if (g.__tdv_rns_timer) return;
	// headlines sorted by today's rules (a fix to kind_of reaches what was saved before)
	const changed = sort_again(db);
	if (changed) console.log(`RNS: ${changed} announcements sorted again`);
	// the Holdings' announcements, every 6 hours (a new one: told - announce)
	const round = async () => {
		for (const { code, sym } of watched(db)) {
			await refresh_rns(db, sym, { wait: true }).catch((e) => e?.status === 429 || console.warn(`RNS ${code}:`, e?.message));
		}
		// Claude: what's waiting to be told, then the last 90 days not read yet
		await read_soon(db);
	};
	setTimeout(() => round(), 120_000).unref?.();
	g.__tdv_rns_timer = setInterval(() => round(), STALE_MS);
	g.__tdv_rns_timer.unref?.();
});
