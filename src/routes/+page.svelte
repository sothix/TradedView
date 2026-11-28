<script>
	/**
	 * The chart page - the whole app, laid out as TradingView's: the top bar (symbol, timeframes, chart type,
	 * indicators, alert), the drawing tools on the left, the chart, the watchlist / alerts on the right with
	 * the icon strip, the date ranges and the clock at the bottom.
	 *
	 * Keys (TradingView's): type a letter to search a symbol, Up / Down through the watchlist, Alt+H a
	 * horizontal line, Alt+T a trend line, Alt+V a vertical line, Alt+A an alert, Alt+R reset the chart's view,
	 * Esc back to the cursor.
	 */
	import { onMount, untrack } from 'svelte';
	import { get_json, post_json } from '$lib/client/api.js';
	import { listen } from '$lib/live_feed.js';
	import { TIMEFRAMES, FAVOURITES, seconds_of, bar_start } from '$lib/chart/timeframes.js';
	import { price_decimals, fmt_last, fmt_pct, fmt_clock } from '$lib/chart/format.js';
	import { INDICATORS, default_inputs } from '$lib/indicators/index.js';
	import ChartView from '$lib/components/chart/chart_view.svelte';
	import SymbolSearch from '$lib/components/symbol_search.svelte';
	import WatchlistPanel from '$lib/components/watchlist_panel.svelte';
	import AlertsPanel from '$lib/components/alerts_panel.svelte';
	import NewsPanel from '$lib/components/news_panel.svelte';
	import AlertDialog from '$lib/components/alert_dialog.svelte';
	import IndicatorSettings from '$lib/components/indicator_settings.svelte';
	import DrawingSettings from '$lib/components/drawing_settings.svelte';
	import Dialog from '$lib/components/dialog.svelte';
	import Icon from '$lib/components/ui/icon.svelte';
	import SymbolDetails from '$lib/components/symbol_details.svelte';

	/** @type {{ data: any }} */
	let { data } = $props();
	// the page's starting state, read once on purpose (it then lives here and is saved back as it changes)
	const initial = untrack(() => data);

	// ---- the chart -------------------------------------------------------------------------------------------------
	/** @type {{ tv_symbol: string, tf: string, chart_type: string, indicators: any[] }} */
	let chart = $state(structuredClone(initial.chart));
	/** @type {any} */
	let symbol = $state(null);
	/** @type {any[]} */
	let bars = $state.raw([]);
	/** @type {any[]} */
	let dividends = $state.raw([]);
	/** @type {any} the IBKR position of the chart's symbol: { position, avg_cost, buys, fills } (null: not held) */
	let position = $state.raw(null);
	/** @type {any} the chart symbol's dividends and earnings (the D and E markers): { symbol_id, dividends, earnings } */
	let events = $state.raw(null);
	/** @type {any[]} */
	let drawings = $state.raw([]);
	let more = $state(false);
	let stale = $state('');
	/** the chart shows the bars kept while the source (IBKR) sends newer ones: redrawn when they come (live) */
	let updating = $state(false);
	let loading = $state(false);
	let chart_error = $state('');
	/** @type {any} */
	let view = $state();

	let tool = $state('cursor');
	let magnet = $state(false);
	let drawings_hidden = $state(false);
	let drawings_locked = $state(false);

	// ---- the right side --------------------------------------------------------------------------------------------
	let right_panel = $state(initial.right_panel || 'watchlist');

	// ---- the line between the watchlist and the symbol's details: dragged, each keeps at least 20% ----
	let watch_split = $state(Math.min(0.8, Math.max(0.2, Number(initial.watch_split) || 0.6)));
	/** @type {HTMLElement | undefined} */
	let aside_el = $state();
	let splitting = false;
	/** @param {number} v */
	const set_split = (v) => (watch_split = Math.min(0.8, Math.max(0.2, v)));
	const save_split = () => post_json('/api/settings', { key: 'watch_split', value: watch_split }).catch(() => {});
	/** @param {PointerEvent} e */
	function split_down(e) {
		if (e.button !== 0) return;
		e.preventDefault();
		/** @type {HTMLElement} */ (e.currentTarget).setPointerCapture(e.pointerId);
		splitting = true;
	}
	/** @param {PointerEvent} e */
	function split_move(e) {
		if (!splitting || !aside_el) return;
		const r = aside_el.getBoundingClientRect();
		set_split((e.clientY - r.top) / r.height);
	}
	function split_up() {
		if (!splitting) return;
		splitting = false;
		save_split();
	}
	/** Up / Down move the line too (5% a press). @param {KeyboardEvent} e */
	function split_key(e) {
		if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
		e.preventDefault();
		e.stopPropagation();
		set_split(watch_split + (e.key === 'ArrowDown' ? 0.05 : -0.05));
		save_split();
	}
	/** @type {{ lists: any[], id: number, rows: any[] }} */
	let watch = $state({ lists: [], id: 0, rows: [] });
	/** @type {any} */
	let watch_panel = $state();
	let unseen_alerts = $state(0);
	/** important announcements since the News tab was last opened (its icon's red dot) */
	let unseen_news = $state(Number(initial.news_unseen) || 0);
	/** bumped when Claude has read more: the open News tab loads again */
	let news_refresh = $state(0);

	// ---- dialogs --------------------------------------------------------------------------------------------------
	/** @type {{ open: boolean, start: string, mode: 'chart' | 'add' }} */
	let search = $state({ open: false, start: '', mode: 'chart' });
	let indicators_open = $state(false);
	/** @type {string | null} */
	let ind_settings = $state(null);
	/** @type {any} */
	let drawing_settings = $state(null);
	/** @type {{ drawing: any, x: number, y: number } | null} */
	let drawing_menu = $state(null);
	/** @type {any} */
	let alert_dialog = $state(null);
	let tf_menu = $state(false);
	let type_menu = $state(false);
	/** @type {{ text: string, tone: string } | null} */
	let toast = $state(null);

	let ibkr = $state(initial.ibkr);
	/** @type {{ site: string, until: number, since: number }[]} price sources left alone after "too many requests" */
	let paused = $state(initial.paused || []);
	let now = $state(new Date());

	const step = $derived(seconds_of(chart.tf));
	const decimals = $derived(price_decimals(bars.map((b) => b.c)));
	const quote = $derived(watch.rows.find((r) => r.symbol_id === symbol?.id));

	/** @param {string} text @param {string} [kind] */
	function say(text, kind = 'info') {
		toast = { text, tone: kind };
		setTimeout(() => toast?.text === text && (toast = null), 4000);
	}

	// ---- loading ---------------------------------------------------------------------------------------------------

	let load_seq = 0;
	/** @param {string} tv_symbol @param {string} tf */
	async function load_chart(tv_symbol, tf) {
		const seq = ++load_seq;
		loading = true;
		chart_error = '';
		try {
			let r;
			try {
				r = await get_json(`/api/bars?symbol=${encodeURIComponent(tv_symbol)}&tf=${tf}`);
			} catch (/** @type {any} */ e) {
				if (e.status !== 404 || !/No symbol/.test(e.message)) throw e;
				// a symbol not here yet (typed in the search): add it, then try again
				await post_json('/api/symbols', { action: 'add', tv_symbol });
				r = await get_json(`/api/bars?symbol=${encodeURIComponent(tv_symbol)}&tf=${tf}`);
			}
			if (seq !== load_seq) return;
			symbol = r.symbol;
			bars = r.bars;
			dividends = r.dividends || [];
			drawings = r.drawings || [];
			position = r.position || null;
			more = r.more;
			stale = r.stale || '';
			updating = !!r.updating;
			// the D / E / S markers and the details come after the chart (Yahoo / Investegate may be asked)
			if (!events || events.symbol_id !== r.symbol.id) load_events(r.symbol.id);
		} catch (/** @type {any} */ e) {
			if (seq !== load_seq) return;
			chart_error = e.message;
			bars = [];
			drawings = [];
			position = null;
			const s = await post_json('/api/symbols', { action: 'get', tv_symbol }).catch(() => null);
			symbol = s?.symbol || { tv_symbol, ticker: tv_symbol.split(':')[1], exchange: tv_symbol.split(':')[0], status: 'unmatched' };
		} finally {
			if (seq === load_seq) loading = false;
		}
	}

	/** The newer bars came in after the chart was shown (bars.js: a slow source): drawn again, quietly. */
	async function reload_bars() {
		if (!symbol) return;
		const seq = load_seq;
		try {
			const r = await get_json(`/api/bars?symbol=${encodeURIComponent(symbol.tv_symbol)}&tf=${chart.tf}`);
			if (seq !== load_seq || r.symbol.id !== symbol?.id) return;
			bars = r.bars;
			more = r.more;
			stale = r.stale || '';
			updating = !!r.updating;
		} catch {
			updating = false;
		}
	}

	/** The chart symbol's events and details (again when the server says more came in). @param {number} id */
	function load_events(id) {
		get_json(`/api/events?id=${id}`)
			.then((x) => symbol?.id === id && (events = x))
			.catch(() => {});
	}

	let loading_more = false;
	async function load_more() {
		if (loading_more || !more || !bars.length || !symbol) return;
		loading_more = true;
		try {
			const r = await get_json(`/api/bars?id=${symbol.id}&tf=${chart.tf}&before=${bars[0].t}&limit=2000`);
			if (r.symbol.id !== symbol.id) return;
			bars = [...r.bars.filter((/** @type {any} */ b) => b.t < bars[0].t), ...bars];
			more = r.more;
		} catch (/** @type {any} */ e) {
			say(e.message, 'error');
		} finally {
			loading_more = false;
		}
	}

	let save_timer = /** @type {any} */ (null);
	function save_chart_setting() {
		clearTimeout(save_timer);
		save_timer = setTimeout(() => post_json('/api/settings', { key: 'chart', value: $state.snapshot(chart) }).catch((e) => say(e.message, 'error')), 400);
	}

	/** @param {string} tv */
	function open_symbol(tv) {
		if (tv === chart.tv_symbol && bars.length) return;
		chart.tv_symbol = tv;
		save_chart_setting();
		load_chart(tv, chart.tf);
	}

	/** @param {string} tf */
	function set_tf(tf) {
		tf_menu = false;
		if (tf === chart.tf) return;
		chart.tf = tf;
		save_chart_setting();
		load_chart(chart.tv_symbol, tf);
	}

	/** @param {string} t */
	function set_type(t) {
		type_menu = false;
		chart.chart_type = t;
		save_chart_setting();
	}

	async function load_watch(id = 0) {
		try {
			watch = await get_json(`/api/watchlists${id ? `?id=${id}` : ''}`);
		} catch (/** @type {any} */ e) {
			say(e.message, 'error');
		}
	}

	/** @param {any} body */
	async function watch_action(body) {
		try {
			const r = await post_json('/api/watchlists', { watchlist_id: watch.id, ...body });
			watch = { lists: r.lists, id: r.id, rows: r.rows };
			return r;
		} catch (/** @type {any} */ e) {
			say(e.message, 'error');
		}
	}

	// ---- live prices --------------------------------------------------------------------------------------------------

	/** @param {any[]} quotes */
	function on_quotes(quotes) {
		const by = new Map(quotes.map((q) => [q.symbol_id, q]));
		if (watch.rows.some((r) => by.has(r.symbol_id))) {
			watch.rows = watch.rows.map((r) => {
				const q = by.get(r.symbol_id);
				return q ? { ...r, price: q.price, change: q.change, change_pct: q.change_pct, quote_at: q.at } : r;
			});
		}
		const q = symbol && by.get(symbol.id);
		if (q && bars.length) {
			const last = bars[bars.length - 1];
			// the price belongs to the last bar if it was made in that bar's time (a daily bar is its UTC day -
			// every market the user has trades within one UTC day)
			const start = bar_start(chart.tf, q.at || Math.floor(Date.now() / 1000));
			if (start === last.t) {
				const b = { ...last, c: q.price, h: Math.max(last.h, q.price), l: Math.min(last.l, q.price) };
				bars = [...bars.slice(0, -1), b];
				view?.update_last(b);
			} else if (start > last.t && start - last.t < 7 * 86400 + step) {
				// a new bar: a new period has begun (or a day the source's bars don't have yet)
				const daily = chart.tf === '1D';
				const o = daily && q.open != null ? q.open : q.price;
				bars = [...bars, { t: start, o, h: Math.max(o, q.price, daily && q.high != null ? q.high : q.price), l: Math.min(o, q.price, daily && q.low != null ? q.low : q.price), c: q.price, v: daily && q.volume ? q.volume : 0 }];
			}
		}
	}

	onMount(() => {
		load_chart(chart.tv_symbol, chart.tf);
		load_watch();
		const stop = listen(
			(msg) => {
				if (msg.type === 'quotes') on_quotes(msg.quotes);
				else if (msg.type === 'ibkr') ibkr = msg.status;
				else if (msg.type === 'sources') paused = msg.paused || [];
				else if (msg.type === 'changed' && msg.what === 'watchlists') load_watch(watch.id);
				else if (msg.type === 'changed' && msg.what === 'events' && msg.symbol_id === symbol?.id) load_events(symbol.id);
				else if (msg.type === 'changed' && msg.what === 'bars' && msg.symbol_id === symbol?.id && updating) reload_bars();
				else if (msg.type === 'changed' && msg.what === 'news') {
					if (symbol && events?.news?.code === msg.code) load_events(symbol.id);
					if (right_panel === 'news') news_refresh++;
				}
				else if (msg.type === 'news') {
					// a holding put out an announcement (rns.js)
					if (right_panel === 'news') news_refresh++;
					else unseen_news++;
					say(`📰 ${msg.item.message}`, 'alert');
					notify({ id: msg.item.url, message: msg.item.message });
					if (symbol && events?.news?.code === msg.item.code) load_events(symbol.id);
				}
				else if (msg.type === 'alert') {
					unseen_alerts++;
					say(`🔔 ${msg.event.message}`, 'alert');
					ring();
					notify(msg.event);
				}
			},
			() => {
				load_watch(watch.id);
				get_json('/api/status')
					.then((r) => ((ibkr = r.ibkr), (paused = r.paused || [])))
					.catch(() => {});
			}
		);
		const clock = setInterval(() => (now = new Date()), 1000);
		if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
		return () => {
			stop();
			clearInterval(clock);
		};
	});

	/** a short beep (no sound file to fetch) */
	function ring() {
		try {
			const ctx = new AudioContext();
			for (const [i, f] of [880, 1320].entries()) {
				const o = ctx.createOscillator();
				const gain = ctx.createGain();
				o.frequency.value = f;
				gain.gain.setValueAtTime(0.12, ctx.currentTime + i * 0.18);
				gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.18 + 0.16);
				o.connect(gain).connect(ctx.destination);
				o.start(ctx.currentTime + i * 0.18);
				o.stop(ctx.currentTime + i * 0.18 + 0.17);
			}
		} catch {
			// no sound
		}
	}

	/** @param {any} ev */
	function notify(ev) {
		try {
			if ('Notification' in window && Notification.permission === 'granted') new Notification('TradedView alert', { body: ev.message, tag: String(ev.id) });
		} catch {
			// not allowed here
		}
	}

	// ---- drawings -------------------------------------------------------------------------------------------------------

	/** @param {any} d */
	async function save_drawing(d) {
		try {
			const r = await post_json('/api/drawings', { action: 'save', symbol_id: symbol.id, drawing: d });
			drawings = drawings.some((x) => x.id === r.drawing.id) ? drawings.map((x) => (x.id === r.drawing.id ? r.drawing : x)) : [...drawings, r.drawing];
			return r.drawing;
		} catch (/** @type {any} */ e) {
			say(e.message, 'error');
			drawings = [...drawings];
			return null;
		}
	}

	/** @param {string} id */
	async function delete_drawing(id) {
		drawings = drawings.filter((x) => x.id !== id);
		await post_json('/api/drawings', { action: 'delete', id }).catch((e) => say(e.message, 'error'));
	}

	async function delete_all_drawings() {
		if (!drawings.length) return;
		if (!confirm(`Delete all ${drawings.length} drawings on ${symbol?.tv_symbol}? (Alerts on them go too.)`)) return;
		for (const d of drawings) await post_json('/api/drawings', { action: 'delete', id: d.id }).catch(() => {});
		drawings = [];
	}

	// ---- indicators -------------------------------------------------------------------------------------------------------

	/** @param {string} type */
	function add_indicator(type) {
		const def = INDICATORS[type];
		if (!def.many && chart.indicators.some((i) => i.type === type)) {
			say(`${def.name} is already on the chart`);
			return;
		}
		const id = `${type}_${Date.now().toString(36)}`;
		/** @type {any} */
		const inputs = default_inputs(type);
		// another SMA gets another length and colour, as TradingView's 9 / 20 / 50 / 200 set
		if (type === 'sma') {
			const used = chart.indicators.filter((i) => i.type === 'sma').length;
			inputs.length = [9, 20, 50, 200, 100][used % 5];
			inputs.color = ['#2962FF', '#FF9800', '#089981', '#F23645', '#9C27B0'][used % 5];
		}
		chart.indicators = [...chart.indicators, { id, type, inputs, visible: true }];
		save_chart_setting();
		indicators_open = false;
	}

	/** @param {string} id */
	const toggle_indicator = (id) => {
		chart.indicators = chart.indicators.map((i) => (i.id === id ? { ...i, visible: !i.visible } : i));
		save_chart_setting();
	};
	/** @param {string} id */
	const remove_indicator = (id) => {
		chart.indicators = chart.indicators.filter((i) => i.id !== id);
		save_chart_setting();
	};
	/** @param {string} id @param {any} inputs */
	const set_inputs = (id, inputs) => {
		chart.indicators = chart.indicators.map((i) => (i.id === id ? { ...i, inputs } : i));
		save_chart_setting();
	};

	// ---- search picks ---------------------------------------------------------------------------------------------------------

	/** @param {any} r */
	async function picked(r) {
		const mode = search.mode;
		search.open = false;
		if (!r.known) {
			try {
				const added = await post_json('/api/symbols', { action: 'add', tv_symbol: r.tv_symbol, yahoo_symbol: r.yahoo_symbol });
				if (added.symbol.status !== 'ok') say(`${r.tv_symbol}: ${added.symbol.status_note || 'no price source found'}`, 'error');
			} catch (/** @type {any} */ e) {
				say(e.message, 'error');
				return;
			}
		}
		if (mode === 'add') {
			const res = await watch_action({ action: 'add', tv_symbol: r.tv_symbol });
			if (res && res.added === false) say(`${r.tv_symbol} is already in the list`);
		} else open_symbol(r.tv_symbol);
	}

	// ---- keys ------------------------------------------------------------------------------------------------------------------

	/** @param {KeyboardEvent} e */
	function on_key(e) {
		const t = /** @type {HTMLElement} */ (e.target);
		if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
		if (search.open || indicators_open || ind_settings || drawing_settings || alert_dialog) return;
		if (e.altKey && !e.ctrlKey && !e.metaKey) {
			const k = e.key.toLowerCase();
			if (k === 'h') tool = 'horizontal_line';
			else if (k === 't') tool = 'trend_line';
			else if (k === 'v') tool = 'vertical_line';
			else if (k === 'a') open_alert();
			else if (k === 'r') view?.reset_view();
			else return;
			e.preventDefault();
			return;
		}
		if (e.ctrlKey || e.metaKey) return;
		if (e.key === 'Escape') {
			tool = 'cursor';
			drawing_menu = null;
			return;
		}
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			watch_panel?.step(e.key === 'ArrowDown' ? 1 : -1);
			e.preventDefault();
			return;
		}
		// Shift+W: the watchlists (to open one, or star it)
		if (e.shiftKey && e.key.toUpperCase() === 'W') {
			e.preventDefault();
			if (right_panel !== 'watchlist') set_panel('watchlist');
			setTimeout(() => watch_panel?.open_lists(), 0);
			return;
		}
		// a letter or digit: the symbol search, starting with it (TradingView's)
		if (/^[a-z0-9]$/i.test(e.key)) {
			search = { open: true, start: e.key.toUpperCase(), mode: 'chart' };
			e.preventDefault();
		}
	}

	/** @param {any} [drawing] */
	function open_alert(drawing) {
		if (!symbol || symbol.status !== 'ok') {
			say('This symbol has no prices to alert on', 'error');
			return;
		}
		const price = quote?.price ?? bars[bars.length - 1]?.c ?? 0;
		alert_dialog = { symbol, price, decimals, drawing: drawing || null };
	}

	/** @param {string} panel */
	function set_panel(panel) {
		right_panel = right_panel === panel ? '' : panel;
		if (right_panel === 'alerts') unseen_alerts = 0;
		if (right_panel === 'news') unseen_news = 0;
		post_json('/api/settings', { key: 'right_panel', value: right_panel }).catch(() => {});
	}

	const TYPES = [
		{ t: 'candles', name: 'Candles', icon: 'candles' },
		{ t: 'hollow', name: 'Hollow candles', icon: 'hollow' },
		{ t: 'bars', name: 'Bars', icon: 'bars' },
		{ t: 'line', name: 'Line', icon: 'line' },
		{ t: 'area', name: 'Area', icon: 'area' }
	];
	const RANGES = ['1D', '5D', '1M', '3M', '6M', 'YTD', '1Y', '5Y', 'All'];
	const TOOLS = [
		{ tool: 'cursor', icon: 'cursor', name: 'Cross' },
		{ tool: 'trend_line', icon: 'trend_line', name: 'Trend line (Alt+T)' },
		{ tool: 'horizontal_line', icon: 'horizontal_line', name: 'Horizontal line (Alt+H)' },
		{ tool: 'vertical_line', icon: 'vertical_line', name: 'Vertical line (Alt+V)' }
	];
	const type_icon = $derived(TYPES.find((x) => x.t === chart.chart_type)?.icon || 'candles');
	const ind_for_settings = $derived(chart.indicators.find((i) => i.id === ind_settings));
</script>

<svelte:head>
	<title>{symbol ? `${symbol.ticker} ${quote?.price != null ? fmt_last(quote.price) : ''} ${quote?.change_pct != null ? fmt_pct(quote.change_pct) : ''} - TradedView` : 'TradedView'}</title>
</svelte:head>

<svelte:window onkeydown={on_key} onclick={() => ((tf_menu = false), (type_menu = false), (drawing_menu = null))} />

<div class="grid h-full grid-cols-[52px_minmax(0,1fr)_auto_46px] grid-rows-[38px_minmax(0,1fr)_34px] bg-tv-bg">
	<!-- ===== top bar ===== -->
	<header class="col-span-4 flex items-center gap-0.5 border-b-4 border-tv-line px-1.5">
		<div class="flex h-[38px] w-[44px] shrink-0 items-center justify-center">
			<svg viewBox="0 0 28 28" class="h-7 w-7" aria-label="TradedView"><rect x="2" y="2" width="24" height="24" rx="6" fill="#2962ff" /><path d="M7 18l4.5-5 3.5 3 6-7" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" /></svg>
		</div>
		<button class="flex h-[30px] items-center gap-1.5 rounded-full bg-tv-hover px-3 text-[14px] font-semibold text-tv-white hover:bg-tv-hover-strong" onclick={() => (search = { open: true, start: '', mode: 'chart' })}>
			<Icon name="search" size={20} />
			{symbol?.ticker || chart.tv_symbol.split(':')[1]}
		</button>
		<button class="rounded p-1 text-tv-text hover:bg-tv-hover-strong hover:text-tv-white" title="Add to the open watchlist" onclick={() => symbol && watch_action({ action: 'add', tv_symbol: symbol.tv_symbol })}>
			<Icon name="plus_circle" size={26} />
		</button>
		<span class="mx-1 h-5 w-px bg-tv-line-strong"></span>
		{#each FAVOURITES as f (f)}
			{@const def = TIMEFRAMES.find((x) => x.tf === f)}
			<button class="h-[30px] min-w-[30px] rounded px-1.5 text-[14px] {chart.tf === f ? 'text-tv-blue' : 'text-tv-text hover:bg-tv-hover-strong hover:text-tv-white'}" title={def?.name} onclick={() => set_tf(f)}>
				{def?.label}
			</button>
		{/each}
		<div class="relative">
			<button
				class="flex h-[30px] items-center rounded px-0.5 text-tv-text hover:bg-tv-hover-strong hover:text-tv-white {FAVOURITES.includes(chart.tf) ? '' : 'text-tv-blue'}"
				title="More timeframes"
				onclick={(e) => (e.stopPropagation(), (tf_menu = !tf_menu), (type_menu = false))}
			>
				{#if !FAVOURITES.includes(chart.tf)}<span class="px-1 text-[14px]">{TIMEFRAMES.find((x) => x.tf === chart.tf)?.label}</span>{/if}
				<Icon name="chevron_down" size={18} />
			</button>
			{#if tf_menu}
				<div class="absolute top-full left-0 z-40 mt-1 w-44 rounded-md border border-tv-line-strong bg-tv-popup py-1 shadow-2xl">
					{#each TIMEFRAMES as t (t.tf)}
						<button class="flex w-full justify-between px-3 py-1.5 text-left text-sm hover:bg-tv-hover-strong {chart.tf === t.tf ? 'text-tv-blue' : ''}" onclick={() => set_tf(t.tf)}>
							{t.name}<span class="text-tv-muted">{t.label}</span>
						</button>
					{/each}
				</div>
			{/if}
		</div>
		<span class="mx-1 h-5 w-px bg-tv-line-strong"></span>
		<div class="relative">
			<button class="rounded p-0.5 text-tv-text hover:bg-tv-hover-strong hover:text-tv-white" title="Chart type" onclick={(e) => (e.stopPropagation(), (type_menu = !type_menu), (tf_menu = false))}>
				<Icon name={type_icon} size={28} />
			</button>
			{#if type_menu}
				<div class="absolute top-full left-0 z-40 mt-1 w-48 rounded-md border border-tv-line-strong bg-tv-popup py-1 shadow-2xl">
					{#each TYPES as x (x.t)}
						<button class="flex w-full items-center gap-2 px-2 py-1 text-left text-sm hover:bg-tv-hover-strong {chart.chart_type === x.t ? 'text-tv-blue' : ''}" onclick={() => set_type(x.t)}>
							<Icon name={x.icon} size={26} />{x.name}
						</button>
					{/each}
				</div>
			{/if}
		</div>
		<span class="mx-1 h-5 w-px bg-tv-line-strong"></span>
		<button class="flex h-[30px] items-center gap-1 rounded px-1.5 text-[14px] text-tv-text hover:bg-tv-hover-strong hover:text-tv-white" onclick={() => (indicators_open = true)}>
			<Icon name="fx" size={26} />Indicators
		</button>
		<span class="mx-1 h-5 w-px bg-tv-line-strong"></span>
		<button class="flex h-[30px] items-center gap-1 rounded px-1.5 text-[14px] text-tv-text hover:bg-tv-hover-strong hover:text-tv-white" title="Create alert (Alt+A)" onclick={() => open_alert()}>
			<Icon name="alert_add" size={26} />Alert
		</button>
		<div class="flex-1"></div>
		{#each paused.filter((p) => p.until > now.getTime()) as p (p.site)}
			{@const name = p.site === 'yahoo.com' ? 'Yahoo' : p.site}
			<span class="mr-3 flex items-center gap-1.5 text-xs" title="{name} said too many requests: the app leaves it alone until then, and shows the prices it has">
				<span class="h-2 w-2 rounded-full bg-tv-orange"></span>
				<span class="text-tv-orange">{name} paused until {new Date(p.until).toLocaleTimeString('en-AU', { timeZone: data.time_zone, hour: '2-digit', minute: '2-digit' })}</span>
			</span>
		{/each}
		<span class="mr-2 flex items-center gap-1.5 text-xs" title={ibkr.error || ''}>
			<span class="h-2 w-2 rounded-full {ibkr.state === 'connected' ? 'bg-tv-up' : ibkr.state === 'connecting' ? 'bg-tv-orange' : 'bg-tv-faint'}"></span>
			<span class="text-tv-muted">IBKR {ibkr.state === 'connected' ? 'live' : ibkr.state === 'off' ? 'off' : ibkr.state}</span>
		</span>
		<a href="/symbols" class="rounded p-1 text-tv-text hover:bg-tv-hover-strong hover:text-tv-white" title="Fix symbols"><Icon name="symbols" size={24} /></a>
		<a href="/settings" class="rounded p-1 text-tv-text hover:bg-tv-hover-strong hover:text-tv-white" title="Settings"><Icon name="gear" size={24} /></a>
		<form method="POST" action="/login?/logout">
			<button class="rounded p-1 text-tv-text hover:bg-tv-hover-strong hover:text-tv-white" title="Sign out"><Icon name="logout" size={24} /></button>
		</form>
	</header>

	<!-- ===== drawing tools ===== -->
	<nav class="flex flex-col items-center gap-0.5 border-r-4 border-tv-line py-1.5">
		{#each TOOLS as t (t.tool)}
			<button class="flex h-[38px] w-[38px] items-center justify-center rounded {tool === t.tool ? 'bg-tv-hover-strong text-tv-blue' : 'text-tv-text hover:bg-tv-hover-strong hover:text-tv-white'}" title={t.name} onclick={() => (tool = t.tool)}>
				<Icon name={t.icon} />
			</button>
		{/each}
		<span class="my-1 h-px w-7 bg-tv-line-strong"></span>
		<button class="flex h-[38px] w-[38px] items-center justify-center rounded {magnet ? 'text-tv-blue' : 'text-tv-text'} hover:bg-tv-hover-strong" title="Magnet: snap to open / high / low / close" onclick={() => (magnet = !magnet)}><Icon name="magnet" /></button>
		<button class="flex h-[38px] w-[38px] items-center justify-center rounded {drawings_locked ? 'text-tv-blue' : 'text-tv-text'} hover:bg-tv-hover-strong" title={drawings_locked ? 'Unlock drawings' : 'Lock drawings'} onclick={() => (drawings_locked = !drawings_locked)}>
			<Icon name={drawings_locked ? 'lock' : 'unlock'} />
		</button>
		<button class="flex h-[38px] w-[38px] items-center justify-center rounded {drawings_hidden ? 'text-tv-blue' : 'text-tv-text'} hover:bg-tv-hover-strong" title={drawings_hidden ? 'Show drawings' : 'Hide drawings'} onclick={() => (drawings_hidden = !drawings_hidden)}>
			<Icon name={drawings_hidden ? 'eye_off' : 'hide'} />
		</button>
		<span class="my-1 h-px w-7 bg-tv-line-strong"></span>
		<button class="flex h-[38px] w-[38px] items-center justify-center rounded text-tv-text hover:bg-tv-hover-strong hover:text-tv-white" title="Delete all drawings on this chart" onclick={delete_all_drawings}><Icon name="trash" /></button>
	</nav>

	<!-- ===== the chart ===== -->
	<main class="relative min-h-0 min-w-0">
		{#if symbol}
			<ChartView
				bind:this={view}
				{symbol}
				tf={chart.tf}
				{step}
				chart_type={chart.chart_type}
				{bars}
				{dividends}
				indicators={chart.indicators}
				{drawings}
				tz={data.time_zone}
				{events}
				{tool}
				{magnet}
				{drawings_hidden}
				{drawings_locked}
				{more}
				{stale}
				{updating}
				{loading}
				on_save_drawing={save_drawing}
				on_delete_drawing={delete_drawing}
				on_drawing_menu={(d, at) => (drawing_menu = { drawing: d, ...at })}
				on_drawing_settings={(d) => (drawing_settings = d)}
				on_need_more={load_more}
				on_indicator_settings={(id) => (ind_settings = id)}
				on_indicator_toggle={toggle_indicator}
				on_indicator_remove={remove_indicator}
				on_symbol_click={() => (search = { open: true, start: '', mode: 'chart' })}
				on_tool_used={() => (tool = 'cursor')}
			/>
		{/if}
		{#if chart_error}
			<div class="absolute inset-x-0 top-1/3 z-20 mx-auto w-fit max-w-md rounded-md border border-tv-line-strong bg-tv-popup px-4 py-3 text-center text-sm">
				<p class="text-tv-white">{chart.tv_symbol}: no chart</p>
				<p class="mt-1 text-tv-muted">{chart_error}</p>
				<a href="/symbols" class="mt-2 inline-block text-tv-blue hover:underline">Fix symbols…</a>
			</div>
		{/if}
	</main>

	<!-- ===== the right panel ===== -->
	{#if right_panel}
		<aside bind:this={aside_el} class="flex min-h-0 w-[360px] flex-col border-l-4 border-tv-line">
			{#if right_panel === 'watchlist'}
				<div class={symbol ? 'min-h-0 shrink-0' : 'min-h-0 flex-1'} style:height={symbol ? `${watch_split * 100}%` : null}>
					<WatchlistPanel
						bind:this={watch_panel}
						lists={watch.lists}
						id={watch.id}
						rows={watch.rows}
						current={chart.tv_symbol}
						on_open_list={(id) => watch_action({ action: 'open', watchlist_id: id })}
						on_pick={open_symbol}
						on_add={() => (search = { open: true, start: '', mode: 'add' })}
						on_action={watch_action}
						on_new_list={() => {
							const n = prompt('Name of the new list');
							if (n) watch_action({ action: 'create', name: n });
						}}
						on_rename_list={() => {
							const n = prompt('New name', watch.lists.find((l) => l.id === watch.id)?.name);
							if (n) watch_action({ action: 'rename', name: n });
						}}
						on_delete_list={() => confirm('Delete this watchlist? (The symbols stay in the others.)') && watch_action({ action: 'delete' })}
					/>
				</div>
				<!-- details of the chart's symbol, below a line that is dragged up and down -->
				{#if symbol}
					<!-- a focusable separator is WAI-ARIA's "window splitter" (interactive); Svelte's check doesn't know it -->
					<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
					<div
						class="h-1 shrink-0 cursor-row-resize bg-tv-line transition-colors hover:bg-tv-blue focus-visible:bg-tv-blue focus-visible:outline-none"
						role="separator"
						aria-orientation="horizontal"
						aria-label="Drag to share the panel between the watchlist and the symbol's details"
						aria-valuemin={20}
						aria-valuemax={80}
						aria-valuenow={Math.round(watch_split * 100)}
						tabindex="0"
						onpointerdown={split_down}
						onpointermove={split_move}
						onpointerup={split_up}
						onpointercancel={split_up}
						onkeydown={split_key}
					></div>
					<div class="min-h-0 flex-1 overflow-y-auto px-4 py-3">
						<SymbolDetails {symbol} {quote} last_close={bars.length ? bars[bars.length - 1].c : null} {decimals} {position} info={events} time_zone={data.time_zone} />
					</div>
				{/if}
			{:else if right_panel === 'news'}
				<NewsPanel on_open={open_symbol} refresh={news_refresh} />
			{:else if right_panel === 'alerts'}
				<AlertsPanel on_open={open_symbol} on_edit={(a) => (alert_dialog = { edit: a, decimals })} />
			{/if}
		</aside>
	{:else}
		<div></div>
	{/if}

	<!-- ===== the icon strip ===== -->
	<nav class="row-span-2 flex flex-col items-center gap-1 border-l-4 border-tv-line py-1.5">
		<button class="flex h-[38px] w-[38px] items-center justify-center rounded {right_panel === 'watchlist' ? 'bg-tv-hover-strong text-tv-blue' : 'text-tv-text hover:bg-tv-hover-strong hover:text-tv-white'}" title="Watchlist and details" onclick={() => set_panel('watchlist')}>
			<Icon name="watchlist" size={40} />
		</button>
		<button class="relative flex h-[38px] w-[38px] items-center justify-center rounded {right_panel === 'alerts' ? 'bg-tv-hover-strong text-tv-blue' : 'text-tv-text hover:bg-tv-hover-strong hover:text-tv-white'}" title="Alerts" onclick={() => set_panel('alerts')}>
			<Icon name="alerts_panel" size={40} />
			{#if unseen_alerts}<span class="absolute top-1 right-1 h-2 w-2 rounded-full bg-tv-down"></span>{/if}
		</button>
		<button class="relative flex h-[38px] w-[38px] items-center justify-center rounded {right_panel === 'news' ? 'bg-tv-hover-strong text-tv-blue' : 'text-tv-text hover:bg-tv-hover-strong hover:text-tv-white'}" title="News (what Claude rated important)" onclick={() => set_panel('news')}>
			<Icon name="news_panel" size={40} />
			{#if unseen_news}<span class="absolute top-1 right-1 h-2 w-2 rounded-full bg-tv-down"></span>{/if}
		</button>
	</nav>

	<!-- ===== bottom bar ===== -->
	<footer class="col-span-3 flex items-center gap-0.5 border-t-4 border-tv-line px-2 text-[13px]">
		{#each RANGES as r (r)}
			<button class="rounded px-2 py-1 text-tv-text hover:bg-tv-hover-strong hover:text-tv-white" onclick={() => view?.show_range(r)}>{r}</button>
		{/each}
		<span class="mx-1 h-4 w-px bg-tv-line-strong"></span>
		<button class="flex items-center rounded p-0.5 text-tv-text hover:bg-tv-hover-strong hover:text-tv-white" title="Reset chart view (Alt+R): the newest bars, the price in the middle" aria-label="Reset chart view" onclick={() => view?.reset_view()}><Icon name="reset" size={24} /></button>
		<div class="flex-1"></div>
		{#if symbol?.currency}<span class="mr-3 text-tv-muted">{symbol.currency}</span>{/if}
		<span class="tabular text-tv-text">{fmt_clock(now, data.time_zone)}</span>
	</footer>
</div>

<!-- ===== dialogs ===== -->
<SymbolSearch open={search.open} start={search.start} title={search.mode === 'add' ? 'Add symbol to the list' : 'Symbol search'} on_pick={picked} on_close={() => (search.open = false)} />

{#if indicators_open}
	<Dialog title="Indicators" width="520px" on_close={() => (indicators_open = false)}>
		<div class="-mx-5 -my-4">
			{#each Object.values(INDICATORS) as def (def.type)}
				<button class="flex w-full items-center justify-between px-5 py-2.5 text-left text-sm hover:bg-tv-hover-strong" onclick={() => add_indicator(def.type)}>
					<span class="text-tv-white">{def.name}</span>
					<span class="text-xs text-tv-muted">{def.type === 'dividend_yield' ? 'your script' : def.many ? 'add as many as you like' : ''}</span>
				</button>
			{/each}
		</div>
	</Dialog>
{/if}

{#if ind_for_settings}
	<IndicatorSettings indicator={ind_for_settings} on_save={(inputs) => set_inputs(ind_for_settings.id, inputs)} on_close={() => (ind_settings = null)} />
{/if}

{#if drawing_settings}
	<DrawingSettings
		drawing={drawing_settings}
		{decimals}
		on_save={save_drawing}
		on_delete={() => delete_drawing(drawing_settings.id)}
		on_close={() => (drawing_settings = null)}
	/>
{/if}

{#if drawing_menu}
	{@const m = drawing_menu}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="fixed z-50 w-48 rounded-md border border-tv-line-strong bg-tv-popup py-1 text-sm shadow-2xl" style:left="{Math.min(m.x, innerWidth - 200)}px" style:top="{Math.min(m.y, innerHeight - 140)}px" onclick={(e) => e.stopPropagation()}>
		<button class="w-full px-3 py-1.5 text-left hover:bg-tv-hover-strong" onclick={() => ((drawing_settings = m.drawing), (drawing_menu = null))}>Settings…</button>
		{#if m.drawing.kind !== 'vertical_line'}
			<button class="w-full px-3 py-1.5 text-left hover:bg-tv-hover-strong" onclick={() => (open_alert(m.drawing), (drawing_menu = null))}>Add alert on this line…</button>
		{/if}
		<button class="w-full px-3 py-1.5 text-left text-tv-down hover:bg-tv-hover-strong" onclick={() => (delete_drawing(m.drawing.id), (drawing_menu = null))}>Delete</button>
	</div>
{/if}

{#if alert_dialog}
	<AlertDialog
		start={alert_dialog}
		on_close={() => (alert_dialog = null)}
		on_saved={(a) => say(`Alert ${a.active ? 'on' : 'saved'}: ${a.message}`)}
	/>
{/if}

{#if toast}
	<div class="fixed bottom-12 left-1/2 z-[60] -translate-x-1/2 rounded-md px-4 py-2 text-sm shadow-2xl {toast.tone === 'error' ? 'bg-[#4d191d] text-white' : toast.tone === 'alert' ? 'bg-tv-blue text-white' : 'bg-tv-popup text-tv-white'}">
		{toast.text}
	</div>
{/if}
