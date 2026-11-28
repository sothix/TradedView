// @ts-check
/**
 * When each exchange trades, so prices are asked for every 30 seconds only while it does (the user, 24 Nov 2026:
 * "slow it down when the markets are closed"). Times are the exchange's own, in its time zone (summer time
 * included). Public holidays are not known: on one the market counts as open.
 *
 * Three kinds:
 *  - a trading day: `days` (1 = Monday ... 7 = Sunday), `open` / `close` in minutes after midnight
 *  - nearly round the clock (currencies, futures, TradingView's indices): open except from `shut` to `reopen`
 *    each weekend - [day, minute] pairs
 *  - always (crypto)
 * An exchange not listed counts as always open (asked as before), never as shut.
 */

const WEEKDAYS = [1, 2, 3, 4, 5];
const hm = (/** @type {number} */ h, /** @type {number} */ m = 0) => h * 60 + m;

/**
 * @typedef {{ tz: string, days: number[], open: number, close: number }} Session
 * @typedef {{ tz: string, shut: [number, number], reopen: [number, number] }} Weekly
 * @typedef {{ always: true }} Always
 * @typedef {Session | Weekly | Always} Market
 */

/** @type {Record<string, Market>} */
export const MARKETS = {
	us: { tz: 'America/New_York', days: WEEKDAYS, open: hm(9, 30), close: hm(16) },
	canada: { tz: 'America/Toronto', days: WEEKDAYS, open: hm(9, 30), close: hm(16) },
	london: { tz: 'Europe/London', days: WEEKDAYS, open: hm(8), close: hm(16, 35) },
	europe: { tz: 'Europe/Paris', days: WEEKDAYS, open: hm(9), close: hm(17, 35) },
	frankfurt: { tz: 'Europe/Berlin', days: WEEKDAYS, open: hm(8), close: hm(22) },
	madrid: { tz: 'Europe/Madrid', days: WEEKDAYS, open: hm(9), close: hm(17, 35) },
	istanbul: { tz: 'Europe/Istanbul', days: WEEKDAYS, open: hm(10), close: hm(18, 10) },
	moscow: { tz: 'Europe/Moscow', days: WEEKDAYS, open: hm(6, 50), close: hm(23, 50) },
	sydney: { tz: 'Australia/Sydney', days: WEEKDAYS, open: hm(10), close: hm(16, 12) },
	hong_kong: { tz: 'Asia/Hong_Kong', days: WEEKDAYS, open: hm(9, 30), close: hm(16, 10) },
	shanghai: { tz: 'Asia/Shanghai', days: WEEKDAYS, open: hm(9, 30), close: hm(15) },
	india: { tz: 'Asia/Kolkata', days: WEEKDAYS, open: hm(9, 15), close: hm(15, 30) },
	saudi: { tz: 'Asia/Riyadh', days: [7, 1, 2, 3, 4], open: hm(10), close: hm(15, 10) },
	// Friday 17:00 to Sunday 17:00 New York (currencies; CME futures reopen at 18:00)
	round_the_clock: { tz: 'America/New_York', shut: [5, hm(17)], reopen: [7, hm(17)] },
	ice_europe: { tz: 'Europe/London', shut: [5, hm(23)], reopen: [7, hm(23)] },
	crypto: { always: true }
};

/** TradingView's exchange names -> their market */
export const EXCHANGE_MARKET = {
	NYSE: 'us', NASDAQ: 'us', AMEX: 'us', ARCA: 'us', BATS: 'us', OTC: 'us', CBOE: 'us', SP: 'us', DJ: 'us',
	TSX: 'canada', TSXV: 'canada', NEO: 'canada', CSE: 'canada',
	LSE: 'london', LSIN: 'london', AQUIS: 'london',
	EURONEXT: 'europe', XETR: 'frankfurt', FWB: 'frankfurt', BME: 'madrid', BIST: 'istanbul', RUS: 'moscow', MOEX: 'moscow',
	ASX: 'sydney', HKEX: 'hong_kong', SSE: 'shanghai', SZSE: 'shanghai', NSE: 'india', BSE: 'india', TADAWUL: 'saudi',
	FX: 'round_the_clock', FX_IDC: 'round_the_clock', OANDA: 'round_the_clock', TVC: 'round_the_clock', NYMEX: 'round_the_clock', COMEX: 'round_the_clock', CBOT: 'round_the_clock', CME: 'round_the_clock',
	ICEEUR: 'ice_europe',
	BINANCE: 'crypto', BITSTAMP: 'crypto', COINBASE: 'crypto', KRAKEN: 'crypto', CRYPTO: 'crypto'
};

const DOW = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
/** @type {Map<string, Intl.DateTimeFormat>} */
const formats = new Map();

/** The day (1 = Monday) and the minute of the day at a time, in a time zone. @param {string} tz @param {number} now ms */
export function local_time(tz, now) {
	let f = formats.get(tz);
	if (!f) formats.set(tz, (f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })));
	const parts = Object.fromEntries(f.formatToParts(new Date(now)).map((p) => [p.type, p.value]));
	return { day: /** @type {any} */ (DOW)[parts.weekday], minute: Number(parts.hour) * 60 + Number(parts.minute) };
}

/**
 * Is the exchange trading at `now` - from `before` minutes ahead of its open to `after` minutes past its close
 * (the closing price settles)? (Pure - tested.)
 * @param {string} exchange TradingView's name @param {number} now ms @param {{ before?: number, after?: number }} [o]
 */
export function market_open(exchange, now, o = {}) {
	const before = o.before ?? 15;
	const after = o.after ?? 30;
	const key = /** @type {Record<string, string>} */ (EXCHANGE_MARKET)[String(exchange || '').toUpperCase()];
	const m = key ? MARKETS[key] : undefined;
	if (!m || 'always' in m) return true;
	const t = local_time(m.tz, now);
	if ('days' in m) return m.days.includes(t.day) && t.minute >= m.open - before && t.minute <= m.close + after;
	// round the clock: shut only from `shut` (+ after) to `reopen` (- before), in minutes of the week
	const week = (/** @type {[number, number]} */ [d, min]) => (d - 1) * 1440 + min;
	const at = week([t.day, t.minute]);
	const from = week(m.shut) + after;
	const to = week(m.reopen) - before;
	return !(at >= from && at < to);
}
