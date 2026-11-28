<script>
	/**
	 * The chart symbol's details, under the watchlist (TradingView's): its price, what the IBKR account holds of
	 * it, Key stats, EPS, Dividends (when it pays them) and the Income statement (the user, 24 Nov 2026: "the
	 * symbol should have the key stats section, dividends section if applicable and the income staement
	 * graph"), and News (London announcements, from Investegate) and the user's Notes ("trading view has news
	 * listed on the symbol. then my notes should I make any"). `info` is /api/events' answer.
	 */
	import { tick, untrack } from 'svelte';
	import { fmt_last, fmt_change, fmt_pct, fmt_money, fmt_day, fmt_big, tone } from '$lib/chart/format.js';
	import { post_json } from '$lib/client/api.js';
	import RnsItem from './rns_item.svelte';

	/** @type {{ symbol: any, quote: any, last_close: number | null, decimals: number, position: any, info: any, time_zone: string }} */
	let { symbol, quote, last_close, decimals, position, info, time_zone } = $props();

	const price = $derived(quote?.price ?? last_close ?? null);
	const mine = $derived(info?.symbol_id === symbol?.id ? info : null);
	const f = $derived(mine?.fundamentals || null);
	const ds = $derived(mine?.dividend_stats || null);
	const now_s = Math.floor(Date.now() / 1000);
	const next_earnings = $derived((mine?.earnings || []).find((/** @type {any} */ e) => e.time > now_s) || null);
	const days_to = (/** @type {number} */ t) => Math.max(0, Math.ceil((t - now_s) / 86400));

	// ---- News (London announcements) ----
	let news_open = $state(false);
	const news = $derived(mine?.news?.items || []);
	const claude_on = $derived(!!mine?.news?.claude);
	// what Claude made of each (read here since the page loaded, by id), the one being read, the one opened
	/** @type {Record<string, any>} */
	let new_reads = $state({});
	let reading = $state('');
	/** @param {any} a */
	const read_of = (a) => new_reads[a.id] || a.read;
	// the tick box: Claude reads this ticker's announcements by itself (holdings: on unless unticked)
	/** @type {{ on: boolean, held: boolean } | null} */
	let watch_set = $state(null);
	let watch_code = $state('');
	const watch = $derived(watch_set && mine?.news?.code === watch_code ? watch_set : mine?.news?.watch || { on: false, held: false });
	/** @param {boolean} on */
	async function set_watch(on) {
		const code = mine.news.code;
		const r = await post_json('/api/rns', { action: 'watch', code, on }).catch(() => null);
		if (r) {
			watch_code = code;
			watch_set = r.watch;
		}
	}
	/** @param {any} a */
	async function read_now(a) {
		reading = a.id;
		try {
			const r = await post_json('/api/rns', { code: mine.news.code, id: a.id });
			new_reads = { ...new_reads, [a.id]: r.read };
		} catch (/** @type {any} */ e) {
			new_reads = { ...new_reads, [a.id]: { status: 'error', error: e?.message || 'Claude could not read it' } };
		} finally {
			reading = '';
		}
	}
	const short_day = (/** @type {number} */ t) => new Date(t * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: new Date(t * 1000).getFullYear() === new Date().getFullYear() ? undefined : '2-digit', timeZone: 'Europe/London' });

	// ---- Notes (the user's own, a symbol each) ----
	/** @type {string | null} */
	let note = $state(null);
	let note_text = $state('');
	let editing = $state(false);
	/** @type {HTMLTextAreaElement | undefined} */
	let note_box = $state();
	$effect(() => {
		// a new symbol (or its events arriving): its note, unless one is being written
		const n = mine?.note?.text ?? null;
		symbol?.id;
		untrack(() => {
			if (!editing) note = n;
		});
	});
	async function edit_note() {
		note_text = note || '';
		editing = true;
		await tick();
		note_box?.focus();
	}
	async function save_note() {
		if (!editing) return;
		editing = false;
		if ((note_text || '') === (note || '')) return;
		const id = symbol.id;
		const r = await post_json('/api/notes', { symbol_id: id, text: note_text }).catch(() => null);
		if (r && symbol?.id === id) note = r.note?.text ?? null;
	}
	/** a yield in % of the price @param {number | null | undefined} amount */
	const yield_of = (amount) => (amount != null && price ? (amount / price) * 100 : null);
	const date_long = (/** @type {number} */ t) => new Date(t * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
	const num = (/** @type {number | null | undefined} */ x, d = 2) => (x == null || !Number.isFinite(x) ? '—' : x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));

	// ---- EPS: actual (green beat / red missed) against the estimate (a ring), by quarter ----
	const EW = 320;
	const EH = 140;
	const eps_points = $derived([...(f?.eps || []), ...(f?.eps_next ? [{ period: f.eps_next.period, actual: null, estimate: f.eps_next.estimate }] : [])].slice(-5));
	const eps_scale = $derived.by(() => {
		const vals = eps_points.flatMap((/** @type {any} */ p) => [p.actual, p.estimate]).filter((/** @type {any} */ v) => v != null);
		if (!vals.length) return null;
		let lo = Math.min(...vals);
		let hi = Math.max(...vals);
		const pad = (hi - lo || Math.abs(hi) || 1) * 0.2;
		lo -= pad;
		hi += pad;
		return { lo, hi, y: (/** @type {number} */ v) => 12 + ((hi - v) / (hi - lo)) * (EH - 40) };
	});
	/** "1Q2026" -> "Q1 '26" @param {string} p */
	const quarter = (p) => {
		const m = /^(\d)Q(\d{4})$/.exec(p);
		return m ? `Q${m[1]} '${m[2].slice(2)}` : p;
	};

	// ---- the income statement: revenue and net income (bars, right axis), net margin (line, left axis) ----
	let period = $state(/** @type {'annual' | 'quarterly'} */ ('annual'));
	/** @type {('annual' | 'quarterly')[]} */
	const PERIODS = ['annual', 'quarterly'];
	const IW = 320;
	const IH = 170;
	/** the chosen one, else the other when this symbol has no figures for it (SEIT: no quarters) */
	const shown = $derived(f?.income?.[period]?.length ? period : period === 'annual' ? 'quarterly' : 'annual');
	const rows = $derived((f?.income?.[shown] || []).slice(-5));
	const inc = $derived.by(() => {
		if (!rows.length) return null;
		const money = rows.flatMap((/** @type {any} */ r) => [r.revenue, r.net_income]).filter((/** @type {any} */ v) => v != null);
		const lo = Math.min(0, ...money);
		const hi = Math.max(0, ...money) || 1;
		const margins = rows.map((/** @type {any} */ r) => (r.revenue > 0 && r.net_income != null ? Math.max(-300, Math.min(300, (r.net_income / r.revenue) * 100)) : null));
		const mv = /** @type {number[]} */ (margins.filter((/** @type {number | null} */ m) => m != null));
		const m_lo = Math.min(0, ...mv);
		const m_hi = Math.max(0, ...mv) || 1;
		const top = 10;
		const bottom = IH - 34;
		const y = (/** @type {number} */ v) => top + ((hi - v) / (hi - lo)) * (bottom - top);
		const my = (/** @type {number} */ v) => top + ((m_hi - v) / (m_hi - m_lo)) * (bottom - top);
		const left = 40;
		const right = IW - 46;
		const step = (right - left) / rows.length;
		const x = (/** @type {number} */ i) => left + step * (i + 0.5);
		const ticks = [0, 1, 2, 3].map((k) => lo + ((hi - lo) * k) / 3);
		const m_ticks = [0, 1, 2, 3].map((k) => m_lo + ((m_hi - m_lo) * k) / 3);
		return { y, my, x, step, margins, ticks, m_ticks, left, right, bottom };
	});
	/** "2025-12-31" -> "'25" (annual) or "Q4 '25" @param {string} d */
	const period_label = (d) => {
		const [y, m] = d.split('-');
		return shown === 'annual' ? `'${y.slice(2)}` : `Q${Math.ceil(Number(m) / 3)} '${y.slice(2)}`;
	};
</script>

<div class="flex items-center gap-2">
	<span class="flex h-6 w-6 items-center justify-center rounded-full bg-tv-line-strong text-xs font-semibold text-tv-white">{(symbol.ticker || '?').slice(0, 1)}</span>
	<span class="text-[15px] font-semibold text-tv-white">{symbol.ticker}</span>
</div>
<div class="mt-1 text-[13px] text-tv-text">{symbol.name || ''} <span class="text-tv-muted">· {symbol.exchange}</span></div>
{#if quote?.price != null}
	<div class="mt-2 flex items-baseline gap-2">
		<span class="tabular text-[26px] font-semibold text-tv-white">{fmt_last(quote.price)}</span>
		<span class="text-xs text-tv-muted">{symbol.currency}</span>
		<span class="tabular text-[15px] {tone(quote.change)}">{fmt_change(quote.change)} {fmt_pct(quote.change_pct)}</span>
	</div>
	{#if quote.quote_at}<div class="text-xs text-tv-muted">Last update {new Date(quote.quote_at * 1000).toLocaleTimeString('en-AU', { timeZone: time_zone, hour: '2-digit', minute: '2-digit' })}</div>{/if}
{:else if last_close != null}
	<div class="mt-2 tabular text-[26px] font-semibold text-tv-white">{last_close.toFixed(decimals)} <span class="text-xs font-normal text-tv-muted">{symbol.currency}</span></div>
{/if}

<!-- what the IBKR account holds of it (the user, 24 Nov 2026: "on the side panel show our fills etc too") -->
{#if position}
	{@const per = symbol.sec_type === 'bond' ? 10 : 1}
	{@const cost = position.avg_cost != null ? position.avg_cost * position.position * per : null}
	{@const value = price != null ? price * position.position * per : null}
	{@const pl = value != null && cost != null ? value - cost : null}
	{@const fill_days = new Set(position.fills.map((/** @type {any} */ x) => x.time))}
	{@const hands = position.buys.filter((/** @type {any} */ b) => !fill_days.has(b.day))}
	<section class="mt-3 border-t border-tv-line pt-2 text-[13px]">
		<h3 class="mb-1 text-xs text-tv-muted">Position · IBKR</h3>
		{#if position.position}
			<div class="tabular grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5">
				<span class="text-tv-muted">{symbol.sec_type === 'bond' ? 'Bonds' : 'Shares'}</span><span class="text-right text-tv-white">{position.position.toLocaleString('en-US')}</span>
				<span class="text-tv-muted">Average cost</span><span class="text-right text-tv-white">{position.avg_cost?.toLocaleString('en-US', { maximumFractionDigits: position.avg_cost >= 1 ? 4 : 6 })}</span>
				<span class="text-tv-muted">Cost</span><span class="text-right text-tv-text">{fmt_money(cost)}</span>
				<span class="text-tv-muted">Value</span><span class="text-right text-tv-white">{fmt_money(value)}</span>
				<span class="text-tv-muted">Profit / loss</span><span class="text-right {tone(pl)}">{fmt_money(pl)} <span class="text-xs">{cost ? fmt_pct(((pl ?? 0) / Math.abs(cost)) * 100) : ''}</span></span>
			</div>
		{:else}
			<div class="text-tv-muted">None held now</div>
		{/if}
		{#if position.fills.length || hands.length}
			<div class="mt-2 mb-0.5 text-xs text-tv-muted">Fills</div>
			<div class="tabular">
				{#each position.fills as x, k (k)}
					<div class="flex justify-between gap-3"><span class="text-tv-muted">{fmt_day(x.time)}</span><span class={x.side === 'BOT' ? 'text-tv-up' : 'text-tv-down'}>{x.side === 'BOT' ? 'Bought' : 'Sold'} {x.shares.toLocaleString('en-US')} @ {fmt_last(x.price)}</span></div>
				{/each}
				{#each hands as b (b.day)}
					<div class="flex justify-between gap-3"><span class="text-tv-muted">{fmt_day(b.day)}</span><span class="text-tv-up">Bought 👆 <span class="text-xs text-tv-muted">{b.source === 'tradingview' ? 'your TradingView hand' : 'IBKR'}</span></span></div>
				{/each}
			</div>
		{/if}
	</section>
{/if}


{#if news.length}
	{@const top = news[0]}
	<!-- News: the company's announcements (RNS etc., from Investegate) - TradingView's News card; Claude's rating and summary -->
	<section class="mt-4 rounded-md bg-[#1b1726] px-3 py-2.5 text-[13px]">
		<div class="mb-1 flex items-center justify-between gap-2 text-xs">
			<span><span class="font-semibold text-[#B39DDB]">News</span> <span class="text-tv-muted">· {short_day(top.time)}</span></span>
			{#if claude_on}
				<label class="flex items-center gap-1 text-tv-muted" title="Claude reads this company's announcements by itself and tells you about the important ones{watch.held ? ' (on for a holding unless you untick it)' : ''}">
					<input type="checkbox" class="h-3 w-3 accent-[#B39DDB]" checked={watch.on} onchange={(e) => set_watch(/** @type {HTMLInputElement} */ (e.currentTarget).checked)} /> Claude reads these
				</label>
			{/if}
		</div>
		<RnsItem a={top} read={read_of(top)} top claude_on={claude_on} reading={reading === top.id} on_read={read_now} />
		{#if news.length > 1}
			<button class="mt-1.5 text-xs text-tv-muted hover:text-tv-white" onclick={() => (news_open = !news_open)}>{news_open ? 'Fewer events' : 'More events'} ›</button>
		{/if}
		{#if news_open}
			<div class="mt-1.5 space-y-1.5 border-t border-tv-line pt-1.5">
				{#each news.slice(1) as a (a.id)}
					<RnsItem {a} read={read_of(a)} claude_on={claude_on} reading={reading === a.id} on_read={read_now} />
				{/each}
			</div>
		{/if}
	</section>
{/if}

<!-- Notes: the user's own (TradingView's Notes) -->
<section class="mt-3 rounded-md bg-tv-hover px-3 py-2.5 text-[13px]">
	<div class="flex items-center justify-between">
		<span class="text-xs font-semibold text-tv-white">✎ Notes</span>
		{#if !editing}<button class="text-xs text-tv-muted hover:text-tv-white" onclick={edit_note}>{note ? 'Edit' : 'Add a note'}</button>{/if}
	</div>
	{#if editing}
		<textarea
			bind:this={note_box}
			bind:value={note_text}
			rows="4"
			class="mt-1.5 w-full resize-y rounded border border-tv-line-strong bg-black p-2 text-[13px] text-tv-white outline-none focus:border-tv-blue"
			placeholder="Your notes on {symbol.ticker}"
			onblur={save_note}
			onkeydown={(e) => e.key === 'Escape' && ((note_text = note || ''), (editing = false))}
		></textarea>
		<div class="text-xs text-tv-muted">Saved when you click away · Esc: undo</div>
	{:else if note}
		<button class="mt-1 block w-full cursor-text text-left whitespace-pre-wrap text-tv-white" onclick={edit_note}>{note}</button>
	{/if}
</section>

{#if f || ds}
	<!-- Key stats -->
	<section class="mt-4 text-[13px]">
		<div class="mb-1.5 flex items-baseline justify-between">
			<h3 class="text-[15px] font-semibold text-tv-white">Key stats</h3>
			<a href="/financials/{encodeURIComponent(symbol.tv_symbol)}" class="text-xs text-tv-blue hover:underline">Financials</a>
		</div>
		<div class="tabular grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
			<span class="text-tv-text">Next earnings report</span><span class="text-right font-semibold text-tv-white">{next_earnings ? `In ${days_to(next_earnings.time)} days` : '—'}</span>
			<span class="text-tv-text">Market capitalization</span><span class="text-right font-semibold text-tv-white">{fmt_big(f?.market_cap)}</span>
			<span class="text-tv-text">Dividend yield (indicated)</span><span class="text-right font-semibold text-tv-white">{ds?.indicated != null ? `${num(yield_of(ds.indicated))}%` : '—'}</span>
			<span class="text-tv-text">Price to earnings Ratio (TTM)</span><span class="text-right font-semibold text-tv-white">{num(f?.pe)}</span>
			<span class="text-tv-text">Basic EPS (TTM)</span><span class="text-right font-semibold text-tv-white">{num(f?.eps_ttm)}</span>
			<span class="text-tv-text">Shares float</span><span class="text-right font-semibold text-tv-white">{fmt_big(f?.float_shares)}</span>
			<span class="text-tv-text">Beta (1Y)</span><span class="text-right font-semibold text-tv-white">{num(f?.beta)}</span>
		</div>
	</section>
{/if}

{#if eps_scale && eps_points.length}
	{@const s = eps_scale}
	{@const gap = (EW - 50) / eps_points.length}
	<!-- EPS: actual against the estimate -->
	<section class="mt-5 text-[13px]">
		<h3 class="mb-1 text-[15px] font-semibold text-tv-white">EPS {#if f?.financial_currency}<span class="text-xs font-normal text-tv-muted">{f.financial_currency}</span>{/if}</h3>
		<svg viewBox="0 0 {EW} {EH}" class="w-full" role="img" aria-label="EPS, actual against the estimate, by quarter">
			{#each [0, 1, 2, 3] as k (k)}
				{@const v = s.lo + ((s.hi - s.lo) * k) / 3}
				<line x1="0" x2={EW - 44} y1={s.y(v)} y2={s.y(v)} stroke="#2a2a2a" />
				<text x={EW - 2} y={s.y(v) + 4} text-anchor="end" fill="#b8b8b8" font-size="11">{v.toFixed(2)}</text>
			{/each}
			{#each eps_points as p, i (p.period)}
				{@const cx = 10 + gap * (i + 0.5)}
				{#if p.estimate != null}<circle {cx} cy={s.y(p.estimate)} r="7" fill="none" stroke="#b8b8b8" stroke-width="1.5" />{/if}
				{#if p.actual != null}<circle {cx} cy={s.y(p.actual)} r="7" fill={p.estimate == null || p.actual >= p.estimate ? '#22AB94' : '#F23645'} />{/if}
				<text x={cx} y={EH - 8} text-anchor="middle" fill="#b8b8b8" font-size="11">{quarter(p.period)}</text>
			{/each}
		</svg>
		<div class="flex justify-center gap-4 text-xs text-tv-text">
			<span class="flex items-center gap-1"><span class="h-2 w-2 rounded-full bg-[#22AB94]"></span>Actual</span>
			<span class="flex items-center gap-1"><span class="h-2 w-2 rounded-full border border-[#b8b8b8]"></span>Estimate</span>
		</div>
	</section>
{/if}

{#if ds}
	<!-- Dividends (only for a symbol that pays them) -->
	<section class="mt-5 text-[13px]">
		<h3 class="mb-1.5 text-[15px] font-semibold text-tv-white">Dividends</h3>
		{#if f?.payout_ratio != null}
			<!-- the payout ratio: dividends / earnings (TradingView's ring: red when the earnings are a loss) -->
			{@const pr = f.payout_ratio}
			{@const colour = pr < 0 ? '#F23645' : pr > 1 ? '#FF9800' : '#2962FF'}
			{@const arc = pr < 0 || pr > 1 ? 1 : pr}
			<div class="my-2 flex flex-col items-center">
				<svg viewBox="0 0 100 100" class="h-28 w-28" role="img" aria-label="Payout ratio {(pr * 100).toFixed(2)}%">
					<circle cx="50" cy="50" r="40" fill="none" stroke="#2a2a2a" stroke-width="12" />
					<circle cx="50" cy="50" r="40" fill="none" stroke={colour} stroke-width="12" stroke-dasharray="{arc * 251.33} 251.33" transform="rotate(-90 50 50)" />
					<text x="50" y="55" text-anchor="middle" font-size="14" font-weight="600" fill={colour}>{(pr * 100).toFixed(2)}%</text>
				</svg>
				<div class="mt-1 flex items-center gap-1.5 text-xs text-tv-text"><span class="h-2 w-2 rounded-full" style:background={colour}></span>Payout ratio (TTM)</div>
			</div>
		{/if}
		<div class="tabular grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
			<span class="text-tv-text">Dividend yield TTM</span><span class="text-right font-semibold text-tv-white">{num(yield_of(ds.ttm))}%</span>
			{#if ds.next_ex_day != null}
				<span class="text-tv-text">Next dividend amount</span><span class="text-right font-semibold text-tv-white">{ds.next_amount != null ? ds.next_amount.toLocaleString('en-US', { maximumFractionDigits: 6 }) : '—'}</span>
				<span class="text-tv-text">Next ex-dividend date</span><span class="text-right font-semibold text-tv-white">{date_long(ds.next_ex_day)}</span>
				<span class="text-tv-text">Next payment date</span><span class="text-right font-semibold text-tv-white">{ds.next_pay_day != null ? date_long(ds.next_pay_day) : '—'}</span>
			{:else}
				<span class="text-tv-text">Last dividend amount</span><span class="text-right font-semibold text-tv-white">{ds.last_amount.toLocaleString('en-US', { maximumFractionDigits: 6 })}</span>
				<span class="text-tv-text">Last ex-dividend date</span><span class="text-right font-semibold text-tv-white">{date_long(ds.last_ex_day)}</span>
				{#if ds.last_pay_day != null}<span class="text-tv-text">Last payment date</span><span class="text-right font-semibold text-tv-white">{date_long(ds.last_pay_day)}</span>{/if}
			{/if}
			<span class="text-tv-text">Paid per year</span><span class="text-right font-semibold text-tv-white">{ds.per_year}</span>
		</div>
	</section>
{/if}

{#if f && (f.income?.annual?.length || f.income?.quarterly?.length)}
	<!-- the income statement -->
	<section class="mt-5 text-[13px]">
		<div class="mb-1 flex items-center justify-between">
			<h3 class="text-[15px] font-semibold text-tv-white">Income statement {#if f.financial_currency}<span class="text-xs font-normal text-tv-muted">{f.financial_currency}</span>{/if} <a href="/financials/{encodeURIComponent(symbol.tv_symbol)}" class="ml-1 text-xs font-normal text-tv-blue hover:underline">All</a></h3>
			<div class="flex gap-3 text-[13px]">
				{#each PERIODS as p (p)}
					<button class="pb-0.5 {shown === p ? 'border-b-2 border-tv-blue text-tv-white' : 'text-tv-text hover:text-tv-white'} disabled:cursor-default disabled:opacity-40" onclick={() => (period = p)} disabled={!f.income?.[p]?.length}>{p === 'annual' ? 'Annual' : 'Quarterly'}</button>
				{/each}
			</div>
		</div>
		{#if inc}
			{@const c = inc}
			{@const bw = Math.min(14, c.step / 3)}
			<svg viewBox="0 0 {IW} {IH}" class="w-full" role="img" aria-label="Revenue and net income by {shown === 'annual' ? 'year' : 'quarter'}, with the net margin">
				{#each c.ticks as v, k (k)}
					<line x1={c.left - 4} x2={c.right + 4} y1={c.y(v)} y2={c.y(v)} stroke="#2a2a2a" />
					<text x={IW - 2} y={c.y(v) + 4} text-anchor="end" fill="#b8b8b8" font-size="10">{fmt_big(v)}</text>
					<text x="2" y={c.y(v) + 4} fill="#b8b8b8" font-size="10">{Math.round(c.m_ticks[k])}%</text>
				{/each}
				<line x1={c.left - 4} x2={c.right + 4} y1={c.y(0)} y2={c.y(0)} stroke="#434651" />
				{#each rows as r, i (r.date)}
					{#if r.revenue != null}<rect x={c.x(i) - bw - 1} y={Math.min(c.y(r.revenue), c.y(0))} width={bw} height={Math.max(1, Math.abs(c.y(r.revenue) - c.y(0)))} fill="#2962FF" />{/if}
					{#if r.net_income != null}<rect x={c.x(i) + 1} y={Math.min(c.y(r.net_income), c.y(0))} width={bw} height={Math.max(1, Math.abs(c.y(r.net_income) - c.y(0)))} fill="#26C6DA" />{/if}
					<text x={c.x(i)} y={IH - 18} text-anchor="middle" fill="#b8b8b8" font-size="11">{period_label(r.date)}</text>
				{/each}
				<polyline
					points={rows
						.map((/** @type {any} */ _r, /** @type {number} */ i) => (c.margins[i] != null ? `${c.x(i)},${c.my(/** @type {number} */ (c.margins[i]))}` : null))
						.filter(Boolean)
						.join(' ')}
					fill="none"
					stroke="#FF9800"
					stroke-width="1.5"
				/>
				{#each c.margins as m, i (i)}
					{#if m != null}<circle cx={c.x(i)} cy={c.my(m)} r="2.5" fill="#FF9800" />{/if}
				{/each}
			</svg>
			<div class="flex justify-center gap-4 text-xs text-tv-text">
				<span class="flex items-center gap-1"><span class="h-2 w-2 rounded-full bg-[#2962FF]"></span>Revenue</span>
				<span class="flex items-center gap-1"><span class="h-2 w-2 rounded-full bg-[#26C6DA]"></span>Net income</span>
				<span class="flex items-center gap-1"><span class="h-2 w-2 rounded-full bg-[#FF9800]"></span>Net margin %</span>
			</div>
		{:else}
			<div class="text-tv-muted">No figures from Yahoo.</div>
		{/if}
	</section>
{/if}
