// @ts-check
/**
 * How the chart and the watchlist write numbers and times, TradingView's way.
 */

/**
 * How many decimals a symbol's prices need (pure - tested): the fewest (2 to 6) that show every recent close
 * exactly. London prices in pounds from pence need 4 (30.75p = £0.3075). Yahoo's prices carry single-precision
 * noise (355.579987 for 355.58), so "exactly" is within a few parts in ten million of the price.
 * @param {number[]} closes
 */
export function price_decimals(closes) {
	const sample = closes.slice(-200).filter((x) => Number.isFinite(x) && x !== 0);
	if (!sample.length) return 2;
	for (let d = 2; d <= 6; d++) {
		const f = 10 ** d;
		if (
			sample.every((x) => Math.abs(Math.round(x * f) / f - x) <= Math.max(Math.abs(x) * 3e-7, 1e-9))
		)
			return d;
	}
	return Math.max(...sample.map(Math.abs)) < 1 ? 6 : 4;
}

/** @param {number | null | undefined} x @param {number} [decimals] */
export function fmt_price(x, decimals = 2) {
	if (x == null || !Number.isFinite(x)) return '—';
	return x.toLocaleString('en-US', {
		minimumFractionDigits: decimals,
		maximumFractionDigits: decimals
	});
}

/** The watchlist's Last: enough decimals for the number. @param {number | null | undefined} x */
export function fmt_last(x) {
	if (x == null || !Number.isFinite(x)) return '—';
	const a = Math.abs(x);
	const d = a >= 1000 ? 1 : a >= 1 ? 2 : a >= 0.1 ? 4 : 5;
	return x.toLocaleString('en-US', {
		minimumFractionDigits: a >= 1000 ? 0 : d,
		maximumFractionDigits: d
	});
}

/** A change with its sign (TradingView writes −, not -). @param {number | null | undefined} x @param {number} [decimals] */
export function fmt_change(x, decimals) {
	if (x == null || !Number.isFinite(x)) return '—';
	const d = decimals ?? (Math.abs(x) >= 1 || x === 0 ? 2 : Math.abs(x) >= 0.01 ? 3 : 4);
	const s = Math.abs(x).toLocaleString('en-US', {
		minimumFractionDigits: d,
		maximumFractionDigits: d
	});
	return x > 0 ? s : x < 0 ? `−${s}` : s;
}

/** @param {number | null | undefined} x */
export function fmt_pct(x) {
	if (x == null || !Number.isFinite(x)) return '—';
	const s = `${Math.abs(x).toFixed(2)}%`;
	return x > 0 ? `+${s}` : x < 0 ? `−${s}` : s;
}

/** 1.28M, 798.54K (TradingView's volume). @param {number | null | undefined} x */
export function fmt_volume(x) {
	if (x == null || !Number.isFinite(x)) return '—';
	const a = Math.abs(x);
	if (a >= 1e9) return `${(x / 1e9).toFixed(2)}B`;
	if (a >= 1e6) return `${(x / 1e6).toFixed(2)}M`;
	if (a >= 1e3) return `${(x / 1e3).toFixed(2)}K`;
	return String(Math.round(x));
}

/** An amount of money: 18,540.00 (− for a loss). @param {number | null | undefined} x */
export function fmt_money(x) {
	if (x == null || !Number.isFinite(x)) return '—';
	const s = Math.abs(x).toLocaleString('en-US', {
		minimumFractionDigits: 2,
		maximumFractionDigits: 2
	});
	return x < 0 ? `−${s}` : s;
}

/** A day (00:00 UTC): "28 Jul 2026". @param {number} t unix seconds */
export function fmt_day(t) {
	const d = new Date(t * 1000);
	return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
/** A day as TradingView's event cards show it: "Fri 28 Aug '26". @param {number} t unix seconds (00:00 UTC) */
export function fmt_event_day(t) {
	const d = new Date(t * 1000);
	return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} '${String(d.getUTCFullYear()).slice(2)}`;
}

/** A big amount as TradingView shows it: 849.40 M, 2.10 B, −700.00 M. @param {number | null | undefined} x */
export function fmt_big(x) {
	if (x == null || !Number.isFinite(x)) return '—';
	const a = Math.abs(x);
	const [d, u] =
		a >= 1e12
			? [1e12, ' T']
			: a >= 1e9
				? [1e9, ' B']
				: a >= 1e6
					? [1e6, ' M']
					: a >= 1e3
						? [1e3, ' K']
						: [1, ''];
	const s = `${(a / d).toFixed(2)}${u}`;
	return x < 0 ? `−${s}` : s;
}

/** @param {number | null | undefined} x */
export const tone = (x) =>
	x == null || x === 0 ? 'text-tv-text' : x > 0 ? 'text-tv-up' : 'text-tv-down';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * The parts of a time in a time zone (daily bars are at 00:00 UTC of their day: shown in UTC).
 * @param {number} t unix seconds @param {string} tz
 */
export function parts(t, tz) {
	const f = new Intl.DateTimeFormat('en-GB', {
		timeZone: tz,
		year: 'numeric',
		month: 'numeric',
		day: 'numeric',
		hour: '2-digit',
		minute: '2-digit',
		hourCycle: 'h23',
		weekday: 'short'
	});
	/** @type {Record<string, string>} */
	const p = {};
	for (const x of f.formatToParts(new Date(t * 1000))) p[x.type] = x.value;
	return {
		y: Number(p.year),
		m: Number(p.month),
		d: Number(p.day),
		hh: p.hour,
		mm: p.minute,
		wd: p.weekday
	};
}

/**
 * The crosshair's time label: "Fri 20 Nov '26" for a daily bar, "Fri 20 Nov '26 14:30" for an intraday one.
 * @param {number} t @param {boolean} intraday @param {string} tz
 */
export function fmt_bar_time(t, intraday, tz) {
	const p = parts(t, intraday ? tz : 'UTC');
	const date = `${p.wd} ${p.d} ${MONTHS[p.m - 1]} '${String(p.y).slice(2)}`;
	return intraday ? `${date}  ${p.hh}:${p.mm}` : date;
}

/**
 * The time axis' marks, TradingView-like: a year, a month, a day, or a time.
 * @param {number} t @param {number} type lightweight-charts TickMarkType (0 year, 1 month, 2 day, 3 time, 4 time with seconds)
 * @param {boolean} intraday @param {string} tz
 */
export function fmt_tick(t, type, intraday, tz) {
	const p = parts(t, intraday ? tz : 'UTC');
	if (type === 0) return String(p.y);
	if (type === 1) return MONTHS[p.m - 1];
	if (type === 2) return String(p.d);
	return `${p.hh}:${p.mm}`;
}

/** The clock in the bottom bar: "15:23:52 UTC+10". @param {Date} d @param {string} tz */
export function fmt_clock(d, tz) {
	const time = new Intl.DateTimeFormat('en-GB', {
		timeZone: tz,
		hour: '2-digit',
		minute: '2-digit',
		second: '2-digit',
		hourCycle: 'h23'
	}).format(d);
	const off =
		new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'shortOffset' })
			.formatToParts(d)
			.find((x) => x.type === 'timeZoneName')?.value || '';
	return `${time} ${off.replace('GMT', 'UTC')}`;
}

export { DAYS, MONTHS };
