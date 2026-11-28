// @ts-check
/**
 * A results announcement's figures as Claude took them (server/rns_reader.js clean_results), shown on the E card
 * and the Financials page. Pure - tested.
 *
 * A figure: { key, label, value, prior, unit } - money in millions / thousands / billions of the period's
 * currency, an amount per share as stated (pence, cents, pounds ...), percent, or a count (units).
 */

/** the rows' names, in the Financials page's order (rns_reader.js FIGURE_KEYS) */
export const FIGURE_NAMES = /** @type {Record<string, string>} */ ({
	revenue: 'Revenue',
	gross_profit: 'Gross profit',
	operating_profit: 'Operating profit',
	ebitda: 'EBITDA',
	profit_before_tax: 'Profit before tax',
	net_profit: 'Net profit',
	adjusted_profit: 'Adjusted profit',
	eps_basic: 'EPS',
	eps_diluted: 'EPS (diluted)',
	eps_adjusted: 'Adjusted EPS',
	dividend_per_share: 'Dividend per share',
	nav_per_share: 'NAV per share',
	nav: 'Net assets (NAV)',
	total_return: 'Total return',
	net_debt: 'Net debt',
	cash: 'Cash',
	operating_cash_flow: 'Operating cash flow',
	free_cash_flow: 'Free cash flow',
	capex: 'Capital spending',
	production: 'Production',
	other: ''
});
const ORDER = Object.keys(FIGURE_NAMES);

const SIGN = /** @type {Record<string, string>} */ ({ GBP: '£', USD: '$', EUR: '€', CAD: 'C$', AUD: 'A$' });
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Mar 2026" (the same in every browser - en-GB writes "Sept" in some) @param {number} ms */
export const month_year = (ms) => `${MONTHS[new Date(ms).getUTCMonth()]} ${new Date(ms).getUTCFullYear()}`;

/** a figure's row name: ours, or the company's own for "other" and production ("Gold poured (oz)") @param {{ key: string, label: string }} f */
export const figure_name = (f) => (f.key === 'other' || f.key === 'production' ? f.label || FIGURE_NAMES[f.key] : FIGURE_NAMES[f.key] || f.label);

/** the row a figure goes in (an "other" one by its label) @param {{ key: string, label: string }} f */
export const figure_row = (f) => (f.key === 'other' || f.key === 'production' ? `${f.key}:${(f.label || '').toLowerCase()}` : f.key);

/** @param {number} v @param {number} digits */
const num = (v, digits) => Math.abs(v).toLocaleString('en-GB', { maximumFractionDigits: digits, minimumFractionDigits: 0 });

/**
 * A value as the announcement states it: "£12.3m", "−$4.1bn", "6.32p", "29c", "5.2%", "25,400".
 * @param {number | null | undefined} v @param {string} unit @param {string | null} [currency]
 */
export function figure_text(v, unit, currency = null) {
	if (v == null || !Number.isFinite(v)) return '—';
	const minus = v < 0 ? '−' : '';
	const c = currency ? (SIGN[currency] ?? `${currency} `) : '';
	switch (unit) {
		case 'millions':
			return `${minus}${c}${num(v, Math.abs(v) >= 100 ? 0 : 1)}m`;
		case 'billions':
			return `${minus}${c}${num(v, 2)}bn`;
		case 'thousands':
			return `${minus}${c}${num(v, 0)}k`;
		case 'pence':
			return `${minus}${num(v, 2)}p`;
		case 'cents':
			return `${minus}${num(v, 2)}c`;
		case 'pounds':
			return `${minus}£${num(v, 3)}`;
		case 'dollars':
			return `${minus}$${num(v, 3)}`;
		case 'euros':
			return `${minus}€${num(v, 3)}`;
		case 'percent':
			return `${minus}${num(v, 1)}%`;
		default:
			return `${minus}${num(v, 2)}`;
	}
}

/** The change from the year before, in % (null when there's none to compare, or it crosses zero). @param {{ value: number, prior: number | null, unit: string }} f */
export function figure_change(f) {
	if (f.prior == null || !f.prior || f.unit === 'percent' || Math.sign(f.prior) !== Math.sign(f.value)) return null;
	return ((f.value - f.prior) / Math.abs(f.prior)) * 100;
}

/**
 * The E card's lines: the headline figures first (revenue, a profit, an EPS, the dividend, NAV), at most `n`.
 * @param {{ key: string, label: string, value: number, prior: number | null, unit: string }[]} figures @param {number} [n]
 */
export function headline_figures(figures, n = 4) {
	const want = [['revenue'], ['profit_before_tax', 'net_profit', 'operating_profit', 'adjusted_profit'], ['eps_basic', 'eps_adjusted', 'eps_diluted'], ['dividend_per_share'], ['nav_per_share', 'nav'], ['production']];
	/** @type {typeof figures} */
	const out = [];
	for (const keys of want) {
		const f = keys.map((k) => figures.find((x) => x.key === k)).find(Boolean);
		if (f && out.length < n) out.push(f);
	}
	return out;
}

/** @param {string} row */
const rank = (row) => ORDER.indexOf(row.split(':')[0]);

/**
 * The Financials page's table for one kind of period (a year, a half, a quarter): the periods Claude read, oldest
 * first, plus the year before each where the announcement gave it and no column has it already (shown paler).
 * @param {{ id: string, time: number, results: { period: string, period_end: string | null, months: number | null, currency: string | null, figures: any[] } }[]} reported
 * @param {number | null} months
 */
export function figures_table(reported, months) {
	const DAY = 86400_000;
	const mine = reported.filter((r) => (r.results.months ?? null) === months && r.results.figures.length);
	/** @type {{ key: string, label: string, end: number | null, time: number, currency: string | null, from_prior: boolean, cells: Map<string, { value: number, unit: string, prior: number | null }> }[]} */
	const cols = [];
	for (const r of mine) {
		const end = r.results.period_end ? Date.parse(`${r.results.period_end}T00:00:00Z`) : null;
		// the same period read twice (a correction, a re-issue): the newer one
		const same = cols.find((c) => !c.from_prior && end != null && c.end != null && Math.abs(c.end - end) < 20 * DAY);
		if (same && same.time >= r.time) continue;
		if (same) cols.splice(cols.indexOf(same), 1);
		cols.push({ key: r.id, label: r.results.period || 'Period', end, time: r.time, currency: r.results.currency, from_prior: false, cells: new Map(r.results.figures.map((f) => [figure_row(f), { value: f.value, unit: f.unit, prior: f.prior }])) });
	}
	// the year before, from each period's own comparatives
	for (const c of [...cols]) {
		if (c.end == null) continue;
		const d = new Date(c.end);
		const before = Date.UTC(d.getUTCFullYear() - 1, d.getUTCMonth(), d.getUTCDate());
		if (cols.some((x) => x.end != null && Math.abs(x.end - before) < 20 * DAY)) continue;
		/** @type {Map<string, { value: number, unit: string, prior: number | null }>} */
		const cells = new Map();
		for (const [row, f] of c.cells) if (f.prior != null) cells.set(row, { value: f.prior, unit: f.unit, prior: null });
		if (!cells.size) continue;
		cols.push({ key: `${c.key}-before`, label: `${months === 12 ? 'Year' : months === 6 ? 'Half' : months === 3 ? 'Quarter' : 'Period'} to ${month_year(before)}`, end: before, time: c.time, currency: c.currency, from_prior: true, cells });
	}
	cols.sort((a, b) => (a.end ?? a.time * 1000) - (b.end ?? b.time * 1000));
	/** @type {Map<string, string>} */
	const names = new Map();
	for (const r of mine) for (const f of r.results.figures) if (!names.has(figure_row(f))) names.set(figure_row(f), figure_name(f));
	const rows = [...names].sort((a, b) => rank(a[0]) - rank(b[0])).map(([row, name]) => ({ row, name }));
	return { cols, rows };
}

/** Which kinds of period there are, the most useful first: [months, name][] @param {{ results: { months: number | null, figures: any[] } }[]} reported */
export function period_kinds(reported) {
	const NAMES = /** @type {Record<string, string>} */ ({ 12: 'Annual', 6: 'Half-year', 3: 'Quarterly', 9: 'Nine months', null: 'Other' });
	const have = new Set(reported.filter((r) => r.results.figures.length).map((r) => r.results.months ?? null));
	return /** @type {[number | null, string][]} */ ([12, 6, 3, 9, null].filter((m) => have.has(m)).map((m) => [m, NAMES[String(m)]]));
}

/**
 * Yahoo's statement lines on the Financials page, by group: [key, name, kind] - kind: money, per_share, count
 * or percent. net_margin and book_per_share are worked out here (with_derived).
 * @type {[string, [string, string, string][]][]}
 */
export const STATEMENT_GROUPS = [
	[
		'Income statement',
		[
			['revenue', 'Revenue', 'money'],
			['gross_profit', 'Gross profit', 'money'],
			['operating_income', 'Operating income', 'money'],
			['ebitda', 'EBITDA', 'money'],
			['pretax_income', 'Pretax income', 'money'],
			['net_income', 'Net income', 'money'],
			['net_margin', 'Net margin', 'percent'],
			['basic_eps', 'EPS', 'per_share'],
			['diluted_eps', 'EPS (diluted)', 'per_share']
		]
	],
	[
		'Balance sheet',
		[
			['total_assets', 'Total assets', 'money'],
			['total_debt', 'Total debt', 'money'],
			['net_debt', 'Net debt', 'money'],
			['cash', 'Cash', 'money'],
			['equity', "Shareholders' equity", 'money'],
			['shares', 'Shares', 'count'],
			['book_per_share', 'Book value per share', 'per_share']
		]
	],
	[
		'Cash flow',
		[
			['operating_cash_flow', 'Operating cash flow', 'money'],
			['capex', 'Capital spending', 'money'],
			['free_cash_flow', 'Free cash flow', 'money'],
			['dividends_paid', 'Dividends paid', 'money']
		]
	]
];

/** A Yahoo statement row with the lines worked out from it: net margin (%), book value per share. @param {Record<string, any>} r */
export function with_derived(r) {
	return {
		...r,
		net_margin: r.revenue > 0 && r.net_income != null ? (r.net_income / r.revenue) * 100 : null,
		book_per_share: r.equity != null && r.shares > 0 ? r.equity / r.shares : null
	};
}

/**
 * A Yahoo statement value: money in m / bn with the currency's sign ("£84.1m", "−$2.92bn"), a share's in pence
 * for pounds ("−8.1p") else in the currency ("$4.58"), shares in millions, percent.
 * @param {number | null | undefined} v @param {string} kind @param {string | null} [currency]
 */
export function statement_text(v, kind, currency = null) {
	if (v == null || !Number.isFinite(v)) return '—';
	const minus = v < 0 ? '−' : '';
	const a = Math.abs(v);
	const c = currency ? (SIGN[currency] ?? `${currency} `) : '';
	if (kind === 'money') return a >= 1e9 ? `${minus}${c}${num(a / 1e9, 2)}bn` : `${minus}${c}${num(a / 1e6, a >= 1e8 ? 0 : 1)}m`;
	if (kind === 'per_share') return currency === 'GBP' ? `${minus}${num(a * 100, 2)}p` : `${minus}${c}${num(a, 2)}`;
	if (kind === 'count') return `${num(a / 1e6, 1)}m`;
	if (kind === 'percent') return `${minus}${num(a, 1)}%`;
	return `${minus}${num(a, 2)}`;
}
