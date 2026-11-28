// A read-only look at IB Gateway, for checking what IBKR sends.
//   node scripts/ibkr_probe.js bonds          the bonds waiting for a contract: by CUSIP, then by issuer + ISIN
//   node scripts/ibkr_probe.js contract LSE DEC   a stock's contract details (price magnifier, min tick)
//   node scripts/ibkr_probe.js price LSE DEC      a snapshot price (to see pence or pounds)
//   node scripts/ibkr_probe.js live NYSE DEC      live (not delayed) prices for 10 s: does this login get them?
//   node scripts/ibkr_probe.js positions      the account's positions (symbol, how many, average cost)
//   node scripts/ibkr_probe.js issuer XYZ     an issuer's bonds (contract id, ISIN, coupon, maturity)
//   node scripts/ibkr_probe.js history 734698176 [3 Y] [MIDPOINT] [1 day] [rth 1|0] [exchange]
//                                             a bond's history, timed (the app: 3 Y, MIDPOINT, 1 day, RTH, SMART)
//   node scripts/ibkr_probe.js head 734698176 [MIDPOINT]   how far back IBKR's history goes (reqHeadTimestamp), timed
// Client id 309 (the app is 301). It asks for information only - no order call exists here.
import { IBApiNext, SecType } from '@stoqey/ib';

const [what, a, b] = process.argv.slice(2);
const api = new IBApiNext({ host: process.env.IBKR_HOST || '127.0.0.1', port: Number(process.env.IBKR_PORT || 4003), logger: { debug() {}, info() {}, warn() {}, error() {} } });
const errors = [];
api.error.subscribe((e) => errors.push(`${e.code} ${e.error?.message || ''}`));
api.connect(309);
await new Promise((resolve, reject) => {
	const t = setTimeout(() => reject(new Error("no connection")), 60000);
	api.connectionState.subscribe((s) => s === 2 && (clearTimeout(t), resolve()));
});
// delayed (3) unless asking whether live (1) comes
api.setMarketDataType(what === 'live' ? 1 : 3);

const out = {};
if (what === 'bonds') {
	const fs = await import('node:fs');
	const bonds = JSON.parse(fs.readFileSync('import/tradingview/bonds.json', 'utf8')).bonds;
	for (const [tv, bond] of Object.entries(bonds)) {
		const r = { tv, isin: bond.isin };
		try {
			const byc = await api.getContractDetails({ symbol: bond.cusip, secType: SecType.BOND, exchange: 'SMART', currency: 'USD' });
			r.by_cusip = byc.map((d) => ({ con_id: d.contract.conId, local: d.contract.localSymbol, desc: d.descAppend }));
		} catch (e) {
			r.by_cusip = String(e?.error?.message || e?.message || e);
		}
		const issuer = tv.split(':')[1].replace(/\d+$/, '');
		try {
			const all = await api.getContractDetails({ symbol: issuer, secType: SecType.BOND, exchange: 'SMART', currency: 'USD' });
			const hit = all.find((d) => (d.secIdList || []).some((x) => x.value === bond.isin) || d.contract.localSymbol === bond.isin || d.cusip === bond.cusip);
			r.by_issuer = { found: all.length, match: hit ? { con_id: hit.contract.conId, local: hit.contract.localSymbol, desc: hit.descAppend, magnifier: hit.priceMagnifier } : null };
		} catch (e) {
			r.by_issuer = String(e?.error?.message || e?.message || e);
		}
		out[tv] = r;
	}
} else if (what === 'contract' || what === 'price') {
	const c = { symbol: b, secType: SecType.STK, exchange: 'SMART', primaryExch: a, currency: a === 'LSE' ? 'GBP' : 'USD' };
	const d = (await api.getContractDetails(c))[0];
	out.contract = d && { con_id: d.contract.conId, currency: d.contract.currency, magnifier: d.priceMagnifier, min_tick: d.minTick, long_name: d.longName };
	if (what === 'price' && d) {
		const snap = await api.getMarketDataSnapshot({ conId: d.contract.conId, exchange: 'SMART' }, '', false).catch((e) => ({ error: String(e?.error?.message || e) }));
		out.snapshot = snap instanceof Map ? Object.fromEntries([...snap].map(([k, v]) => [k, v.value])) : snap;
	}
} else if (what === 'live') {
	const c = { symbol: b, secType: SecType.STK, exchange: 'SMART', primaryExch: a, currency: a === 'LSE' ? 'GBP' : 'USD' };
	const d = (await api.getContractDetails(c))[0];
	out.contract = d && { con_id: d.contract.conId, long_name: d.longName };
	if (d) {
		/** @type {Map<number, number>} tick type -> value; 1-14 are live, 66-76 delayed */
		const seen = new Map();
		let updates = 0;
		const sub = api.getMarketData({ conId: d.contract.conId, exchange: 'SMART' }, '', false, false).subscribe({
			next: (u) => {
				updates++;
				for (const [k, v] of u.all) seen.set(Number(k), v.value);
			},
			error: (e) => errors.push(`stream: ${e?.error?.message || e?.message || e}`)
		});
		await new Promise((r) => setTimeout(r, 10000));
		sub.unsubscribe();
		const ids = [...seen.keys()];
		out.updates = updates;
		out.ticks = Object.fromEntries(seen);
		out.kind = ids.some((k) => k >= 1 && k <= 14) ? 'LIVE' : ids.some((k) => k >= 66 && k <= 76) ? 'DELAYED' : 'NOTHING';
	}
} else if (what === 'issuer') {
	const all = await api.getContractDetails({ symbol: a, secType: SecType.BOND, exchange: 'SMART', currency: 'USD' });
	out.bonds = all.map((d) => ({ con_id: d.contract.conId, isin: (d.secIdList || []).find((x) => x.tag === 'ISIN')?.value || null, desc: d.descAppend || d.contract.localSymbol, coupon: d.coupon, maturity: d.maturity }));
} else if (what === 'head') {
	const t0 = Date.now();
	try {
		out.head = { first: await api.getHeadTimestamp({ conId: Number(a), exchange: 'SMART', secType: SecType.BOND }, b || 'MIDPOINT', true, 1), seconds: (Date.now() - t0) / 1000 };
	} catch (e) {
		out.head = { error: String(e?.error?.message || e?.message || e), seconds: (Date.now() - t0) / 1000 };
	}
} else if (what === 'history') {
	const t0 = Date.now();
	const [, , , show = 'MIDPOINT', size = '1 day', rth = '1', exchange = 'SMART'] = process.argv.slice(2);
	out.asked = { duration: b || '3 Y', show, size, rth, exchange };
	try {
		const bars = await api.getHistoricalData({ conId: Number(a), exchange, secType: SecType.BOND }, undefined, b || '3 Y', size, show, Number(rth), 2);
		out.history = { bars: bars.length, first: bars[0]?.time, last: bars.at(-1)?.time, seconds: (Date.now() - t0) / 1000 };
	} catch (e) {
		out.history = { error: String(e?.error?.message || e?.message || e), seconds: (Date.now() - t0) / 1000 };
	}
} else if (what === 'positions') {
	out.positions = await new Promise((resolve) => {
		let rows = [];
		const sub = api.getPositions().subscribe((u) => {
			rows = [];
			for (const list of u.all.values()) for (const p of list) rows.push({ symbol: p.contract.localSymbol || p.contract.symbol, sec_type: p.contract.secType, exchange: p.contract.primaryExch || p.contract.exchange, currency: p.contract.currency, con_id: p.contract.conId, position: p.pos, avg_cost: p.avgCost });
		});
		setTimeout(() => (sub.unsubscribe(), resolve(rows)), 4000);
	});
}
out.errors = errors.filter((e) => !/^(2104|2106|2107|2108|2158)\b/.test(e));
console.log(JSON.stringify(out, null, 1));
api.disconnect();
process.exit(0);
