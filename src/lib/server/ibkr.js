// @ts-check
/**
 * IB Gateway (e.g. the heshiming/ibga Docker container - it signs in by itself with the TOTP key). ONE
 * connection per server, kept on globalThis: Vite's hot reload must not open a second one, which IBKR refuses
 * when it has the same client id (readme_ai.md rule 9). It reconnects by itself after the gateway's daily
 * restart.
 *
 * **READ-ONLY** (readme_ai.md rule 10): contract details, historical bars, market data and positions. No order
 * call is made anywhere - `tests/ibkr.test.js` checks this file never names one.
 *
 * Bonds: daily MIDPOINT bars (a bond has no TRADES bars), priced in % of par. London shares come in pence:
 * divided by the contract's `priceMagnifier` (100), so the database is in pounds like everything else.
 */
import { IBKR } from './config.js';
import { register_service } from './services.js';

/** @typedef {{ state: 'off' | 'connecting' | 'connected' | 'disconnected', since: number, error: string, account_data: boolean }} IbkrStatus */

const g = /** @type {any} */ (globalThis);
/** @type {{ api: any, status: IbkrStatus, subs: Map<string, any>, listeners: Set<(s: IbkrStatus) => void> }} */
const ib = g.__tdv_ibkr || (g.__tdv_ibkr = { api: null, status: { state: 'off', since: Date.now(), error: '', account_data: false }, subs: new Map(), listeners: new Set() });

/** @returns {IbkrStatus} */
export function ibkr_status() {
	return { ...ib.status };
}

/** @param {(s: IbkrStatus) => void} fn @returns {() => void} */
export function on_ibkr_status(fn) {
	ib.listeners.add(fn);
	return () => ib.listeners.delete(fn);
}

/** @param {Partial<IbkrStatus>} change */
function set_status(change) {
	const before = ib.status.state;
	ib.status = { ...ib.status, ...change };
	if (change.state && change.state !== before) ib.status.since = Date.now();
	for (const fn of ib.listeners) {
		try {
			fn(ibkr_status());
		} catch (e) {
			console.error(e);
		}
	}
}

/** For tests: a stand-in for @stoqey/ib's IBApiNext. @param {any} api */
export function use_ibkr_api(api) {
	ib.api = api;
	set_status({ state: api ? 'connected' : 'off', error: '' });
}

export const is_connected = () => ib.status.state === 'connected' && !!ib.api;

/** Connects (once per server) and keeps reconnecting. */
export async function connect_ibkr() {
	if (!IBKR.enabled || ib.api) return;
	const { IBApiNext, ConnectionState } = await import('@stoqey/ib');
	const quiet = { debug() {}, info() {}, warn() {}, error: (/** @type {any} */ tag, /** @type {any} */ msg) => (ib.status.error = String(msg || tag || '')) };
	const api = new IBApiNext({ host: IBKR.host, port: IBKR.port, reconnectInterval: 30000, connectionWatchdogInterval: 60, maxReqPerSec: 20, logger: quiet });
	ib.api = api;
	set_status({ state: 'connecting', error: '' });
	api.connectionState.subscribe((/** @type {number} */ s) => {
		set_status({ state: s === ConnectionState.Connected ? 'connected' : s === ConnectionState.Connecting ? 'connecting' : 'disconnected' });
		// live data where the account has it; otherwise IBKR's delayed data instead of nothing
		if (s === ConnectionState.Connected) api.setMarketDataType(3);
	});
	api.error.subscribe((/** @type {any} */ e) => {
		// 2104 / 2106 / 2158: "market data farm connection is OK" - not errors
		if ([2104, 2106, 2107, 2108, 2158].includes(e?.code)) return;
		set_status({ error: `${e?.code ?? ''} ${e?.error?.message || e?.message || ''}`.trim() });
	});
	api.connect(IBKR.client_id);
}

register_service('ibkr', () => {
	connect_ibkr().catch((e) => set_status({ state: 'disconnected', error: String(e?.message || e) }));
});

/**
 * The IBKR contract for a symbols row: a bond by its contract id, a stock from its hint.
 * @param {any} sym
 */
export function contract_of(sym) {
	if (sym.ibkr_con_id) return { conId: sym.ibkr_con_id, exchange: 'SMART', secType: sym.sec_type === 'bond' ? 'BOND' : 'STK' };
	const hint = sym.ibkr_contract ? JSON.parse(sym.ibkr_contract) : null;
	if (!hint) return null;
	return { symbol: hint.symbol, secType: hint.sec_type || 'STK', exchange: hint.exchange || 'SMART', primaryExch: hint.primary_exchange, currency: hint.currency };
}

/**
 * Looks up a contract (a bond by ISIN, or a stock hint) and returns its id and price magnifier.
 * @param {any} sym @returns {Promise<{ con_id: number, magnifier: number, name: string } | null>}
 */
export async function find_contract(sym) {
	if (!is_connected()) return null;
	/** @param {any} d */
	const found = (d) => (d?.contract?.conId ? { con_id: d.contract.conId, magnifier: Number(d.priceMagnifier || 1) || 1, name: d.longName || d.descAppend || '' } : null);
	if (sym.ibkr_con_id) return found((await ib.api.getContractDetails({ conId: sym.ibkr_con_id, exchange: 'SMART' }))?.[0]);
	if (sym.sec_type === 'bond' && sym.isin) {
		// IBKR finds no bond by ISIN: its issuer's bonds are asked for and the ISIN picked out (checked
		// 24 Nov 2026 with FINRA bonds).
		const issuer = String(sym.ticker || '').replace(/\d+$/, '');
		const all = await ib.api.getContractDetails({ symbol: issuer, secType: 'BOND', exchange: 'SMART', currency: sym.currency || 'USD' });
		return found((all || []).find((/** @type {any} */ d) => (d.secIdList || []).some((/** @type {any} */ x) => x.value === sym.isin)));
	}
	const c = contract_of(sym);
	return c ? found((await ib.api.getContractDetails(c))?.[0]) : null;
}

/** our timeframes -> IBKR bar sizes and how much to ask for at once */
export const BAR_SIZES = {
	'1m': { size: '1 min', duration: '1 W' },
	'5m': { size: '5 mins', duration: '1 M' },
	'15m': { size: '15 mins', duration: '1 M' },
	'30m': { size: '30 mins', duration: '1 M' },
	'1h': { size: '1 hour', duration: '1 Y' },
	'1D': { size: '1 day', duration: '20 Y' }
};

/**
 * IBKR's bars into ours (pure - tested): daily 'YYYYMMDD' -> 00:00 UTC of that day; intraday epoch seconds.
 * @param {any[]} bars @param {string} tf @param {number} magnifier
 * @returns {import('./sources/yahoo.js').Bar[]}
 */
export function parse_ibkr_bars(bars, tf, magnifier = 1) {
	const m = magnifier || 1;
	const fix = (/** @type {number} */ x) => (m === 1 ? x : Math.round((x / m) * 1e8) / 1e8);
	return (bars || [])
		.filter((b) => b && b.open != null && b.close != null)
		.map((b) => {
			const s = String(b.time);
			const t = /^\d{8}$/.test(s) ? Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)) / 1000 : Number(s.split(' ')[0]);
			return { t: tf === '1D' && !/^\d{8}$/.test(s) ? Math.floor(t / 86400) * 86400 : t, o: fix(b.open), h: fix(b.high), l: fix(b.low), c: fix(b.close), v: Number(b.volume > 0 ? b.volume : 0) };
		});
}

/**
 * Historical bars for a symbol. @param {any} sym @param {string} tf
 * @returns {Promise<import('./sources/yahoo.js').Bar[]>}
 */
export async function ibkr_bars(sym, tf, from = 0, now = Date.now()) {
	if (!is_connected()) throw Object.assign(new Error('IBKR is not connected'), { status: 503 });
	const c = contract_of(sym);
	const bs = /** @type {any} */ (BAR_SIZES)[tf];
	if (!c || !bs) throw new Error(`No IBKR ${tf} bars for ${sym.tv_symbol}`);
	const bond = sym.sec_type === 'bond';
	const what = bond ? 'MIDPOINT' : 'TRADES';
	const duration = ibkr_duration(bs.duration, bond && tf === '1D', from, now);
	const bars = await within(HISTORY_WAIT_MS, ib.api.getHistoricalData(c, undefined, duration, bs.size, what, 1, 2), `IBKR took over ${HISTORY_WAIT_MS / 1000}s to send ${sym.ticker || sym.tv_symbol}'s prices`);
	return parse_ibkr_bars(bars, tf, ibkr_magnifier(sym));
}

/** IBKR's history can be slow (a bond's 3 years: about a minute, 25 Nov 2026) - and one that never comes must not hold a chart for ever */
const HISTORY_WAIT_MS = 120_000;

/** @template T @param {number} ms @param {Promise<T>} p @param {string} what @returns {Promise<T>} */
function within(ms, p, what) {
	/** @type {any} */
	let timer;
	const late = new Promise((_, no) => {
		timer = setTimeout(() => no(Object.assign(new Error(what), { status: 504 })), ms);
		timer.unref?.();
	});
	return /** @type {Promise<T>} */ (Promise.race([p, late]).finally(() => clearTimeout(timer)));
}

/**
 * How much history to ask IBKR for (pure - tested): the first time all of it (a bond's 3 years - its history is
 * short, and 20 years took ~20 s), afterwards only the days since `from` (unix s) - a bond's 3 years took about a
 * minute on 25 Nov 2026, its last two weeks a moment.
 * @param {string} all the bar size's usual duration @param {boolean} bond_daily @param {number} from @param {number} now ms
 */
export function ibkr_duration(all, bond_daily, from, now) {
	const first = bond_daily ? '3 Y' : all;
	if (!(from > 0)) return first;
	const days = Math.ceil((now / 1000 - from) / 86400) + 1;
	// at least a week: IBKR's daily bond prices run a day or two behind, and "2 D" came back "no data" (25 Nov 2026)
	return days > 365 ? first : `${Math.max(7, days)} D`;
}

/** @param {any} sym */
const ibkr_magnifier = (sym) => {
	try {
		return Number(JSON.parse(sym.ibkr_contract || '{}').magnifier || 1);
	} catch {
		return 1;
	}
};

/**
 * Streams a symbol's price (last, else the bid / ask middle - bonds). `on_price(price, prev_close)`.
 * @param {any} sym @param {(price: number, prev_close: number | null) => void} on_price @returns {() => void} stop
 */
export function ibkr_stream(sym, on_price) {
	if (!is_connected()) return () => {};
	const c = contract_of(sym);
	if (!c) return () => {};
	const m = ibkr_magnifier(sym);
	const sub = ib.api.getMarketData(c, '', false, false).subscribe({
		next: (/** @type {any} */ u) => {
			const tick = (/** @type {number[]} */ ...types) => {
				for (const t of types) {
					const v = u.all?.get(t)?.value;
					if (v != null && v > 0) return v / m;
				}
				return null;
			};
			// 4 last, 68 delayed last; 1 / 2 bid / ask, 66 / 67 delayed; 9 close, 75 delayed close
			const last = tick(4, 68);
			const bid = tick(1, 66);
			const ask = tick(2, 67);
			const price = last ?? (bid != null && ask != null ? (bid + ask) / 2 : null);
			if (price != null) on_price(Math.round(price * 1e8) / 1e8, tick(9, 75));
		},
		error: () => {}
	});
	return () => sub.unsubscribe();
}

/**
 * The account's fills IB Gateway still has (the day's - older ones it doesn't give the API). Read-only, like
 * everything here: for the buy days on the Holdings lines (holdings.js).
 * @returns {Promise<{ exec_id: string, con_id: number, side: string, time: string, shares: number, price: number }[]>}
 */
export async function ibkr_executions() {
	if (!is_connected()) return [];
	/** @type {any[]} */
	const list = await Promise.race([ib.api.getExecutionDetails({}), new Promise((r) => setTimeout(() => r([]), 10_000).unref?.())]).catch(() => []);
	return (list || []).map((/** @type {any} */ d) => ({
		exec_id: String(d.execution?.execId || ''),
		con_id: d.contract?.conId,
		side: d.execution?.side || '',
		time: String(d.execution?.time || ''),
		shares: Number(d.execution?.shares) || 0,
		price: Number(d.execution?.price) || 0
	}));
}

/**
 * The account's positions (for the Holdings list): contract id, symbol, how many, average cost.
 * @returns {Promise<{ con_id: number, symbol: string, sec_type: string, currency: string, exchange: string, position: number, avg_cost: number }[]>}
 */
export async function ibkr_positions() {
	if (!is_connected()) return [];
	return new Promise((resolve) => {
		/** @type {any[]} */
		let out = [];
		const sub = ib.api.getPositions().subscribe({
			next: (/** @type {any} */ u) => {
				out = [];
				for (const list of u.all?.values?.() || []) {
					for (const p of list) {
						if (!p.pos) continue;
						const c = p.contract || {};
						// a bond's average cost is per 1000 face value - divided by 10 to get % of par
						const avg = c.secType === 'BOND' ? p.avgCost / 10 : p.avgCost;
						out.push({ con_id: c.conId, symbol: c.localSymbol || c.symbol, sec_type: c.secType, currency: c.currency, exchange: c.primaryExch || c.exchange || '', position: p.pos, avg_cost: avg });
					}
				}
			},
			error: () => resolve(out)
		});
		setTimeout(() => {
			sub.unsubscribe();
			resolve(out);
		}, 3000);
	});
}
