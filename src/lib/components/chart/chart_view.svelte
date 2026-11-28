<script>
	/**
	 * The chart: TradingView's Lightweight Charts, dressed as TradingView (black, #089981 / #F23645 candles),
	 * with the volume at the bottom of the price pane, moving averages on the price, and the dividend yield in a
	 * pane of its own. Legends over each pane (OHLC, indicator values), as TradingView has them.
	 *
	 * Drawings: drawings_layer.js draws them; this component does the mouse - placing a line with the tool
	 * chosen on the left, selecting, dragging a line or a trend line's end, double-click for its settings,
	 * right-click for its menu, Delete to remove it. While a line is being placed or dragged the chart doesn't pan.
	 */
	import { onMount, onDestroy, untrack } from 'svelte';
	import { createChart, CandlestickSeries, BarSeries, LineSeries, AreaSeries, HistogramSeries, CrosshairMode, LineStyle, ColorType } from 'lightweight-charts';
	import { DrawingsLayer } from '$lib/chart/drawings_layer.js';
	import { EventsLayer, earnings_tone } from '$lib/chart/events_layer.js';
	import { time_to_logical, logical_to_time, snap_time } from '$lib/chart/time_map.js';
	import { price_decimals, fmt_price, fmt_change, fmt_volume, fmt_bar_time, fmt_tick, fmt_event_day, tone } from '$lib/chart/format.js';
	import { compute, INDICATORS } from '$lib/indicators/index.js';
	import Icon from '$lib/components/ui/icon.svelte';
	import { headline_figures, figure_name, figure_row, figure_text, figure_change } from '$lib/figures.js';

	/**
	 * @typedef {{ t: number, o: number, h: number, l: number, c: number, v: number }} Bar
	 * @typedef {import('$lib/chart/drawings_layer.js').Drawing} Drawing
	 */

	/** @type {{
	 *   symbol: any, tf: string, step: number, chart_type: string, bars: Bar[], dividends: any[], indicators: any[], drawings: Drawing[], tz: string, events?: any,
	 *   tool?: string, magnet?: boolean, drawings_hidden?: boolean, drawings_locked?: boolean, more?: boolean, stale?: string, updating?: boolean, loading?: boolean,
	 *   on_save_drawing: (d: any) => Promise<any>, on_delete_drawing: (id: string) => void, on_drawing_menu: (d: Drawing, at: { x: number, y: number }) => void,
	 *   on_drawing_settings: (d: Drawing) => void, on_need_more: () => void, on_indicator_settings: (id: string) => void,
	 *   on_indicator_toggle: (id: string) => void, on_indicator_remove: (id: string) => void, on_symbol_click: () => void, on_tool_used: () => void
	 * }} */
	let {
		symbol,
		tf,
		step,
		chart_type,
		bars,
		dividends,
		indicators,
		drawings,
		tz,
		events = null,
		tool = 'cursor',
		magnet = false,
		drawings_hidden = false,
		drawings_locked = false,
		more = false,
		stale = '',
		updating = false,
		loading = false,
		on_save_drawing,
		on_delete_drawing,
		on_drawing_menu,
		on_drawing_settings,
		on_need_more,
		on_indicator_settings,
		on_indicator_toggle,
		on_indicator_remove,
		on_symbol_click,
		on_tool_used
	} = $props();

	/** @type {HTMLDivElement} */
	let box;
	/** @type {any} */
	let chart = null;
	/** @type {any} */
	let main = null;
	/** @type {DrawingsLayer} */
	let layer;
	/** @type {EventsLayer} the D and E markers */
	let events_layer;
	/** @type {import('$lib/chart/events_layer.js').Marker | null} the marker whose card is open */
	let event_card = $state(null);
	/** where the card goes (worked out when it opens) */
	let card_at = $state({ left: 8, bottom: 40, max: 400 });
	let more_dividends = $state(false);
	/** @type {Map<string, any>} indicator plot -> series */
	const plot_series = new Map();
	/** @type {Map<string, any>} indicator plot -> its data (for the legend) */
	const plot_data = new Map();

	const intraday = $derived(/m$|h$/.test(tf));
	const decimals = $derived(price_decimals(bars.map((b) => b.c)));

	/** what the legend shows: the bar under the crosshair, else the last one */
	let hover_index = $state(-1);
	/** @type {Record<string, number | null>} indicator plot -> value at the crosshair */
	let hover_values = $state({});
	/** @type {{ id: string, top: number }[]} where each own-pane indicator's legend goes */
	let pane_legends = $state([]);
	let cursor = $state('');
	/** bumped when the indicators are worked out again, so the legends read the new values */
	let plots_version = $state(0);

	const shown = $derived(hover_index >= 0 && hover_index < bars.length ? hover_index : bars.length - 1);
	const bar = $derived(bars[shown]);
	const prev = $derived(shown > 0 ? bars[shown - 1] : null);

	/** @type {{ kind: string, points: any[] } | null} a trend line waiting for its second point */
	let pending = null;
	/** @type {{ id: string, part: string, x: number, y: number, logical: number, price: number, start: Drawing, moved: boolean, start_moved?: Drawing } | null} */
	let drag = null;

	const times = () => bars.map((b) => b.t);

	onMount(() => {
		chart = createChart(box, {
			autoSize: true,
			layout: {
				background: { type: ColorType.Solid, color: '#000000' },
				textColor: '#b8b8b8',
				fontSize: 12,
				fontFamily: '-apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif',
				attributionLogo: false,
				panes: { separatorColor: '#2a2a2a', separatorHoverColor: 'rgba(41, 98, 255, 0.35)', enableResize: true }
			},
			grid: { vertLines: { color: '#151515' }, horzLines: { color: '#151515' } },
			crosshair: {
				mode: CrosshairMode.Normal,
				vertLine: { color: '#9598a1', width: 1, style: LineStyle.LargeDashed, labelBackgroundColor: '#363a45' },
				horzLine: { color: '#9598a1', width: 1, style: LineStyle.LargeDashed, labelBackgroundColor: '#363a45' }
			},
			rightPriceScale: { borderColor: '#2a2a2a', scaleMargins: { top: 0.08, bottom: 0.08 } },
			timeScale: {
				borderColor: '#2a2a2a',
				rightOffset: 10,
				barSpacing: 7,
				timeVisible: intraday,
				secondsVisible: false,
				tickMarkFormatter: (/** @type {number} */ t, /** @type {number} */ type) => fmt_tick(t, type, /m$|h$/.test(tf), tz)
			},
			localization: {
				timeFormatter: (/** @type {number} */ t) => fmt_bar_time(t, /m$|h$/.test(tf), tz)
			}
		});
		layer = new DrawingsLayer({ times, step: () => step, decimals: () => decimals, fmt_time: (t) => fmt_bar_time(t, /m$|h$/.test(tf), tz) });
		events_layer = new EventsLayer({ times, step: () => step });
		make_main();
		chart.subscribeCrosshairMove(on_crosshair);
		chart.timeScale().subscribeVisibleLogicalRangeChange(on_range);
		const ro = new ResizeObserver(() => place_legends());
		ro.observe(box);
		return () => ro.disconnect();
	});

	onDestroy(() => {
		chart?.remove();
		chart = null;
	});

	function make_main() {
		if (main) {
			main.detachPrimitive(events_layer);
			main.detachPrimitive(layer);
			chart.removeSeries(main);
		}
		const up = '#089981';
		const down = '#F23645';
		const fmt = { type: 'price', precision: decimals, minMove: 1 / 10 ** decimals };
		if (chart_type === 'bars') main = chart.addSeries(BarSeries, { upColor: up, downColor: down, thinBars: false, priceFormat: fmt });
		else if (chart_type === 'line') main = chart.addSeries(LineSeries, { color: '#2962FF', lineWidth: 2, priceFormat: fmt });
		else if (chart_type === 'area') main = chart.addSeries(AreaSeries, { lineColor: '#2962FF', topColor: 'rgba(41, 98, 255, 0.28)', bottomColor: 'rgba(41, 98, 255, 0.02)', lineWidth: 2, priceFormat: fmt });
		else
			main = chart.addSeries(CandlestickSeries, {
				upColor: chart_type === 'hollow' ? 'rgba(0,0,0,0)' : up,
				downColor: down,
				borderUpColor: up,
				borderDownColor: down,
				wickUpColor: up,
				wickDownColor: down,
				priceFormat: fmt
			});
		main.attachPrimitive(events_layer);
		main.attachPrimitive(layer);
		set_main_data(true);
	}

	/** @param {Bar} b */
	const point = (b) => (chart_type === 'line' || chart_type === 'area' ? { time: b.t, value: b.c } : { time: b.t, open: b.o, high: b.h, low: b.l, close: b.c });

	/** @type {number[]} */
	let last_times = [];

	/** @param {boolean} [fresh] a new symbol / timeframe: fit, else keep the view where it was */
	function set_main_data(fresh = false) {
		if (!chart || !main) return;
		const ts = chart.timeScale();
		const before = ts.getVisibleLogicalRange();
		// older bars put in front: the view moves with them
		const added_in_front = !fresh && last_times.length && bars.length > last_times.length && bars[bars.length - 1].t === last_times[last_times.length - 1] ? bars.length - last_times.length : 0;
		main.applyOptions({ priceFormat: { type: 'price', precision: decimals, minMove: 1 / 10 ** decimals } });
		main.setData(bars.map(point));
		set_indicators();
		if (fresh) {
			// each new symbol / timeframe opens as Reset leaves it (the user, 24 Nov 2026: "we don't have to
			// remember the zoom you can just reset on each new symbol clicked")
			reset_view();
		} else if (added_in_front && before) ts.setVisibleLogicalRange({ from: before.from + added_in_front, to: before.to + added_in_front });
		last_times = bars.map((b) => b.t);
		layer.request_update();
		place_legends();
	}

	/** Every pane's price scale back to fitting what is shown. */
	function fit_prices() {
		chart.panes().forEach((/** @type {any} */ _p, /** @type {number} */ i) => chart.priceScale('right', i).applyOptions({ autoScale: true }));
	}

	/**
	 * Reset the view (the bottom bar's button, Alt+R - TradingView's; and every new symbol / timeframe): the
	 * newest bars at the usual spacing (spacing + scroll, not a logical range - that is wrong before the chart
	 * has its size), the price scales fitted, so the price is in the middle.
	 */
	export function reset_view() {
		if (!chart) return;
		const ts = chart.timeScale();
		ts.applyOptions({ barSpacing: 7, rightOffset: 10 });
		fit_prices();
		ts.scrollToRealTime();
	}

	/** A new price for the last bar (live): only that bar is redrawn. @param {Bar} b */
	export function update_last(b) {
		if (!main || !bars.length) return;
		main.update(point(b));
		// the indicators on the last bar
		set_indicators();
	}

	/** TradingView's bottom bar: 1D 5D 1M 3M 6M YTD 1Y 5Y All. @param {string} code */
	export function show_range(code) {
		if (!chart || !bars.length) return;
		const last = bars[bars.length - 1].t;
		const days = { '1D': 1, '5D': 5, '1M': 31, '3M': 92, '6M': 183, '1Y': 366, '5Y': 1827 }[code];
		let from = 0;
		if (code === 'YTD') from = Date.UTC(new Date(last * 1000).getUTCFullYear(), 0, 1) / 1000;
		else if (days) from = last - days * 86400;
		if (code === 'All') {
			chart.timeScale().fitContent();
			return;
		}
		const i = bars.findIndex((b) => b.t >= from);
		chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, i), to: bars.length + 3 });
		if (i <= 0 && more) on_need_more();
	}

	function set_indicators() {
		if (!chart) return;
		const want = new Set();
		let own_pane = 0;
		for (const ind of indicators) {
			const def = INDICATORS[ind.type];
			if (!def) continue;
			let pane = 0;
			if (def.pane === 'own') pane = ++own_pane;
			if (!ind.visible) continue;
			const r = compute(ind.type, bars, ind.inputs, { dividends });
			for (const p of r.plots) {
				const key = `${ind.id}:${p.key}`;
				want.add(key);
				let s = plot_series.get(key);
				if (s && s.__pane !== pane) {
					chart.removeSeries(s);
					s = null;
				}
				if (!s) {
					if (p.kind === 'histogram') {
						s = chart.addSeries(HistogramSeries, { priceScaleId: 'vol', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false }, pane);
						s.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
					} else {
						const vol_ma = def.pane === 'volume';
						s = chart.addSeries(
							LineSeries,
							{
								color: p.color,
								lineWidth: p.width || 1,
								priceLineVisible: false,
								lastValueVisible: !vol_ma,
								crosshairMarkerVisible: false,
								...(vol_ma ? { priceScaleId: 'vol' } : {}),
								priceFormat: def.pane === 'own' ? { type: 'price', precision: 2, minMove: 0.01 } : { type: 'price', precision: decimals, minMove: 1 / 10 ** decimals }
							},
							pane
						);
					}
					s.__pane = pane;
					plot_series.set(key, s);
					if (pane > 0) {
						// an indicator's pane: about a quarter of the height, as TradingView's (sizes are proportions,
						// so they hold before the chart has its size)
						const panes = chart.panes();
						panes[pane]?.setStretchFactor(0.34);
					}
				} else s.applyOptions({ color: p.color, lineWidth: p.width || 1 });
				s.setData(p.data);
				plot_data.set(key, p);
			}
		}
		for (const [key, s] of plot_series) {
			if (!want.has(key)) {
				chart.removeSeries(s);
				plot_series.delete(key);
				plot_data.delete(key);
			}
		}
		plots_version++;
		place_legends();
	}

	/** Where each own-pane legend goes: the top of its pane. */
	function place_legends() {
		if (!chart) return;
		const panes = chart.panes();
		/** @type {{ id: string, top: number }[]} */
		const out = [];
		let own = 0;
		for (const ind of indicators) {
			if (INDICATORS[ind.type]?.pane !== 'own') continue;
			own++;
			let top = 0;
			for (let k = 0; k < own && k < panes.length; k++) top += panes[k].getHeight() + 1;
			out.push({ id: ind.id, top });
		}
		pane_legends = out;
	}

	/** @param {any} param */
	function on_crosshair(param) {
		if (!param || param.time === undefined || param.logical === undefined) {
			hover_index = -1;
			hover_values = {};
			return;
		}
		hover_index = Math.round(param.logical);
		/** @type {Record<string, number | null>} */
		const vals = {};
		for (const [key, s] of plot_series) {
			const d = param.seriesData.get(s);
			vals[key] = d && 'value' in d ? d.value : null;
		}
		hover_values = vals;
	}

	let asked_more_at = 0;
	/** @param {any} range */
	function on_range(range) {
		if (!range || !more || loading) return;
		if (range.from < 30 && Date.now() - asked_more_at > 1500) {
			asked_more_at = Date.now();
			on_need_more();
		}
	}

	// ---- reacting to the page -------------------------------------------------------------------------------------

	let last_key = '';
	$effect(() => {
		// a new symbol, timeframe or set of bars
		const key = `${symbol?.id}:${tf}`;
		const b = bars;
		untrack(() => {
			if (!chart) return;
			const fresh = key !== last_key;
			last_key = key;
			chart.applyOptions({ timeScale: { timeVisible: /m$|h$/.test(tf) } });
			if (fresh) {
				pending = null;
				layer.set_preview(null);
				layer.set_selected(null);
				close_card();
			}
			if (b) set_main_data(fresh);
		});
	});

	let last_type = '';
	$effect(() => {
		const t = chart_type;
		untrack(() => {
			if (!chart || t === last_type) return;
			const first = !last_type;
			last_type = t;
			if (!first) make_main();
		});
	});

	$effect(() => {
		// indicators changed (added, removed, inputs, shown / hidden)
		JSON.stringify(indicators);
		JSON.stringify(dividends);
		untrack(() => chart && set_indicators());
	});

	$effect(() => {
		const list = drawings;
		untrack(() => layer?.set_drawings(list));
	});

	$effect(() => {
		const e = events;
		untrack(() => events_layer?.set_events(e?.symbol_id === symbol?.id ? e : null));
	});

	function close_card() {
		event_card = null;
		more_dividends = false;
		events_layer?.set_open(null);
	}

	$effect(() => {
		const h = drawings_hidden;
		untrack(() => layer?.set_hidden(h));
	});

	$effect(() => {
		// while a drawing tool is chosen, the chart doesn't pan under the mouse
		const t = tool;
		untrack(() => {
			if (!chart) return;
			chart.applyOptions({ handleScroll: t === 'cursor', handleScale: t === 'cursor' });
			if (t === 'cursor') {
				pending = null;
				layer?.set_preview(null);
			}
			cursor = t === 'cursor' ? '' : 'crosshair';
		});
	});

	// ---- the mouse and drawings --------------------------------------------------------------------------------------

	/** @param {MouseEvent | PointerEvent} e */
	function local(e) {
		const r = box.getBoundingClientRect();
		return { x: e.clientX - r.left, y: e.clientY - r.top };
	}

	function pane_size() {
		return { width: chart.timeScale().width(), height: chart.panes()[0].getHeight() };
	}

	/** in the price pane (not the axis, not another pane)? @param {{ x: number, y: number }} p */
	function in_main(p) {
		const { width, height } = pane_size();
		return p.x >= 0 && p.x < width && p.y >= 0 && p.y < height;
	}

	/** The time and price under a pixel; the magnet snaps the price to the bar's open / high / low / close. */
	function value_at(/** @type {{ x: number, y: number }} */ p, snap = true) {
		const logical = layer.logical_of(p.x);
		if (logical == null) return null;
		const time = snap ? snap_time(times(), logical, step) : logical_to_time(times(), logical, step);
		let price = layer.price_of(p.y);
		if (price == null) return null;
		if (magnet) {
			const i = Math.round(logical);
			const b = bars[i];
			if (b) {
				let best = price;
				let best_d = 14;
				for (const v of [b.o, b.h, b.l, b.c]) {
					const y = layer.y_of(v);
					if (y != null && Math.abs(y - p.y) < best_d) {
						best_d = Math.abs(y - p.y);
						best = v;
					}
				}
				price = best;
			}
		}
		return { time, price: Math.round(price * 10 ** (decimals + 2)) / 10 ** (decimals + 2) };
	}

	/** @param {string} kind */
	function default_style(kind) {
		return { color: kind === 'horizontal_line' ? '#FFB74D' : kind === 'trend_line' ? '#FFEB3B' : '#2962FF', width: 2, line_style: 0, text: '', extend_left: false, extend_right: false };
	}

	// ---- panning up and down ----
	// lightweight-charts moves the price with the mouse only while the price scale is NOT fitting itself
	// (autoScale), and decides that as the drag starts - after Reset (or on a new symbol) the chart wouldn't move
	// up or down. So, as TradingView does: when a pan starts its pane stops fitting; a pan that went (nearly)
	// only sideways fits again when let go, one that went up or down leaves it where it was put.
	/** @type {{ y: number, pane: number, was_auto: boolean | null, dy: number } | null} */
	let pan = null;

	/** which pane a y is in (-1: none) @param {number} y */
	function pane_at(y) {
		let top = 0;
		const panes = chart.panes();
		for (let i = 0; i < panes.length; i++) {
			top += panes[i].getHeight();
			if (y < top) return i;
			top += 1;
		}
		return -1;
	}

	/** @param {{ x: number, y: number }} p */
	function start_pan(p) {
		const pane = p.x >= 0 && p.x < chart.timeScale().width() ? pane_at(p.y) : -1;
		pan = pane < 0 ? null : { y: p.y, pane, was_auto: null, dy: 0 };
	}

	function end_pan() {
		if (pan?.was_auto && pan.dy < 6 && chart) chart.priceScale('right', pan.pane).applyOptions({ autoScale: true });
		pan = null;
	}

	/** @param {PointerEvent} e */
	function on_pointer_move(e) {
		if (!chart) return;
		const p = local(e);
		if (pan && !drag && e.buttons & 1) {
			// the first move of a pan: before lightweight-charts starts its own (pointer events come first)
			if (pan.was_auto === null) {
				const s = chart.priceScale('right', pan.pane);
				pan.was_auto = !!s.options().autoScale;
				if (pan.was_auto) s.applyOptions({ autoScale: false });
			}
			pan.dy = Math.max(pan.dy, Math.abs(p.y - pan.y));
			return;
		}
		if (drag) {
			drag_to(p);
			return;
		}
		if (tool === 'trend_line' && pending) {
			const v = value_at(p, false);
			if (v) layer.set_preview({ id: 'preview', kind: 'trend_line', points: [pending.points[0], v], style: default_style('trend_line') });
			return;
		}
		if (tool !== 'cursor') return;
		if (!in_main(p)) {
			layer.set_hover(null);
			cursor = '';
			return;
		}
		if (events_layer.hit(p.x, p.y)) {
			layer.set_hover(null);
			cursor = 'pointer';
			return;
		}
		const { width, height } = pane_size();
		const hit = layer.hit_test(p.x, p.y, width, height);
		layer.set_hover(hit?.id || null);
		cursor = hit ? (drawings_locked ? 'pointer' : hit.part === 'line' ? 'move' : 'grab') : '';
	}

	/** @param {PointerEvent} e */
	async function on_pointer_down(e) {
		if (!chart || e.button !== 0) return;
		const p = local(e);
		pan = null;
		if (!in_main(p)) {
			if (tool === 'cursor') start_pan(p);
			return;
		}
		if (tool !== 'cursor') {
			e.stopPropagation();
			e.preventDefault();
			const v = value_at(p);
			if (!v) return;
			if (tool === 'horizontal_line' || tool === 'vertical_line') {
				await place({ kind: tool, points: [v], style: default_style(tool) });
			} else if (tool === 'trend_line') {
				if (!pending) {
					pending = { kind: 'trend_line', points: [v] };
					layer.set_preview({ id: 'preview', kind: 'trend_line', points: [v, v], style: default_style('trend_line') });
				} else {
					const first = pending.points[0];
					pending = null;
					layer.set_preview(null);
					if (first.time !== v.time || first.price !== v.price) await place({ kind: 'trend_line', points: [first, v], style: default_style('trend_line') });
				}
			}
			return;
		}
		// a D / E marker: its card (again: closed)
		const m = events_layer.hit(p.x, p.y);
		if (m) {
			e.stopPropagation();
			e.preventDefault();
			const same = event_card && event_card.kind === m.kind && event_card.x === m.x;
			close_card();
			if (!same) {
				// it grows upwards from the marker: no taller than the room above it (it scrolls)
				card_at = { left: Math.max(8, Math.min(m.x - 30, box.clientWidth - 300)), bottom: box.clientHeight - m.y + 16, max: Math.max(160, m.y - 24) };
				event_card = m;
				events_layer.set_open(m);
			}
			return;
		}
		if (event_card) close_card();
		const { width, height } = pane_size();
		const hit = layer.hit_test(p.x, p.y, width, height);
		if (!hit) {
			layer.set_selected(null);
			start_pan(p);
			return;
		}
		layer.set_selected(hit.id);
		if (drawings_locked) {
			start_pan(p);
			return;
		}
		const d = drawings.find((x) => x.id === hit.id);
		if (!d) return;
		e.stopPropagation();
		e.preventDefault();
		chart.applyOptions({ handleScroll: false, handleScale: false });
		box.setPointerCapture(e.pointerId);
		drag = { id: d.id, part: hit.part, x: p.x, y: p.y, logical: layer.logical_of(p.x) ?? 0, price: layer.price_of(p.y) ?? 0, start: structuredClone($state.snapshot(d)), moved: false };
	}

	/** @param {{ x: number, y: number }} p */
	function drag_to(p) {
		if (!drag) return;
		if (Math.abs(p.x - drag.x) + Math.abs(p.y - drag.y) > 2) drag.moved = true;
		if (!drag.moved) return;
		const d = structuredClone(drag.start);
		if (drag.part === 'p0' || drag.part === 'p1') {
			const v = value_at(p, false);
			if (!v) return;
			d.points[drag.part === 'p0' ? 0 : 1] = v;
		} else {
			const dl = (layer.logical_of(p.x) ?? drag.logical) - drag.logical;
			const dp = (layer.price_of(p.y) ?? drag.price) - drag.price;
			const ts = times();
			d.points = d.points.map((/** @type {any} */ q) => ({
				time: d.kind === 'horizontal_line' ? q.time : snap_time(ts, time_to_logical(ts, q.time, step) + dl, step),
				price: d.kind === 'vertical_line' ? q.price : Math.round((q.price + dp) * 10 ** (decimals + 2)) / 10 ** (decimals + 2)
			}));
		}
		// shown straight away; saved when let go
		layer.set_drawings(drawings.map((x) => (x.id === d.id ? d : x)));
		drag.start_moved = d;
	}

	/** @param {PointerEvent} e */
	async function on_pointer_up(e) {
		if (!drag) return;
		const done = drag;
		drag = null;
		try {
			box.releasePointerCapture(e.pointerId);
		} catch {
			// not captured
		}
		chart.applyOptions({ handleScroll: tool === 'cursor', handleScale: tool === 'cursor' });
		if (done.moved && done.start_moved) await on_save_drawing(done.start_moved);
	}

	/** @param {any} d */
	async function place(d) {
		const saved = await on_save_drawing(d);
		if (saved?.id) layer.set_selected(saved.id);
		on_tool_used();
	}

	/** @param {MouseEvent} e */
	function on_dblclick(e) {
		const p = local(e);
		if (!chart || tool !== 'cursor' || !in_main(p)) return;
		const { width, height } = pane_size();
		const hit = layer.hit_test(p.x, p.y, width, height);
		const d = hit && drawings.find((x) => x.id === hit.id);
		if (d) {
			e.stopPropagation();
			on_drawing_settings(d);
		}
	}

	/** @param {MouseEvent} e */
	function on_contextmenu(e) {
		const p = local(e);
		if (!chart || !in_main(p)) return;
		const { width, height } = pane_size();
		const hit = layer.hit_test(p.x, p.y, width, height);
		const d = hit && drawings.find((x) => x.id === hit.id);
		if (d) {
			e.preventDefault();
			layer.set_selected(d.id);
			on_drawing_menu(d, { x: e.clientX, y: e.clientY });
		}
	}

	/** @param {KeyboardEvent} e */
	function on_key(e) {
		const t = /** @type {HTMLElement} */ (e.target);
		if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
		if (e.key === 'Escape') {
			close_card();
			if (pending) {
				pending = null;
				layer.set_preview(null);
			}
			layer.set_selected(null);
		}
		if ((e.key === 'Delete' || e.key === 'Backspace') && layer?.selected && !drawings_locked) {
			const id = layer.selected;
			layer.set_selected(null);
			on_delete_drawing(id);
		}
	}

	/** the selected drawing (for the page's menu) */
	export function selected_drawing() {
		return drawings.find((d) => d.id === layer?.selected) || null;
	}

	// ---- the legends ------------------------------------------------------------------------------------------------

	/** @param {any} ind */
	function legend_name(ind) {
		const def = INDICATORS[ind.type];
		if (ind.type === 'sma') return `SMA ${ind.inputs.length} ${ind.inputs.source}`;
		const extra = (def?.legend_inputs || []).map((k) => ind.inputs[k]).join(' ');
		return `${def?.name || ind.type}${extra ? ' ' + extra : ''}`;
	}

	/** an indicator's values for the legend @param {any} ind */
	function legend_values(ind) {
		/** @type {{ color: string, text: string }[]} */
		const out = [];
		for (const [key, p] of plot_data) {
			if (!key.startsWith(`${ind.id}:`) || p.kind === 'histogram') continue;
			let v = hover_index >= 0 ? hover_values[key] : p.data.length ? p.data[p.data.length - 1].value : null;
			if (v == null) continue;
			out.push({ color: p.color, text: INDICATORS[ind.type]?.pane === 'own' ? v.toFixed(2) : fmt_price(v, decimals) });
		}
		return out;
	}

	const volume_ind = $derived(indicators.find((i) => i.type === 'volume'));
	const main_inds = $derived(indicators.filter((i) => INDICATORS[i.type]?.pane === 'main'));
	const own_inds = $derived(indicators.filter((i) => INDICATORS[i.type]?.pane === 'own'));
	const tf_label = $derived({ '1D': '1D', '1W': '1W', '1M': '1M' }[tf] || tf);
	// a reactive read of hover_values so legends refresh with the crosshair
	const legend_tick = $derived(JSON.stringify(hover_values) + hover_index + bars.length + ':' + plots_version);
</script>

<svelte:window onkeydown={on_key} onpointerup={end_pan} onpointercancel={end_pan} />

<div class="relative h-full w-full select-none" style:cursor>
	<div
		bind:this={box}
		class="absolute inset-0"
		role="application"
		aria-label="Chart"
		onpointermovecapture={on_pointer_move}
		onpointerdowncapture={on_pointer_down}
		onpointerup={on_pointer_up}
		onpointercancel={on_pointer_up}
		ondblclickcapture={on_dblclick}
		oncontextmenu={on_contextmenu}
	></div>

	<!-- a D / E / S marker's card (TradingView's) -->
	{#if event_card}
		{@const c = event_card}
		<div
			class="absolute z-30 w-[290px] overflow-y-auto rounded-md border border-tv-line-strong bg-tv-popup px-4 py-3 text-[13px] shadow-xl"
			style:left="{card_at.left}px"
			style:bottom="{card_at.bottom}px"
			style:max-height="{card_at.max}px"
			role="dialog"
			aria-label={c.kind === 'dividend' ? 'Dividends' : c.kind === 'split' ? 'Split' : 'Earnings'}
		>
			<button class="absolute top-2 right-2 rounded p-0.5 text-tv-muted hover:bg-tv-hover-strong hover:text-tv-white" aria-label="Close" onclick={close_card}><Icon name="close" size={18} /></button>
			{#if c.kind === 'dividend'}
				{@const d = c.item}
				<div class="mb-2 flex items-center gap-2">
					<span class="flex h-5 w-5 items-center justify-center rounded-full border-2 border-[#2962FF] text-[11px] font-bold text-[#2962FF]">D</span>
					<span class="text-[15px] font-semibold text-tv-white">Dividends</span>
				</div>
				<div class="tabular grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
					<span class="text-tv-muted">Ex-dividend date</span><span class="text-tv-white">{fmt_event_day(d.ex_day)}</span>
					{#if d.paid != null}
						<!-- before a split: what was paid a share then, and as it is now (TradingView's card) -->
						<span class="text-tv-muted">Amount</span><span class="text-tv-white">{d.paid.toLocaleString('en-US', { maximumFractionDigits: 6 })} {symbol?.currency || ''}</span>
						<span class="text-tv-muted">Adjusted amount</span><span class="text-tv-white">{d.amount?.toLocaleString('en-US', { maximumFractionDigits: 6 })} {symbol?.currency || ''}</span>
					{:else}
						<span class="text-tv-muted">Amount</span><span class="text-tv-white">{d.amount != null ? `${d.amount.toLocaleString('en-US', { maximumFractionDigits: 6 })} ${symbol?.currency || ''}` : 'Not known yet'}</span>
					{/if}
					<span class="text-tv-muted">Payment date</span><span class="text-tv-white">{d.pay_day != null ? fmt_event_day(d.pay_day) : '—'}</span>
				</div>
				<button class="mt-3 rounded border border-tv-line-strong px-3 py-1 text-tv-text hover:bg-tv-hover-strong hover:text-tv-white" onclick={() => (more_dividends = !more_dividends)}>
					{more_dividends ? 'Fewer' : 'More'} {symbol?.ticker || ''} dividends
				</button>
				{#if more_dividends}
					<div class="tabular mt-2 max-h-48 overflow-y-auto border-t border-tv-line pt-1">
						{#each [...(events?.dividends || [])].reverse() as x (x.ex_day)}
							<div class="flex justify-between gap-3 py-0.5 {x.ex_day === d.ex_day ? 'text-tv-white' : 'text-tv-text'}">
								<span>{fmt_event_day(x.ex_day)}</span>
								<span>{x.amount != null ? x.amount.toLocaleString('en-US', { maximumFractionDigits: 6 }) : '—'}</span>
								<span class="text-tv-muted">{x.pay_day != null ? `paid ${fmt_event_day(x.pay_day)}` : ''}</span>
							</div>
						{/each}
					</div>
				{/if}
			{:else if c.kind === 'split'}
				{@const s = c.item}
				{@const f = s.denominator / s.numerator}
				<div class="mb-2 flex items-center gap-2">
					<span class="flex h-5 w-5 items-center justify-center rounded-full border-2 border-[#FF9800] text-[11px] font-bold text-[#FF9800]">S</span>
					<span class="text-[15px] font-semibold text-tv-white">Split: {s.numerator}/{s.denominator}</span>
				</div>
				<div class="text-tv-white">{fmt_event_day(s.day)}</div>
				{#if s.found}
					<p class="mt-2 text-xs leading-5 text-tv-muted">
						Not in {symbol?.ticker || 'its'} price data: found {s.source === 'price jump' ? 'from the jump in its price' : `on Yahoo ${s.source}`}. The prices before it are {f >= 1 ? `multiplied by ${f}` : `divided by ${1 / f}`}, so the chart and the dividend yield run on.
					</p>
				{/if}
			{:else}
				{@const e = c.item}
				{@const to_come = e.time * 1000 > Date.now()}
				{@const surprise = e.eps_actual != null && e.eps_estimate ? ((e.eps_actual - e.eps_estimate) / Math.abs(e.eps_estimate)) * 100 : null}
				<div class="mb-2 flex items-center gap-2">
					<span class="flex h-5 w-5 items-center justify-center rounded-[3px] border-2 text-[11px] font-bold" style:border-color={earnings_tone(e)} style:color={earnings_tone(e)}>E</span>
					<span class="text-[15px] font-semibold text-tv-white">{to_come ? 'Next earnings' : 'Earnings'}</span>
				</div>
				{@const r = e.reported?.figures?.length ? e.reported : null}
				<div class="tabular grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
					<span class="text-tv-muted">Date</span><span class="text-tv-white">{fmt_event_day(e.day)}</span>
					<!-- Yahoo's EPS against its estimate (left out when Yahoo has neither and the announcement's figures are here) -->
					{#if e.eps_actual != null || e.eps_estimate != null || !r}
						<span class="text-tv-muted">Reported EPS</span><span class="text-tv-white">{e.eps_actual != null ? e.eps_actual : '—'}</span>
						<span class="text-tv-muted">Estimate</span><span class="text-tv-white">{e.eps_estimate != null ? e.eps_estimate : '—'}</span>
					{/if}
					{#if surprise != null}<span class="text-tv-muted">Surprise</span><span class={tone(surprise)}>{surprise > 0 ? '+' : ''}{surprise.toFixed(2)}%</span>{/if}
				</div>
				<!-- what Claude took from the results announcement: the headline figures (against the year before) and its summary -->
				{#if r || e.summary}
					<div class="mt-3 border-t border-tv-line pt-2">
						{#if r}
							<div class="mb-1 text-xs text-tv-muted">{r.period || 'Reported'}</div>
							<div class="tabular grid grid-cols-[1fr_auto_auto] gap-x-3 gap-y-1">
								{#each headline_figures(r.figures) as f (figure_row(f))}
									{@const ch = figure_change(f)}
									<span class="truncate text-tv-muted">{figure_name(f)}</span>
									<span class="text-right text-tv-white">{figure_text(f.value, f.unit, r.currency)}</span>
									<span class="w-10 text-right text-xs {ch == null ? 'text-tv-muted' : tone(ch)}" title={f.prior != null ? `A year before: ${figure_text(f.prior, f.unit, r.currency)}` : ''}>{ch == null ? '' : `${ch > 0 ? '+' : ''}${ch.toFixed(0)}%`}</span>
								{/each}
							</div>
						{/if}
						{#if e.summary}<p class="mt-2 text-xs leading-5 text-tv-text">{e.summary}</p>{/if}
					</div>
				{/if}
				{#if symbol?.tv_symbol && !to_come}
					<a href="/financials/{encodeURIComponent(symbol.tv_symbol)}" class="mt-2 inline-block text-xs text-tv-blue hover:underline">Financials</a>
				{/if}
			{/if}
		</div>
	{/if}

	<!-- the price pane's legend -->
	<div class="pointer-events-none absolute top-2 left-3 z-10 max-w-[calc(100%-90px)] text-[13px] leading-[22px]">
		<div class="flex flex-wrap items-center gap-x-2">
			<button class="pointer-events-auto font-medium text-tv-white hover:underline" onclick={on_symbol_click}>
				{symbol?.name || symbol?.ticker || ''}
			</button>
			<span class="text-tv-muted">· {tf_label} · {symbol?.exchange || ''}</span>
			{#if bar}
				{@const ch = prev ? bar.c - prev.c : 0}
				{@const pct = prev && prev.c ? (ch / prev.c) * 100 : 0}
				<span class="tabular flex gap-2 {bar.c >= bar.o ? 'text-tv-up' : 'text-tv-down'}">
					<span><span class="text-tv-muted">O</span>{fmt_price(bar.o, decimals)}</span>
					<span><span class="text-tv-muted">H</span>{fmt_price(bar.h, decimals)}</span>
					<span><span class="text-tv-muted">L</span>{fmt_price(bar.l, decimals)}</span>
					<span><span class="text-tv-muted">C</span>{fmt_price(bar.c, decimals)}</span>
					<span class={tone(ch)}>{fmt_change(ch, decimals)} ({fmt_change(pct, 2)}%)</span>
				</span>
			{/if}
		</div>
		{#if volume_ind && volume_ind.visible && bar}
			<div class="group pointer-events-auto flex w-fit items-center gap-2">
				<span>Vol</span><span class="tabular {bar.c >= bar.o ? 'text-tv-up' : 'text-tv-down'}">{fmt_volume(bar.v)}</span>
				{@render buttons(volume_ind)}
			</div>
		{/if}
		{#each main_inds as ind (ind.id)}
			<div class="group pointer-events-auto flex w-fit items-center gap-2" data-tick={legend_tick}>
				<span class={ind.visible ? '' : 'text-tv-faint'}>{legend_name(ind)}</span>
				{#if ind.visible}
					{#each legend_values(ind) as v}<span class="tabular" style:color={v.color}>{v.text}</span>{/each}
				{/if}
				{@render buttons(ind)}
			</div>
		{/each}
		{#if stale}
			<div class="pointer-events-auto mt-1 w-fit rounded bg-tv-popup px-2 text-xs text-tv-orange">Prices may be old: {stale}</div>
		{:else if updating}
			<div class="mt-1 w-fit rounded bg-tv-popup px-2 text-xs text-tv-muted">Getting the newest prices from {symbol?.source === 'ibkr' ? 'IBKR' : 'the source'}…</div>
		{/if}
		{#if symbol && symbol.status !== 'ok'}
			<div class="pointer-events-auto mt-1 w-fit rounded bg-tv-popup px-2 text-xs text-tv-orange">{symbol.tv_symbol} has no price source yet</div>
		{/if}
	</div>

	<!-- each indicator pane's legend -->
	{#each own_inds as ind (ind.id)}
		{@const at = pane_legends.find((x) => x.id === ind.id)}
		{#if at}
			<div class="group pointer-events-auto absolute left-3 z-10 flex items-center gap-2 text-[13px] leading-[22px]" style:top="{at.top + 4}px" data-tick={legend_tick}>
				<span class={ind.visible ? '' : 'text-tv-faint'}>{legend_name(ind)}</span>
				{#if ind.visible}
					{#each legend_values(ind) as v}<span class="tabular" style:color={v.color}>{v.text}</span>{/each}
				{/if}
				{@render buttons(ind)}
			</div>
		{/if}
	{/each}

	{#if loading}
		<div class="pointer-events-none absolute inset-x-0 top-1/2 z-10 -translate-y-1/2 text-center text-sm text-tv-muted">Loading…</div>
	{/if}
</div>

{#snippet buttons(/** @type {any} */ ind)}
	<span class="hidden items-center gap-0.5 group-hover:flex">
		<button class="rounded p-0.5 text-tv-muted hover:bg-tv-hover-strong hover:text-tv-white" title={ind.visible ? 'Hide' : 'Show'} onclick={() => on_indicator_toggle(ind.id)}>
			<Icon name={ind.visible ? 'eye' : 'eye_off'} size={18} />
		</button>
		<button class="rounded p-0.5 text-tv-muted hover:bg-tv-hover-strong hover:text-tv-white" title="Settings" onclick={() => on_indicator_settings(ind.id)}>
			<Icon name="gear" size={18} />
		</button>
		<button class="rounded p-0.5 text-tv-muted hover:bg-tv-hover-strong hover:text-tv-white" title="Remove" onclick={() => on_indicator_remove(ind.id)}>
			<Icon name="close" size={18} />
		</button>
	</span>
{/snippet}
