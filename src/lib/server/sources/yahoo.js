// @ts-check
/**
 * Yahoo Finance (unofficial, free, no key): daily and intraday bars, dividends and splits (the chart API),
 * many quotes in one request (spark), and symbol search. Prices come back in the quote currency - pence for
 * London - and are divided here (units.js), so everything after this is in the main currency.
 *
 * Bar times: a daily (or longer) bar is put at 00:00 UTC of its trading day in the exchange's own time zone
 * (Yahoo stamps it at the market open); an intraday bar keeps its real start (unix seconds).
 */
import { get } from './http.js';
import { main_currency } from './units.js';

const BASE = 'https://query1.finance.yahoo.com';

/** Yahoo's intervals for our timeframes, and how far back each may go. */
export const INTERVALS = {
	'1m': { interval: '1m', max_days: 7 },
	'5m': { interval: '5m', max_days: 59 },
	'15m': { interval: '15m', max_days: 59 },
	'30m': { interval: '30m', max_days: 59 },
	'1h': { interval: '60m', max_days: 729 },
	'1D': { interval: '1d', max_days: 365 * 60 }
};

/** @typedef {{ t: number, o: number, h: number, l: number, c: number, v: number }} Bar */

/**
 * @typedef {object} ChartResult
 * @property {Bar[]} bars
 * @property {{ ex_date: string, amount: number }[]} dividends
 * @property {{ date: string, numerator: number, denominator: number }[]} splits
 * @property {{ symbol: string, quote_currency: string, currency: string, div: number, name: string, exchange: string, instrument: string, time_zone: string, gmtoffset: number, price: number | null, prev_close: number | null }} meta
 */

/** @param {number} t unix seconds @param {number} offset the exchange's offset from UTC, seconds */
const day_of = (t, offset) => Math.floor((t + offset) / 86400) * 86400;
/** @param {number} t */
const ymd = (t) => new Date(t * 1000).toISOString().slice(0, 10);
/** @param {number} x @param {number} div */
const fix = (x, div) => (div === 1 ? x : Math.round((x / div) * 1e8) / 1e8);

/**
 * Turns Yahoo's chart answer into bars / dividends / splits in the main currency. (Pure - tested.)
 * @param {any} json @param {string} tf
 * @returns {ChartResult}
 */
export function parse_chart(json, tf) {
	const r = json?.chart?.result?.[0];
	if (!r) {
		const why = json?.chart?.error?.description || 'no data';
		throw Object.assign(new Error(`Yahoo: ${why}`), { status: 404 });
	}
	const m = r.meta || {};
	const { currency, div } = main_currency(m.currency);
	const offset = Number(m.gmtoffset || 0);
	const daily = !/m$|h$/.test(tf);
	const q = r.indicators?.quote?.[0] || {};
	/** @type {Bar[]} */
	const bars = [];
	const ts = r.timestamp || [];
	for (let i = 0; i < ts.length; i++) {
		const o = q.open?.[i];
		const h = q.high?.[i];
		const l = q.low?.[i];
		const c = q.close?.[i];
		if (o == null || h == null || l == null || c == null) continue;
		const t = daily ? day_of(ts[i], offset) : ts[i];
		const bar = { t, o: fix(o, div), h: fix(h, div), l: fix(l, div), c: fix(c, div), v: Number(q.volume?.[i] || 0) };
		// Yahoo sometimes repeats the last day (a live bar stamped differently): the later one wins
		if (bars.length && bars[bars.length - 1].t === t) bars[bars.length - 1] = bar;
		else bars.push(bar);
	}
	const dividends = Object.values(r.events?.dividends || {})
		.map((/** @type {any} */ d) => ({ ex_date: ymd(day_of(d.date, offset)), amount: fix(Number(d.amount), div) }))
		.filter((d) => d.amount > 0)
		.sort((a, b) => a.ex_date.localeCompare(b.ex_date));
	const splits = Object.values(r.events?.splits || {})
		.map((/** @type {any} */ s) => ({ date: ymd(day_of(s.date, offset)), numerator: Number(s.numerator), denominator: Number(s.denominator) }))
		.filter((s) => s.numerator > 0 && s.denominator > 0)
		.sort((a, b) => a.date.localeCompare(b.date));
	return {
		bars,
		dividends,
		splits,
		meta: {
			symbol: m.symbol,
			quote_currency: m.currency || '',
			currency,
			div,
			name: m.longName || m.shortName || '',
			exchange: m.fullExchangeName || m.exchangeName || '',
			instrument: m.instrumentType || '',
			time_zone: m.exchangeTimezoneName || '',
			gmtoffset: offset,
			price: m.regularMarketPrice != null ? fix(m.regularMarketPrice, div) : null,
			prev_close: m.chartPreviousClose != null ? fix(m.chartPreviousClose, div) : null
		}
	};
}

/**
 * Bars (and dividends / splits) from `from` to `to` (unix seconds).
 * @param {string} symbol Yahoo's @param {string} tf one of INTERVALS @param {number} from @param {number} to
 * @returns {Promise<ChartResult>}
 */
export async function chart(symbol, tf, from, to) {
	const iv = /** @type {any} */ (INTERVALS)[tf];
	if (!iv) throw new Error(`Yahoo has no ${tf} bars`);
	const earliest = to - iv.max_days * 86400;
	const p1 = Math.max(Math.floor(from), earliest);
	const url = `${BASE}/v8/finance/chart/${encodeURIComponent(symbol)}?period1=${p1}&period2=${Math.ceil(to)}&interval=${iv.interval}&events=div%2Csplits&includePrePost=false`;
	return parse_chart(await get(url), tf);
}

/**
 * What Yahoo knows about a symbol (to match an imported one): currency, name, exchange, or null if none.
 * @param {string} symbol
 */
export async function meta(symbol) {
	try {
		const r = parse_chart(await get(`${BASE}/v8/finance/chart/${encodeURIComponent(symbol)}?range=5d&interval=1d`), '1D');
		return r.meta.quote_currency || r.bars.length ? r.meta : null;
	} catch (/** @type {any} */ e) {
		if (e.status === 404 || e.status === 400) return null;
		throw e;
	}
}

/**
 * Turns a spark answer into quotes in the main currency. (Pure - tested.)
 * @param {any} json
 * @returns {Record<string, { price: number, prev_close: number | null, change: number | null, change_pct: number | null, volume: number | null, at: number }>}
 */
export function parse_spark(json) {
	/** @type {Record<string, any>} */
	const out = {};
	for (const r of json?.spark?.result || []) {
		const m = r?.response?.[0]?.meta;
		if (!m || m.regularMarketPrice == null) continue;
		const { div } = main_currency(m.currency);
		const price = fix(m.regularMarketPrice, div);
		const prev = m.chartPreviousClose != null ? fix(m.chartPreviousClose, div) : m.previousClose != null ? fix(m.previousClose, div) : null;
		// the change from yesterday's close (Yahoo's own fulldayChange disagreed with TradingView: DEC -0.05 vs
		// -0.10 on 24 Nov 2026, while its percentage agreed); fulldayChange only when there's no close
		const change = prev != null ? Math.round((price - prev) * 1e8) / 1e8 : m.fulldayChange != null ? fix(m.fulldayChange, div) : null;
		const change_pct = m.regularMarketChangePercent ?? m.fulldayChangePercent ?? (prev ? ((price - prev) / prev) * 100 : null);
		// the day's open / high / low: a candle for a day Yahoo's daily bars don't have yet (London lags a day)
		const opens = r.response[0].indicators?.quote?.[0]?.open || r.response[0].indicators?.quote?.[0]?.close || [];
		const first = opens.find((/** @type {any} */ x) => x != null);
		out[r.symbol] = {
			price,
			prev_close: prev,
			change,
			change_pct,
			volume: m.regularMarketVolume ?? null,
			at: Number(m.regularMarketTime || 0),
			open: first != null ? fix(first, div) : null,
			high: m.regularMarketDayHigh != null ? fix(m.regularMarketDayHigh, div) : null,
			low: m.regularMarketDayLow != null ? fix(m.regularMarketDayLow, div) : null
		};
	}
	return out;
}

/** Latest quotes for up to 20 symbols in one request. @param {string[]} symbols */
export async function quotes(symbols) {
	if (!symbols.length) return {};
	const url = `${BASE}/v7/finance/spark?symbols=${symbols.map(encodeURIComponent).join(',')}&range=1d&interval=5m`;
	return parse_spark(await get(url));
}

/**
 * Symbol search. @param {string} q
 * @returns {Promise<{ symbol: string, name: string, exchange: string, type: string }[]>}
 */
export async function search(q) {
	const json = await get(`https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=15&newsCount=0&listsCount=0`);
	return (json?.quotes || [])
		.filter((/** @type {any} */ x) => x.symbol && x.isYahooFinance !== false)
		.map((/** @type {any} */ x) => ({ symbol: x.symbol, name: x.longname || x.shortname || '', exchange: x.exchange || '', type: x.quoteType || '' }));
}

// ---- earnings and dividend dates (the chart's E and D markers) -----------------------------------------------
// Yahoo's quoteSummary and its calendar want a cookie and a "crumb" (checked 24 Nov 2026): the cookie comes from
// fc.yahoo.com, the crumb from /v1/test/getcrumb with it. Kept on globalThis for 6 hours, made again on a 401.

/** @param {boolean} [fresh] @returns {Promise<{ cookie: string, crumb: string }>} */
async function session(fresh = false) {
	const g = /** @type {any} */ (globalThis);
	const s = g.__tdv_yahoo_session;
	if (!fresh && s && Date.now() - s.at < 6 * 3600_000) return s;
	const res = await get('https://fc.yahoo.com', { raw: true });
	const cookie = (res.headers.getSetCookie?.() || []).map((/** @type {string} */ c) => c.split(';')[0]).join('; ');
	const crumb = String(await get(`${BASE}/v1/test/getcrumb`, { text: true, headers: { Cookie: cookie } })).trim();
	if (!crumb || /[<{\s]/.test(crumb)) throw new Error('Yahoo gave no crumb');
	g.__tdv_yahoo_session = { cookie, crumb, at: Date.now() };
	return g.__tdv_yahoo_session;
}

/** A call that needs the crumb; once more with a new one after a 401. @param {(s: { cookie: string, crumb: string }) => Promise<any>} call */
async function with_crumb(call) {
	try {
		return await call(await session());
	} catch (/** @type {any} */ e) {
		if (e.status !== 401 && e.status !== 403) throw e;
		return call(await session(true));
	}
}

/**
 * quoteSummary calendarEvents -> the next earnings date(s), the next ex-dividend date and payment date. (Pure -
 * tested.) Times are unix seconds.
 * @param {any} json @returns {{ earnings: number[], ex_dividend: number | null, pay_date: number | null }}
 */
export function parse_calendar(json) {
	const c = json?.quoteSummary?.result?.[0]?.calendarEvents || {};
	const t = (/** @type {any} */ x) => (Number.isFinite(x?.raw) ? x.raw : null);
	return {
		earnings: (c.earnings?.earningsDate || []).map(t).filter((/** @type {any} */ x) => x != null),
		ex_dividend: t(c.exDividendDate),
		pay_date: t(c.dividendDate)
	};
}

/** @param {string} symbol Yahoo's */
export async function calendar(symbol) {
	return parse_calendar(await with_crumb((s) => get(`${BASE}/v10/finance/quoteSummary/${encodeURIComponent(symbol)}?modules=calendarEvents&crumb=${encodeURIComponent(s.crumb)}`, { headers: { Cookie: s.cookie } })));
}

/**
 * Yahoo's earnings calendar -> the reports (event type 2, "Earnings"; 1, the call, where a day has no report).
 * (Pure - tested.) Its data stopped in May 2025 (checked 24 Nov 2026); later dates come from calendar().
 * @param {any} json @returns {{ time: number, eps_estimate: number | null, eps_actual: number | null }[]}
 */
export function parse_earnings(json) {
	const doc = json?.finance?.result?.[0]?.documents?.[0];
	const cols = (doc?.columns || []).map((/** @type {any} */ c) => c.id);
	const at = (/** @type {string} */ k) => cols.indexOf(k);
	/** @type {Map<number, { time: number, eps_estimate: number | null, eps_actual: number | null, type: string }>} */
	const by_day = new Map();
	for (const r of doc?.rows || []) {
		const type = String(r[at('eventtype')]);
		const time = Math.floor(Date.parse(r[at('startdatetime')]) / 1000);
		if (!['1', '2'].includes(type) || !Number.isFinite(time)) continue;
		const day = Math.floor(time / 86400);
		const num = (/** @type {any} */ x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
		const row = { time, eps_estimate: num(r[at('epsestimate')]), eps_actual: num(r[at('epsactual')]), type };
		const was = by_day.get(day);
		if (!was || (was.type !== '2' && type === '2')) by_day.set(day, row);
	}
	return [...by_day.values()].sort((a, b) => a.time - b.time).map(({ type: _, ...x }) => x);
}

/** @param {string} symbol Yahoo's */
export async function earnings(symbol) {
	const body = JSON.stringify({
		size: 100,
		query: { operator: 'eq', operands: ['ticker', symbol] },
		sortField: 'startdatetime',
		sortType: 'DESC',
		entityIdType: 'earnings',
		includeFields: ['startdatetime', 'eventtype', 'epsestimate', 'epsactual']
	});
	return parse_earnings(await with_crumb((s) => get(`${BASE}/v1/finance/visualization?lang=en-US&region=US&crumb=${encodeURIComponent(s.crumb)}`, { method: 'POST', body, headers: { Cookie: s.cookie } })));
}

// ---- key stats, EPS and the income statement (the symbol details panel) --------------------------------------

/** @param {any} x Yahoo's { raw, fmt } (or {} when it has none) @returns {number | null} */
const raw_of = (x) => (typeof x?.raw === 'number' && Number.isFinite(x.raw) ? x.raw : typeof x === 'number' && Number.isFinite(x) ? x : null);

/**
 * quoteSummary (price, summaryDetail, defaultKeyStatistics, earnings) + fundamentals-timeseries -> what the
 * details panel shows. (Pure - tested.) Market cap is in the main currency (checked 24 Nov 2026: SEIT.L's
 * 332M is pounds, though its price is in pence); EPS and the income statement are in `financial_currency`.
 * @param {any} summary @param {any} series
 */
export function parse_fundamentals(summary, series) {
	const r = summary?.quoteSummary?.result?.[0] || {};
	const sd = r.summaryDetail || {};
	const ks = r.defaultKeyStatistics || {};
	const ec = r.earnings?.earningsChart || {};
	/** @type {Record<string, { date: string, value: number }[]>} */
	const ts = {};
	for (const s of series?.timeseries?.result || []) {
		const k = s?.meta?.type?.[0];
		if (!k) continue;
		ts[k] = (s[k] || []).filter((/** @type {any} */ x) => x && raw_of(x.reportedValue) != null).map((/** @type {any} */ x) => ({ date: String(x.asOfDate), value: /** @type {number} */ (raw_of(x.reportedValue)) }));
	}
	/** @param {string} rev @param {string} net */
	const statement = (rev, net) => {
		const dates = [...new Set([...(ts[rev] || []), ...(ts[net] || [])].map((x) => x.date))].sort();
		return dates.map((date) => ({ date, revenue: ts[rev]?.find((x) => x.date === date)?.value ?? null, net_income: ts[net]?.find((x) => x.date === date)?.value ?? null }));
	};
	/** the Financials page's table: every line Yahoo has, by period end @param {'annual' | 'quarterly'} p */
	const lines = (p) => {
		const dates = [...new Set(Object.entries(ts).filter(([k]) => k.startsWith(p)).flatMap(([, v]) => v.map((x) => x.date)))].sort();
		return dates.map((date) => Object.fromEntries([['date', date], ...Object.entries(STATEMENT_LINES).map(([name, key]) => [key, ts[`${p}${name}`]?.find((x) => x.date === date)?.value ?? null])]));
	};
	const currency_of = (/** @type {string} */ k) => (series?.timeseries?.result || []).find((/** @type {any} */ s) => s?.meta?.type?.[0] === k)?.[k]?.find((/** @type {any} */ x) => x?.currencyCode)?.currencyCode;
	return {
		market_cap: raw_of(r.price?.marketCap) ?? raw_of(sd.marketCap),
		dividend_rate: raw_of(sd.dividendRate),
		// dividends / earnings, as a fraction (TradingView's "Payout ratio (TTM)")
		payout_ratio: raw_of(sd.payoutRatio),
		pe: raw_of(sd.trailingPE),
		eps_ttm: raw_of(ks.trailingEps),
		float_shares: raw_of(ks.floatShares),
		beta: raw_of(sd.beta) ?? raw_of(ks.beta),
		financial_currency: r.earnings?.financialCurrency || currency_of('annualTotalRevenue') || null,
		eps: (ec.quarterly || []).map((/** @type {any} */ q) => ({ period: String(q.date), actual: raw_of(q.actual), estimate: raw_of(q.estimate) })),
		eps_next: raw_of(ec.currentQuarterEstimate) != null ? { period: `${ec.currentQuarterEstimateDate || ''}${ec.currentQuarterEstimateYear || ''}`, estimate: raw_of(ec.currentQuarterEstimate) } : null,
		income: { annual: statement('annualTotalRevenue', 'annualNetIncome'), quarterly: statement('quarterlyTotalRevenue', 'quarterlyNetIncome') },
		statements: { annual: lines('annual'), quarterly: lines('quarterly') }
	};
}

/** Yahoo's statement lines (its fundamentals-timeseries names, checked 25 Nov 2026) -> ours */
export const STATEMENT_LINES = {
	TotalRevenue: 'revenue',
	GrossProfit: 'gross_profit',
	OperatingIncome: 'operating_income',
	EBITDA: 'ebitda',
	PretaxIncome: 'pretax_income',
	NetIncome: 'net_income',
	BasicEPS: 'basic_eps',
	DilutedEPS: 'diluted_eps',
	TotalAssets: 'total_assets',
	TotalDebt: 'total_debt',
	NetDebt: 'net_debt',
	CashAndCashEquivalents: 'cash',
	StockholdersEquity: 'equity',
	OperatingCashFlow: 'operating_cash_flow',
	CapitalExpenditure: 'capex',
	FreeCashFlow: 'free_cash_flow',
	CashDividendsPaid: 'dividends_paid',
	OrdinarySharesNumber: 'shares'
};

/** @param {string} symbol Yahoo's */
export async function fundamentals(symbol) {
	const s = encodeURIComponent(symbol);
	const to = Math.floor(Date.now() / 1000);
	const [summary, series] = await with_crumb((c) =>
		Promise.all([
			get(`${BASE}/v10/finance/quoteSummary/${s}?modules=price,summaryDetail,defaultKeyStatistics,earnings&crumb=${encodeURIComponent(c.crumb)}`, { headers: { Cookie: c.cookie } }),
			get(`${BASE}/ws/fundamentals-timeseries/v1/finance/timeseries/${s}?symbol=${s}&type=${Object.keys(STATEMENT_LINES).flatMap((n) => [`annual${n}`, `quarterly${n}`]).join(',')}&period1=${to - 7 * 365 * 86400}&period2=${to}&crumb=${encodeURIComponent(c.crumb)}`, { headers: { Cookie: c.cookie } })
		])
	);
	return parse_fundamentals(summary, series);
}
