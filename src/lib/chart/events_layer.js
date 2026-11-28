// @ts-check
/**
 * The dividend (D) and earnings (E) markers along the bottom of the price pane, drawn as TradingView's (read
 * from the user's screenshot, 24 Nov 2026), at every zoom (the user: "keep them visible and dont hide at
 * zoomed out levels"). A click on one opens its card (chart_view).
 * S: a split, an orange ring. D: a #2962FF ring, 2 px, with a blue D (the D and E in the app's font, as the top bar), on the ex-dividend day; each marker has a 1 px black edge round it. E: a "house" on the report day - pointing up
 * and green when the EPS beat the estimate, pointing down and red when it missed, grey (up) when not known or
 * still to come. An event still to come sits where its day will be.
 */
import { time_to_logical, bar_index_at } from './time_map.js';

/**
 * @typedef {{ ex_day: number, amount: number | null, paid?: number | null, pay_day: number | null }} Dividend
 * @typedef {{ day: number, time: number, eps_estimate: number | null, eps_actual: number | null, reported?: { period: string, currency: string | null, figures: { key: string, label: string, value: number, prior: number | null, unit: string }[] } | null, summary?: string | null, url?: string }} Earning
 * @typedef {{ day: number, numerator: number, denominator: number, source: string, found: boolean }} Split
 * @typedef {{ kind: 'dividend', item: Dividend, x: number, y: number, pin?: boolean } | { kind: 'earnings', item: Earning, x: number, y: number } | { kind: 'split', item: Split, x: number, y: number }} Marker
 * (`pin`: the dividend's payment day - a blue map pin with a D, the user's idea, 24 Nov 2026)
 */

/** half the marker's size: 20 px across, as TradingView's */
const R = 10;
/** the black edge round a marker, px (the user, 24 Nov 2026: "they have a black ring around the outside") */
const EDGE = 1;
const BLUE = '#2962FF';
const ORANGE = '#FF9800';

/** @param {Earning} e */
export function earnings_tone(e) {
	if (e.eps_actual == null || e.eps_estimate == null) return '#787B86';
	return e.eps_actual >= e.eps_estimate ? '#089981' : '#F23645';
}

/** @param {number | null} v */
const whole = (v) => (v == null ? null : Math.round(v));

/** missed the estimate: TradingView's E points down @param {Earning} e */
const missed = (e) => e.eps_actual != null && e.eps_estimate != null && e.eps_actual < e.eps_estimate;

/** the app's font (layout.css --font-tv, TradingView's list: Trebuchet MS on Windows) */
const FONT = '-apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';

/**
 * The D and E: typed in the app's font at the top bar's size and weight, 14 px semibold (the user, 24 Nov 2026:
 * "I got this letter from your browser title bar... can we use that font as the D", then "do the E in the same
 * style"), put in the middle of the marker by the letter's own shape, not the font's line height.
 * @param {CanvasRenderingContext2D} ctx @param {string} ch @param {number} x @param {number} y the marker's middle
 * @param {number} [size] px (a pin's head is smaller: 12)
 */
function letter(ctx, ch, x, y, size = 14) {
	ctx.save();
	ctx.font = `600 ${size}px ${FONT}`;
	ctx.textAlign = 'left';
	ctx.textBaseline = 'alphabetic';
	const m = ctx.measureText(ch);
	const left = x - (m.actualBoundingBoxRight - m.actualBoundingBoxLeft) / 2;
	const base = y + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
	ctx.fillText(ch, Math.round(left), Math.round(base));
	ctx.restore();
}

/**
 * A map pin: a round head with a point below it, at the payment day. `y`: the head's middle.
 * @param {CanvasRenderingContext2D} ctx @param {number} x @param {number} y
 */
function pin_shape(ctx, x, y) {
	const r = R - 2;
	const tip = r + 7;
	const a = Math.acos(r / tip);
	ctx.beginPath();
	ctx.moveTo(x, y + tip);
	ctx.arc(x, y, r, Math.PI / 2 + a, Math.PI / 2 - a, false);
	ctx.closePath();
}

/**
 * TradingView's earnings shape: a box with a pointed roof (up), or upside down (down).
 * @param {CanvasRenderingContext2D} ctx @param {number} x @param {number} y @param {boolean} down
 */
function house(ctx, x, y, down) {
	const w = R - 1;
	const h = R - 1;
	const roof = 6;
	ctx.beginPath();
	if (down) {
		ctx.moveTo(x - w, y - h);
		ctx.lineTo(x + w, y - h);
		ctx.lineTo(x + w, y + h - roof);
		ctx.lineTo(x, y + h);
		ctx.lineTo(x - w, y + h - roof);
	} else {
		ctx.moveTo(x, y - h);
		ctx.lineTo(x + w, y - h + roof);
		ctx.lineTo(x + w, y + h);
		ctx.lineTo(x - w, y + h);
		ctx.lineTo(x - w, y - h + roof);
	}
	ctx.closePath();
}

export class EventsLayer {
	/** @param {{ times: () => number[], step: () => number }} o */
	constructor(o) {
		this.o = o;
		/** @type {{ dividends: Dividend[], earnings: Earning[], splits: Split[] }} */
		this.events = { dividends: [], earnings: [], splits: [] };
		/** @type {Marker | null} the one whose card is open */
		this.open = null;
		/** @type {any} */
		this.chart = null;
		/** @type {() => void} */
		this.request_update = () => {};
		/** @type {Marker[]} where they were drawn last (for clicks) */
		this.placed = [];
		const layer = this;
		this._pane_view = {
			zOrder: () => /** @type {const} */ ('top'),
			renderer: () => ({ draw: (/** @type {any} */ target) => layer._draw(target) })
		};
	}

	/** @param {any} p */
	attached(p) {
		this.chart = p.chart;
		this.request_update = p.requestUpdate;
	}

	detached() {
		this.chart = null;
	}

	updateAllViews() {}

	paneViews() {
		return [this._pane_view];
	}

	/** @param {{ dividends: Dividend[], earnings: Earning[], splits?: Split[] }} e */
	set_events(e) {
		this.events = { dividends: e?.dividends || [], earnings: e?.earnings || [], splits: e?.splits || [] };
		this.request_update();
	}

	/** @param {Marker | null} m */
	set_open(m) {
		this.open = m;
		this.request_update();
	}

	/** The x of a day: its bar, or (still to come) where it will be. @param {number} day */
	x_of(day) {
		const times = this.o.times();
		if (!this.chart || !times.length) return null;
		const ts = this.chart.timeScale();
		const i = bar_index_at(times, day);
		const logical = i != null ? i : day > times[times.length - 1] ? Math.round(time_to_logical(times, day, this.o.step())) : null;
		return logical == null ? null : ts.logicalToCoordinate(/** @type {any} */ (logical));
	}

	/** The marker at a pixel, if any. @param {number} x @param {number} y @returns {Marker | null} */
	hit(x, y) {
		// the one drawn last is on top: it gets the click where two overlap (an S beside a D, zoomed out)
		for (let k = this.placed.length - 1; k >= 0; k--) {
			const m = this.placed[k];
			if (Math.abs(m.x - x) <= R + 2 && Math.abs(m.y - y) <= R + 2) return m;
		}
		return null;
	}

	/** @param {any} target */
	_draw(target) {
		this.placed = [];
		if (!this.chart) return;
		target.useMediaCoordinateSpace((/** @type {any} */ scope) => {
			const ctx = /** @type {CanvasRenderingContext2D} */ (scope.context);
			const { width, height } = scope.mediaSize;
			// whole pixels, so the 2 px lines are sharp
			const base = Math.round(height - R - 5);
			/** @type {Map<number, number>} x -> markers already there (a D and an E on one bar stack) */
			const used = new Map();
			/** @param {number | null} x */
			const slot = (x) => {
				if (x == null || x < -R || x > width + R) return null;
				const key = Math.round(x);
				const n = used.get(key) || 0;
				used.set(key, n + 1);
				return base - n * (2 * R + 3);
			};
			ctx.save();
			ctx.lineWidth = 2;
			ctx.lineJoin = 'round';
			for (const d of this.events.dividends) {
				const x = whole(this.x_of(d.ex_day));
				const y = slot(x);
				if (x == null || y == null) continue;
				const m = /** @type {Marker} */ ({ kind: 'dividend', item: d, x, y });
				this.placed.push(m);
				const on = this.open?.kind === 'dividend' && this.open.item.ex_day === d.ex_day;
				// a black edge round the outside, so the volume bars stop short of the ring (TradingView's)
				ctx.beginPath();
				ctx.arc(x, y, R + EDGE, 0, Math.PI * 2);
				ctx.fillStyle = '#000000';
				ctx.fill();
				ctx.beginPath();
				ctx.arc(x, y, R - 1, 0, Math.PI * 2);
				ctx.fillStyle = on ? BLUE : '#000000';
				ctx.fill();
				ctx.strokeStyle = BLUE;
				ctx.stroke();
				ctx.fillStyle = on ? '#FFFFFF' : BLUE;
				letter(ctx, 'D', x, y);
			}
			for (const e of this.events.earnings) {
				const x = whole(this.x_of(e.day));
				const y = slot(x);
				if (x == null || y == null) continue;
				const m = /** @type {Marker} */ ({ kind: 'earnings', item: e, x, y });
				this.placed.push(m);
				const tone = earnings_tone(e);
				const on = this.open?.kind === 'earnings' && this.open.item.day === e.day;
				const down = missed(e);
				house(ctx, x, y, down);
				// the same black edge round the outside
				ctx.lineWidth = 2 + 2 * EDGE;
				ctx.strokeStyle = '#000000';
				ctx.stroke();
				ctx.lineWidth = 2;
				ctx.fillStyle = on ? tone : '#000000';
				ctx.fill();
				ctx.strokeStyle = tone;
				ctx.stroke();
				ctx.fillStyle = on ? '#FFFFFF' : tone;
				// the letter sits in the box, away from the point
				letter(ctx, 'E', x, y + (down ? -1 : 1));
			}
			// a pin with a D on each payment day (from the London announcements, or Yahoo's next one)
			for (const d of this.events.dividends) {
				if (d.pay_day == null) continue;
				const x = whole(this.x_of(d.pay_day));
				const y = slot(x);
				if (x == null || y == null) continue;
				const head = y - 3;
				const m = /** @type {Marker} */ ({ kind: 'dividend', item: d, x, y, pin: true });
				this.placed.push(m);
				const on = this.open?.kind === 'dividend' && this.open.item.ex_day === d.ex_day;
				pin_shape(ctx, x, head);
				ctx.lineWidth = 2 + 2 * EDGE;
				ctx.strokeStyle = '#000000';
				ctx.stroke();
				ctx.lineWidth = 2;
				ctx.fillStyle = on ? BLUE : '#000000';
				ctx.fill();
				ctx.strokeStyle = BLUE;
				ctx.stroke();
				ctx.fillStyle = on ? '#FFFFFF' : BLUE;
				letter(ctx, 'D', x, head, 12);
			}
			// S: a split, an orange ring as TradingView's ("Split: 1/20")
			for (const s of this.events.splits) {
				const x = whole(this.x_of(s.day));
				const y = slot(x);
				if (x == null || y == null) continue;
				const m = /** @type {Marker} */ ({ kind: 'split', item: s, x, y });
				this.placed.push(m);
				const on = this.open?.kind === 'split' && this.open.item.day === s.day;
				ctx.beginPath();
				ctx.arc(x, y, R + EDGE, 0, Math.PI * 2);
				ctx.fillStyle = '#000000';
				ctx.fill();
				ctx.beginPath();
				ctx.arc(x, y, R - 1, 0, Math.PI * 2);
				ctx.fillStyle = on ? ORANGE : '#000000';
				ctx.fill();
				ctx.strokeStyle = ORANGE;
				ctx.stroke();
				ctx.fillStyle = on ? '#FFFFFF' : ORANGE;
				letter(ctx, 'S', x, y);
			}
			ctx.restore();
		});
	}
}
