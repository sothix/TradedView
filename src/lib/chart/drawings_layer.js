// @ts-check
/**
 * The drawings on the chart (trend, horizontal and vertical lines), drawn by one lightweight-charts series
 * primitive attached to the main series. It also finds which line is under the mouse (hit_test) and turns
 * pixels into times / prices and back, for placing and dragging - chart_view.svelte does the mouse work.
 *
 * A horizontal line shows its price on the price axis in its colour, and its text (the user's "Bought" /
 * "Sold") on the line at the right, as TradingView does.
 */
import { time_to_logical, logical_to_time, bar_index_at } from './time_map.js';

/**
 * @typedef {{ id: string, kind: 'trend_line' | 'horizontal_line' | 'vertical_line', points: { time: number, price: number }[], style: { color: string, width: number, line_style: number, text?: string, extend_left?: boolean, extend_right?: boolean, marks?: number[], mark_down?: boolean } }} Drawing
 * (`marks`: days with a hand on the line - the Holdings line's buy days; `mark_down`: a hand above, pointing down - a Sold line)
 */

const DASH = { 0: [], 1: [2, 3], 2: [6, 5] };

/** black or white text on a colour @param {string} hex */
function text_on(hex) {
	const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex || '');
	if (!m) return '#ffffff';
	const [r, g, b] = [m[1], m[2], m[3]].map((x) => parseInt(x, 16));
	return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#000000' : '#ffffff';
}

export class DrawingsLayer {
	/**
	 * @param {{ times: () => number[], step: () => number, decimals: () => number, fmt_time: (t: number) => string }} o
	 */
	constructor(o) {
		this.o = o;
		/** @type {Drawing[]} */
		this.drawings = [];
		/** @type {Drawing | null} a line being placed */
		this.preview = null;
		/** @type {string | null} */
		this.selected = null;
		/** @type {string | null} */
		this.hover = null;
		this.hidden = false;
		/** @type {any} */
		this.chart = null;
		/** @type {any} */
		this.series = null;
		/** @type {() => void} */
		this.request_update = () => {};
		const layer = this;
		this._pane_view = {
			zOrder: () => /** @type {const} */ ('top'),
			renderer: () => ({ draw: (/** @type {any} */ target) => layer._draw(target) })
		};
	}

	/** @param {any} p */
	attached(p) {
		this.chart = p.chart;
		this.series = p.series;
		this.request_update = p.requestUpdate;
	}

	detached() {
		this.chart = null;
		this.series = null;
	}

	updateAllViews() {}

	paneViews() {
		return [this._pane_view];
	}

	/** The prices of horizontal lines on the price axis, in their colours. */
	priceAxisViews() {
		if (this.hidden || !this.series) return [];
		const list =
			this.preview && this.preview.kind === 'horizontal_line'
				? [...this.drawings, this.preview]
				: this.drawings;
		return list
			.filter((d) => d.kind === 'horizontal_line')
			.map((d) => {
				const y = this.y_of(d.points[0].price);
				return {
					coordinate: () => y ?? -100,
					text: () => d.points[0].price.toFixed(this.o.decimals()),
					textColor: () => text_on(d.style.color),
					backColor: () => d.style.color,
					visible: () => y != null
				};
			});
	}

	/** The dates of vertical lines on the time axis. */
	timeAxisViews() {
		if (this.hidden || !this.chart) return [];
		return this.drawings
			.filter((d) => d.kind === 'vertical_line')
			.map((d) => {
				const x = this.x_of(d.points[0].time);
				return {
					coordinate: () => x ?? -100,
					text: () => this.o.fmt_time(d.points[0].time),
					textColor: () => text_on(d.style.color),
					backColor: () => d.style.color,
					visible: () => x != null
				};
			});
	}

	/** @param {Drawing[]} list */
	set_drawings(list) {
		this.drawings = list;
		this.request_update();
	}

	/** @param {Drawing | null} d */
	set_preview(d) {
		this.preview = d;
		this.request_update();
	}

	/** @param {string | null} id */
	set_selected(id) {
		this.selected = id;
		this.request_update();
	}

	/** @param {string | null} id */
	set_hover(id) {
		if (this.hover === id) return;
		this.hover = id;
		this.request_update();
	}

	/** @param {boolean} hidden */
	set_hidden(hidden) {
		this.hidden = hidden;
		this.request_update();
	}

	// ---- pixels <-> times and prices ------------------------------------------------------------------------

	/** @param {number} time @returns {number | null} */
	x_of(time) {
		if (!this.chart) return null;
		return x_at(this.chart.timeScale(), time_to_logical(this.o.times(), time, this.o.step()));
	}

	/** @param {number} x */
	time_of(x) {
		const logical = this.chart?.timeScale().coordinateToLogical(x);
		return logical == null ? null : logical_to_time(this.o.times(), logical, this.o.step());
	}

	/** @param {number} x */
	logical_of(x) {
		return this.chart?.timeScale().coordinateToLogical(x) ?? null;
	}

	/** @param {number} price @returns {number | null} */
	y_of(price) {
		const y = this.series?.priceToCoordinate(price);
		return y == null ? null : y;
	}

	/** @param {number} y */
	price_of(y) {
		return this.series?.coordinateToPrice(y) ?? null;
	}

	/**
	 * A drawing's ends in pixels (a horizontal line spans the pane).
	 * @param {Drawing} d @param {number} width @param {number} height
	 * @returns {{ x1: number, y1: number, x2: number, y2: number } | null}
	 */
	segment(d, width, height) {
		if (d.kind === 'horizontal_line') {
			const y = this.y_of(d.points[0].price);
			return y == null ? null : { x1: 0, y1: y, x2: width, y2: y };
		}
		if (d.kind === 'vertical_line') {
			const x = this.x_of(d.points[0].time);
			return x == null ? null : { x1: x, y1: 0, x2: x, y2: height };
		}
		const [a, b] = d.points;
		const x1 = this.x_of(a.time);
		const x2 = this.x_of(b.time);
		const y1 = this.y_of(a.price);
		const y2 = this.y_of(b.price);
		if (x1 == null || x2 == null || y1 == null || y2 == null) return null;
		let s = { x1, y1, x2, y2 };
		if ((d.style.extend_left || d.style.extend_right) && x1 !== x2) {
			const slope = (y2 - y1) / (x2 - x1);
			const left = x1 < x2 ? 'a' : 'b';
			if (d.style.extend_left) {
				if (left === 'a') s = { ...s, x1: 0, y1: y1 - slope * x1 };
				else s = { ...s, x2: 0, y2: y2 - slope * x2 };
			}
			if (d.style.extend_right) {
				if (left === 'a') s = { ...s, x2: width, y2: y2 + slope * (width - x2) };
				else s = { ...s, x1: width, y1: y1 + slope * (width - x1) };
			}
		}
		return s;
	}

	/**
	 * Which drawing (and which part) is at a pixel. A selected trend line's ends are handles.
	 * @param {number} x @param {number} y @param {number} width @param {number} height
	 * @returns {{ id: string, part: 'line' | 'p0' | 'p1' } | null}
	 */
	hit_test(x, y, width, height) {
		if (this.hidden) return null;
		const near = 6;
		for (let k = this.drawings.length - 1; k >= 0; k--) {
			const d = this.drawings[k];
			if (d.kind === 'trend_line' && d.id === this.selected) {
				for (const [i, p] of d.points.entries()) {
					const px = this.x_of(p.time);
					const py = this.y_of(p.price);
					if (px != null && py != null && Math.hypot(px - x, py - y) <= near + 2)
						return { id: d.id, part: i === 0 ? 'p0' : 'p1' };
				}
			}
			const s = this.segment(d, width, height);
			if (!s) continue;
			if (dist_to_segment(x, y, s) <= near) return { id: d.id, part: 'line' };
		}
		return null;
	}

	// ---- drawing ----------------------------------------------------------------------------------------------

	/** @param {any} target */
	_draw(target) {
		if (this.hidden && !this.preview) return;
		target.useMediaCoordinateSpace((/** @type {any} */ scope) => {
			const ctx = /** @type {CanvasRenderingContext2D} */ (scope.context);
			const { width, height } = scope.mediaSize;
			const list = [...(this.hidden ? [] : this.drawings), ...(this.preview ? [this.preview] : [])];
			// horizontal lines' texts, stacked where they would sit on each other
			const rows = list.flatMap((d) => {
				const y =
					d.kind === 'horizontal_line' && d.style.text ? this.y_of(d.points[0].price) : null;
				return y == null ? [] : [{ d, y }];
			});
			const bottoms = stack_labels(rows.map((r) => r.y));
			const text_bottom = new Map(rows.map((r, i) => [r.d, bottoms[i]]));
			for (const d of list) {
				const s = this.segment(d, width, height);
				if (!s) continue;
				const active = d.id === this.selected || d.id === this.hover || d === this.preview;
				ctx.save();
				ctx.strokeStyle = d.style.color;
				ctx.lineWidth = (d.style.width || 1) + (active ? 0.5 : 0);
				ctx.setLineDash(/** @type {any} */ (DASH)[d.style.line_style] || []);
				ctx.beginPath();
				ctx.moveTo(s.x1, s.y1);
				ctx.lineTo(s.x2, s.y2);
				ctx.stroke();
				ctx.setLineDash([]);
				// a hand under the line on each buy day, pointing at it (the user's TradingView hand); above, pointing
				// down, on a Sold line
				if (d.kind === 'horizontal_line' && d.style.marks?.length) {
					ctx.font = '16px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif';
					ctx.textAlign = 'center';
					ctx.textBaseline = d.style.mark_down ? 'bottom' : 'top';
					ctx.fillStyle = d.style.color;
					for (const day of d.style.marks) {
						const i = bar_index_at(this.o.times(), day);
						const x =
							i == null
								? null
								: this.chart?.timeScale().logicalToCoordinate(/** @type {any} */ (i));
						if (x != null)
							ctx.fillText(
								d.style.mark_down ? '👇' : '👆',
								x,
								d.style.mark_down ? s.y1 - 1 : s.y1 + 1
							);
					}
				}
				if (d.style.text) {
					ctx.font =
						'12px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';
					ctx.fillStyle = d.style.color;
					if (d.kind === 'horizontal_line') {
						ctx.textAlign = 'right';
						ctx.textBaseline = 'bottom';
						ctx.fillText(d.style.text, width - 8, text_bottom.get(d) ?? s.y1 - 3);
					} else if (d.kind === 'vertical_line') {
						ctx.save();
						ctx.translate(s.x1 - 4, 8);
						ctx.rotate(Math.PI / 2);
						ctx.textAlign = 'left';
						ctx.textBaseline = 'bottom';
						ctx.fillText(d.style.text, 0, 0);
						ctx.restore();
					} else {
						ctx.textAlign = 'center';
						ctx.textBaseline = 'bottom';
						ctx.fillText(d.style.text, (s.x1 + s.x2) / 2, (s.y1 + s.y2) / 2 - 4);
					}
				}
				// handles on the selected one (and on a line being placed)
				if (d.id === this.selected || d === this.preview) {
					const handles =
						d.kind === 'trend_line'
							? d.points.map((p) => [this.x_of(p.time), this.y_of(p.price)])
							: d.kind === 'horizontal_line'
								? [[width / 2, s.y1]]
								: [[s.x1, height / 2]];
					for (const [hx, hy] of handles) {
						if (hx == null || hy == null) continue;
						ctx.beginPath();
						ctx.arc(hx, hy, 4.5, 0, Math.PI * 2);
						ctx.fillStyle = '#000000';
						ctx.fill();
						ctx.lineWidth = 1.5;
						ctx.strokeStyle = d.style.color;
						ctx.stroke();
					}
				}
				ctx.restore();
			}
		});
	}
}

/**
 * The x of a fractional bar index. lightweight-charts (5.3) answers 0 for an index between two bars, and a
 * drawing's end is often there: on a weekly chart, or in the future. So the two whole bars around it are asked
 * and the x taken in between. (Pure - tested.)
 * @param {{ logicalToCoordinate: (logical: any) => number | null }} ts the chart's timeScale()
 * @param {number} logical
 * @returns {number | null}
 */
export function x_at(ts, logical) {
	const i = Math.floor(logical);
	const a = ts.logicalToCoordinate(i);
	if (a == null || logical === i) return a ?? null;
	const b = ts.logicalToCoordinate(i + 1);
	return b == null ? a : a + (b - a) * (logical - i);
}

/**
 * Where each horizontal line's text goes (they all end at the right edge): just above its line, or higher while
 * another's text is already there - the Holdings "Bought 10000 Average Cost" line on the user's own Bought
 * line (24 Nov 2026), or two lines a few pixels apart. Pure - tested.
 * @param {number[]} ys the lines' y, in drawing order @param {number} [h] a text's height
 * @returns {number[]} each text's bottom
 */
export function stack_labels(ys, h = 14) {
	/** @type {number[]} */
	const placed = [];
	return ys.map((y) => {
		let bottom = y - 3;
		for (
			let hit = placed.filter((p) => Math.abs(p - bottom) < h);
			hit.length;
			hit = placed.filter((p) => Math.abs(p - bottom) < h)
		)
			bottom = Math.min(...hit) - h;
		placed.push(bottom);
		return bottom;
	});
}

/** @param {number} px @param {number} py @param {{ x1: number, y1: number, x2: number, y2: number }} s */
export function dist_to_segment(px, py, s) {
	const dx = s.x2 - s.x1;
	const dy = s.y2 - s.y1;
	const len2 = dx * dx + dy * dy;
	if (!len2) return Math.hypot(px - s.x1, py - s.y1);
	const t = Math.max(0, Math.min(1, ((px - s.x1) * dx + (py - s.y1) * dy) / len2));
	return Math.hypot(px - (s.x1 + t * dx), py - (s.y1 + t * dy));
}
