// @ts-check
/** @typedef {InstanceType<typeof import('better-sqlite3')>} Db */
/**
 * The ONLY schema (readme_ai.md): used by db.js, the import script and the tests.
 * It is one JS template string, so a SQL comment in it must not contain a backtick.
 *
 * Prices are stored in the symbol's MAIN currency: pence are turned into pounds when they come in
 * (symbols.price_div). Bar times are unix seconds: a daily bar is at
 * 00:00 UTC of its trading day, an intraday bar at its real start.
 */

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- connections and secrets (the password hash, the Telegram bot, Gmail): never sent to a page
CREATE TABLE IF NOT EXISTS options (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL,
    last_seen INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    user_agent TEXT,
    address TEXT
);

CREATE TABLE IF NOT EXISTS symbols (
    id INTEGER PRIMARY KEY,
    tv_symbol TEXT NOT NULL UNIQUE,
    exchange TEXT NOT NULL,
    ticker TEXT NOT NULL,
    name TEXT,
    sec_type TEXT,
    currency TEXT,
    quote_currency TEXT,
    price_div REAL NOT NULL DEFAULT 1,
    source TEXT NOT NULL DEFAULT 'none',
    yahoo_symbol TEXT,
    moex_secid TEXT,
    ibkr_con_id INTEGER,
    ibkr_contract TEXT,
    isin TEXT,
    logo TEXT,
    status TEXT NOT NULL DEFAULT 'new',
    status_note TEXT,
    meta TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS watchlists (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    flag TEXT,
    sort INTEGER NOT NULL DEFAULT 0,
    tv_id INTEGER UNIQUE,
    created_at INTEGER NOT NULL
);

-- a row is a symbol, or a section title (kind = 'section', no symbol)
CREATE TABLE IF NOT EXISTS watchlist_items (
    id INTEGER PRIMARY KEY,
    watchlist_id INTEGER NOT NULL REFERENCES watchlists(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'symbol',
    symbol_id INTEGER REFERENCES symbols(id) ON DELETE CASCADE,
    title TEXT,
    sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS watchlist_items_list ON watchlist_items (watchlist_id, sort);

-- colour flags on symbols (TradingView's red / orange / green... lists)
CREATE TABLE IF NOT EXISTS symbol_flags (
    symbol_id INTEGER PRIMARY KEY REFERENCES symbols(id) ON DELETE CASCADE,
    flag TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bars (
    symbol_id INTEGER NOT NULL,
    tf TEXT NOT NULL,
    t INTEGER NOT NULL,
    o REAL NOT NULL,
    h REAL NOT NULL,
    l REAL NOT NULL,
    c REAL NOT NULL,
    v REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (symbol_id, tf, t)
) WITHOUT ROWID;

-- what has been fetched for a symbol and timeframe, so only what is missing is asked for again
CREATE TABLE IF NOT EXISTS bar_fetches (
    symbol_id INTEGER NOT NULL,
    tf TEXT NOT NULL,
    source TEXT NOT NULL,
    fetched_at INTEGER NOT NULL,
    first_t INTEGER,
    last_t INTEGER,
    PRIMARY KEY (symbol_id, tf)
);

CREATE TABLE IF NOT EXISTS dividends (
    symbol_id INTEGER NOT NULL,
    ex_date TEXT NOT NULL,
    amount REAL NOT NULL,
    source TEXT,
    PRIMARY KEY (symbol_id, ex_date)
);

-- earnings reports (the chart's E markers): Yahoo's calendar, and its next date as each is announced
CREATE TABLE IF NOT EXISTS earnings (
    symbol_id INTEGER NOT NULL REFERENCES symbols(id) ON DELETE CASCADE,
    day INTEGER NOT NULL, -- 00:00 UTC of the day
    time INTEGER NOT NULL,
    eps_estimate REAL,
    eps_actual REAL,
    PRIMARY KEY (symbol_id, day)
) WITHOUT ROWID;

-- dividend payment dates (and an ex-date before its dividend is paid): kept as Yahoo announces them
CREATE TABLE IF NOT EXISTS dividend_dates (
    symbol_id INTEGER NOT NULL REFERENCES symbols(id) ON DELETE CASCADE,
    ex_day INTEGER NOT NULL, -- 00:00 UTC
    pay_day INTEGER, -- 00:00 UTC, when known
    PRIMARY KEY (symbol_id, ex_day)
) WITHOUT ROWID;

-- key stats, EPS and the income statement from Yahoo (the details panel), as Yahoo last gave them
CREATE TABLE IF NOT EXISTS fundamentals (
    symbol_id INTEGER PRIMARY KEY REFERENCES symbols(id) ON DELETE CASCADE,
    data TEXT, -- JSON (yahoo.js parse_fundamentals)
    fetched_at INTEGER NOT NULL,
    error TEXT
);

CREATE TABLE IF NOT EXISTS event_fetches (
    symbol_id INTEGER PRIMARY KEY REFERENCES symbols(id) ON DELETE CASCADE,
    at INTEGER NOT NULL,
    error TEXT
);

CREATE TABLE IF NOT EXISTS splits (
    symbol_id INTEGER NOT NULL,
    date TEXT NOT NULL,
    numerator REAL NOT NULL,
    denominator REAL NOT NULL,
    PRIMARY KEY (symbol_id, date)
);

-- splits the source's prices don't allow for, found elsewhere (splits.js): Yahoo's DEC (New York) has no
-- record of DEC's 1-for-20 of 5 Dec 2023, its London listing DEC.L has. Prices before one are adjusted when
-- read; dividends too when they had not been (adjust_dividends).
CREATE TABLE IF NOT EXISTS found_splits (
    symbol_id INTEGER NOT NULL REFERENCES symbols(id) ON DELETE CASCADE,
    date TEXT NOT NULL, -- YYYY-MM-DD, the first day at the new price
    numerator REAL NOT NULL,
    denominator REAL NOT NULL,
    source TEXT NOT NULL, -- where it was found: another listing (DEC.L), or price jump
    adjust_dividends INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (symbol_id, date)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS split_checks (
    symbol_id INTEGER PRIMARY KEY REFERENCES symbols(id) ON DELETE CASCADE,
    checked_at INTEGER NOT NULL,
    found INTEGER NOT NULL DEFAULT 0
);

-- London company announcements (RNS etc. from Investegate, rns.js), kept by the London ticker (code): NYSE:DEC
-- and LSE:DEC share DEC's. parsed: what a dividend declaration / results notice states (JSON; NULL = not read)
CREATE TABLE IF NOT EXISTS announcements (
    code TEXT NOT NULL,
    id TEXT NOT NULL,
    time INTEGER NOT NULL,
    headline TEXT NOT NULL,
    url TEXT NOT NULL,
    provider TEXT,
    kind TEXT NOT NULL, -- dividend | results_notice | results | other
    parsed TEXT,
    PRIMARY KEY (code, id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS announcements_time ON announcements (code, time);

-- what Claude made of an announcement (rns_reader.js): status read | routine (not asked: a holdings notice ...)
-- | error. points, dates, dividend: JSON. cost: US dollars, worked out from the tokens
CREATE TABLE IF NOT EXISTS announcement_reads (
    code TEXT NOT NULL,
    id TEXT NOT NULL,
    status TEXT NOT NULL,
    importance TEXT,
    summary TEXT,
    points TEXT,
    action TEXT,
    dates TEXT,
    dividend TEXT,
    kind TEXT,
    results TEXT,
    results_day TEXT,
    model TEXT,
    input_tokens INTEGER,
    output_tokens INTEGER,
    cost REAL,
    error TEXT,
    read_at INTEGER NOT NULL,
    PRIMARY KEY (code, id)
) WITHOUT ROWID;

-- announcements to tell the user about once Claude has read them (only the important ones are told)
CREATE TABLE IF NOT EXISTS rns_to_tell (
    code TEXT NOT NULL,
    id TEXT NOT NULL,
    PRIMARY KEY (code, id)
) WITHOUT ROWID;

-- which London tickers Claude reads by itself: the Holdings' unless turned off here, others when turned on
-- (the user: "a check box in the stocks info")
CREATE TABLE IF NOT EXISTS rns_watch (
    code TEXT PRIMARY KEY,
    on_ INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS rns_fetches (
    code TEXT PRIMARY KEY,
    at INTEGER NOT NULL,
    error TEXT
);

-- the user's own notes on a symbol (the details panel; TradingView's Notes)
CREATE TABLE IF NOT EXISTS notes (
    symbol_id INTEGER PRIMARY KEY REFERENCES symbols(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);

-- the latest price of each symbol (the watchlist's Last / Chg / Chg%)
CREATE TABLE IF NOT EXISTS quotes (
    symbol_id INTEGER PRIMARY KEY,
    price REAL,
    prev_close REAL,
    change REAL,
    change_pct REAL,
    volume REAL,
    at INTEGER,
    source TEXT,
    delayed INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS drawings (
    id TEXT PRIMARY KEY,
    symbol_id INTEGER NOT NULL REFERENCES symbols(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    points TEXT NOT NULL,
    style TEXT NOT NULL DEFAULT '{}',
    tv_id TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS drawings_symbol ON drawings (symbol_id);

-- the days a symbol was bought: a hand on its Holdings line. From the user's TradingView hands and IBKR fills.
CREATE TABLE IF NOT EXISTS buy_days (
    symbol_id INTEGER NOT NULL REFERENCES symbols(id) ON DELETE CASCADE,
    day INTEGER NOT NULL, -- unix seconds, 00:00 UTC of the day (a daily bar starts then)
    source TEXT NOT NULL, -- tradingview | ibkr
    PRIMARY KEY (symbol_id, day)
) WITHOUT ROWID;

-- the IBKR account's positions as last read (the Holdings list and the details panel)
CREATE TABLE IF NOT EXISTS positions (
    symbol_id INTEGER PRIMARY KEY REFERENCES symbols(id) ON DELETE CASCADE,
    con_id INTEGER,
    position REAL NOT NULL,
    avg_cost REAL NOT NULL, -- main currency (pounds for London); a bond in % of par
    updated_at INTEGER NOT NULL
);

-- IBKR fills as the gateway reported them (it gives only the day's, so these are kept)
CREATE TABLE IF NOT EXISTS fills (
    exec_id TEXT PRIMARY KEY,
    symbol_id INTEGER NOT NULL REFERENCES symbols(id) ON DELETE CASCADE,
    time INTEGER NOT NULL, -- unix seconds, the day at 00:00 UTC when only the day is known
    side TEXT NOT NULL, -- BOT | SLD
    shares REAL NOT NULL,
    price REAL NOT NULL -- main currency
);
CREATE INDEX IF NOT EXISTS fills_symbol ON fills (symbol_id, time);

CREATE TABLE IF NOT EXISTS alerts (
    id TEXT PRIMARY KEY,
    symbol_id INTEGER NOT NULL REFERENCES symbols(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'price',
    condition TEXT NOT NULL DEFAULT 'crossing',
    value REAL,
    drawing_id TEXT,
    indicator TEXT,
    trigger TEXT NOT NULL DEFAULT 'once',
    expires_at INTEGER,
    message TEXT,
    channels TEXT NOT NULL DEFAULT '{"app":true}',
    active INTEGER NOT NULL DEFAULT 1,
    last_price REAL,
    last_fired_at INTEGER,
    last_fired_bar INTEGER,
    fire_count INTEGER NOT NULL DEFAULT 0,
    stop_reason TEXT,
    tv_id INTEGER UNIQUE,
    tv_raw TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS alerts_symbol ON alerts (symbol_id);

CREATE TABLE IF NOT EXISTS alert_events (
    id INTEGER PRIMARY KEY,
    alert_id TEXT NOT NULL,
    symbol_id INTEGER NOT NULL,
    fired_at INTEGER NOT NULL,
    price REAL,
    message TEXT,
    seen INTEGER NOT NULL DEFAULT 0,
    sent TEXT
);
CREATE INDEX IF NOT EXISTS alert_events_time ON alert_events (fired_at);

-- every Claude answer paid for (Settings' "this month"): one row a call, so a re-read adds, never replaces
CREATE TABLE IF NOT EXISTS claude_spend (
    at INTEGER NOT NULL,
    code TEXT,
    id TEXT,
    input_tokens INTEGER,
    output_tokens INTEGER,
    cost REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS claude_spend_at ON claude_spend (at);
`;

/** Columns added after a table was first made: [table, column, type] - added to a database made before. */
const ADDED = [
	// Claude's kind of announcement, the period's figures, a results date (25 Nov 2026)
	['announcement_reads', 'kind', 'TEXT'],
	['announcement_reads', 'results', 'TEXT'],
	['announcement_reads', 'results_day', 'TEXT']
];

/** @param {Db} db */
export function init_schema(db) {
	db.pragma('foreign_keys = ON');
	db.exec(SCHEMA);
	for (const [table, column, type] of ADDED) {
		const has = /** @type {{ name: string }[]} */ (db.prepare(`PRAGMA table_info(${table})`).all()).some((c) => c.name === column);
		if (!has) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
	}
	// the spend log is new (25 Nov 2026): it starts with the reads paid for before it
	if (!db.prepare('SELECT 1 FROM claude_spend LIMIT 1').get())
		db.exec("INSERT INTO claude_spend (at, code, id, input_tokens, output_tokens, cost) SELECT read_at, code, id, input_tokens, output_tokens, cost FROM announcement_reads WHERE cost > 0");
}

/**
 * A fresh in-memory database with the schema (tests, and the route test helper).
 * @returns {Promise<Db>}
 */
export async function memory_db() {
	const { default: Database } = await import('better-sqlite3');
	const db = new Database(':memory:');
	init_schema(db);
	return db;
}
