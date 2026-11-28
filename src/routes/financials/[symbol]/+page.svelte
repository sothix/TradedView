<script>
	/**
	 * A symbol's Financials (the user, 25 Nov 2026: "if claude is going to read the reports we could have a
	 * financials page"):
	 *  - From the results announcements: the figures Claude took from each results announcement (London-listed
	 *    companies), period by period, with the year before from each one's own comparatives (paler); then the
	 *    announcements themselves - the summary, the outlook, a link to the text
	 *  - Yahoo's statements: income statement, balance sheet, cash flow - the last 5 years or quarters
	 * Reading costs the user money, so it is only on "Read them" (POST /api/rns figures); the page fills in as
	 * each one is read (the live feed).
	 */
	import { onMount } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { post_json } from '$lib/client/api.js';
	import { listen } from '$lib/live_feed.js';
	import Icon from '$lib/components/ui/icon.svelte';
	import { figures_table, period_kinds, figure_text, figure_change, STATEMENT_GROUPS, with_derived, statement_text, month_year } from '$lib/figures.js';

	/** @type {{ data: { symbol: any, yahoo: any, rns: { code: string | null, reported: any[], todo: number, cost: number, claude: boolean, reading: boolean } } }} */
	let { data } = $props();
	const rns = $derived(data.rns);

	// ---- the announcements' figures ----
	const kinds = $derived(period_kinds(rns.reported));
	/** @type {number | null | undefined} the period tab picked (undefined: the first there is) */
	let picked = $state(undefined);
	const months = $derived(picked !== undefined && kinds.some(([m]) => m === picked) ? picked : (kinds[0]?.[0] ?? 12));
	const table = $derived(figures_table(rns.reported, months));
	/** the newest period read (its change against the year before is the last column) */
	const newest = $derived([...table.cols].reverse().find((c) => !c.from_prior) || null);
	/** rows where up isn't simply good (more debt, more spending, a cost per ounce) */
	const NEUTRAL = new Set(['net_debt', 'capex', 'other']);

	let asking = $state(false);
	let note = $state('');
	async function read_them() {
		asking = true;
		note = '';
		try {
			await post_json('/api/rns', { action: 'figures', code: rns.code });
			await invalidateAll();
		} catch (/** @type {any} */ e) {
			note = e.message;
		} finally {
			asking = false;
		}
	}

	onMount(() =>
		listen(
			(m) => {
				if (m?.type !== 'changed' || !rns.code) return;
				if ((m.what === 'news' && m.code === rns.code) || (m.what === 'financials' && m.codes?.includes(rns.code))) invalidateAll();
			},
			() => invalidateAll()
		)
	);

	// ---- Yahoo's statements ----
	/** @type {'annual' | 'quarterly'} */
	let y_period = $state('annual');
	/** @type {('annual' | 'quarterly')[]} */
	const PERIODS = ['annual', 'quarterly'];
	const st = $derived(data.yahoo?.statements || null);
	const y_shown = $derived(st?.[y_period]?.length ? y_period : y_period === 'annual' ? 'quarterly' : 'annual');
	const y_rows = $derived((st?.[y_shown] || []).slice(-5).map(with_derived));
	const cur = $derived(data.yahoo?.financial_currency || null);
	const groups = $derived(STATEMENT_GROUPS.map(([title, lines]) => ({ title, lines: lines.filter(([k]) => y_rows.some((/** @type {any} */ r) => r[k] != null)) })).filter((g) => g.lines.length));

	/** "25 Jun 2026" (UK day) @param {number} t unix seconds */
	const day = (t) => {
		const d = new Date(new Date(t * 1000).toLocaleDateString('en-CA', { timeZone: 'Europe/London' }) + 'T00:00:00Z');
		return `${d.getUTCDate()} ${month_year(d.getTime())}`;
	};
	/** @param {string} d YYYY-MM-DD */
	const month_of = (d) => month_year(Date.parse(`${d}T00:00:00Z`));
	/** @param {number | null} ch */
	const up_down = (ch) => (ch == null ? 'text-tv-muted' : ch > 0 ? 'text-tv-up' : ch < 0 ? 'text-tv-down' : 'text-tv-text');
</script>

<svelte:head><title>{data.symbol.ticker} Financials - TradedView</title></svelte:head>

<div class="h-full overflow-y-auto">
	<div class="mx-auto max-w-5xl px-4 py-6">
		<div class="mb-6 flex items-center justify-between gap-3">
			<a href="/" class="flex shrink-0 items-center gap-1 text-sm text-tv-text hover:text-tv-white"><Icon name="chevron_left" size={20} />Back to the chart</a>
			<div class="min-w-0 text-right">
				<h1 class="truncate text-xl font-semibold text-tv-white">{data.symbol.name || data.symbol.ticker}</h1>
				<div class="text-xs text-tv-muted">{data.symbol.tv_symbol} · Financials</div>
			</div>
		</div>

		<!-- what the results announcements said, as Claude took the figures from them -->
		<section class="mb-10">
			<div class="mb-2 flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
				<h2 class="text-[17px] font-semibold text-tv-white">From the results announcements <span class="text-xs font-normal text-tv-muted">read by Claude</span></h2>
				{#if kinds.length > 1}
					<div class="flex gap-3 text-[13px]">
						{#each kinds as [m, name] (String(m))}
							<button class="pb-0.5 {months === m ? 'border-b-2 border-tv-blue text-tv-white' : 'text-tv-text hover:text-tv-white'}" onclick={() => (picked = m)}>{name}</button>
						{/each}
					</div>
				{/if}
			</div>

			{#if !rns.code}
				<p class="text-[13px] text-tv-muted">This part is for London-listed companies: their results announcements (RNS) are read. {data.symbol.ticker} has no London listing.</p>
			{:else}
				{#if table.cols.length}
					<div class="overflow-x-auto">
						<table class="tabular w-full min-w-max border-collapse text-[13px]">
							<thead>
								<tr class="text-xs">
									<th class="sticky left-0 z-10 bg-tv-bg py-1 pr-4 text-left font-normal"></th>
									{#each table.cols as c (c.key)}
										<th
											class="max-w-[9rem] px-3 py-1 text-right align-bottom font-normal whitespace-normal {c.from_prior ? 'text-tv-faint' : 'text-tv-text'}"
											title={c.from_prior ? "The year before: from the comparatives in the next year's results" : `Published ${day(c.time)}`}>{c.label}</th
										>
									{/each}
									{#if newest}<th class="px-3 py-1 text-right align-bottom font-normal text-tv-muted">vs year before</th>{/if}
								</tr>
							</thead>
							<tbody>
								{#each table.rows as r (r.row)}
									{@const last = newest?.cells.get(r.row)}
									{@const ch = last ? figure_change(last) : null}
									<tr class="border-t border-tv-line">
										<td class="sticky left-0 z-10 bg-tv-bg py-1.5 pr-4 text-tv-text">{r.name}</td>
										{#each table.cols as c (c.key)}
											{@const f = c.cells.get(r.row)}
											<td class="px-3 py-1.5 text-right {c.from_prior ? 'text-tv-muted' : 'text-tv-white'}">{f ? figure_text(f.value, f.unit, c.currency) : ''}</td>
										{/each}
										{#if newest}
											<td class="px-3 py-1.5 text-right text-xs {NEUTRAL.has(r.row.split(':')[0]) ? 'text-tv-muted' : up_down(ch)}">{ch == null ? '' : `${ch > 0 ? '+' : ''}${ch.toFixed(1)}%`}</td>
										{/if}
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
					<p class="mt-1.5 text-xs text-tv-muted">As each announcement states them. Paler: the year before, from the comparatives in the next year's results.</p>
				{:else}
					<p class="text-[13px] text-tv-muted">No figures yet: Claude hasn't read any of {rns.code}'s results announcements for them.</p>
				{/if}

				<!-- reading costs money: only when asked -->
				{#if !rns.claude || rns.reading || rns.todo > 0 || note}
					<div class="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded border border-tv-line px-3 py-2.5 text-[13px]">
						{#if !rns.claude}
							<span class="text-tv-text">Claude is off: turn it on in <a href="/settings" class="text-tv-blue hover:underline">Settings</a> to read {rns.code}'s results announcements for their figures.</span>
						{:else if rns.reading}
							<span class="text-tv-text">Claude is reading {rns.code}'s results announcements… the table fills in as each one is read.</span>
						{:else if rns.todo > 0}
							<span class="text-tv-text">
								{rns.todo} results announcement{rns.todo === 1 ? '' : 's'} from the last 3 years not read for {rns.todo === 1 ? 'its' : 'their'} figures yet
								<span class="text-tv-muted">· about ${rns.cost.toFixed(2)}</span>
							</span>
							<button class="ml-auto rounded bg-tv-blue px-3 py-1 text-tv-white hover:bg-tv-blue-hover disabled:opacity-50" onclick={read_them} disabled={asking}>{asking ? 'Starting…' : 'Read them'}</button>
						{/if}
						{#if note}<span class="text-tv-down">{note}</span>{/if}
					</div>
				{/if}

				{#if rns.reported.length}
					<h3 class="mt-6 mb-1 text-[15px] font-semibold text-tv-white">The announcements</h3>
					<ul class="divide-y divide-tv-line">
						{#each rns.reported as a (a.id)}
							<li class="py-2.5">
								<div class="flex flex-wrap gap-x-1.5 text-xs text-tv-muted">
									<span>{day(a.time)}</span>
									{#if a.results.period}<span>· {a.results.period}</span>{/if}
									{#if a.kind === 'trading_update'}<span>· trading update</span>{/if}
								</div>
								<a href={a.url} target="_blank" rel="noopener noreferrer" class="text-[13px] text-tv-white hover:text-tv-blue hover:underline">{a.headline}</a>
								{#if a.summary}<p class="mt-0.5 text-[13px] leading-5 text-tv-text">{a.summary}</p>{/if}
								{#if a.results.outlook}<p class="mt-0.5 text-[13px] leading-5 text-tv-muted"><span class="text-tv-text">Outlook:</span> {a.results.outlook}</p>{/if}
							</li>
						{/each}
					</ul>
				{/if}
			{/if}
		</section>

		<!-- Yahoo's statements -->
		<section class="mb-8">
			<div class="mb-2 flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
				<h2 class="text-[17px] font-semibold text-tv-white">Yahoo's statements {#if cur}<span class="text-xs font-normal text-tv-muted">{cur}</span>{/if}</h2>
				<div class="flex gap-3 text-[13px]">
					{#each PERIODS as p (p)}
						<button class="pb-0.5 {y_shown === p ? 'border-b-2 border-tv-blue text-tv-white' : 'text-tv-text hover:text-tv-white'} disabled:cursor-default disabled:opacity-40" onclick={() => (y_period = p)} disabled={!st?.[p]?.length}>{p === 'annual' ? 'Annual' : 'Quarterly'}</button>
					{/each}
				</div>
			</div>
			{#if groups.length}
				<div class="overflow-x-auto">
					<table class="tabular w-full min-w-max border-collapse text-[13px]">
						<thead>
							<tr class="text-xs">
								<th class="sticky left-0 z-10 bg-tv-bg py-1 pr-4 text-left font-normal"></th>
								{#each y_rows as r (r.date)}<th class="px-3 py-1 text-right font-normal text-tv-text">{month_of(r.date)}</th>{/each}
							</tr>
						</thead>
						{#each groups as g (g.title)}
							<tbody>
								<tr><td colspan={y_rows.length + 1} class="pt-4 pb-1 text-xs font-semibold tracking-wide text-tv-muted uppercase">{g.title}</td></tr>
								{#each g.lines as [k, name, kind] (k)}
									<tr class="border-t border-tv-line">
										<td class="sticky left-0 z-10 bg-tv-bg py-1.5 pr-4 text-tv-text">{name}</td>
										{#each y_rows as r (r.date)}<td class="px-3 py-1.5 text-right text-tv-white">{statement_text(r[k], kind, cur)}</td>{/each}
									</tr>
								{/each}
							</tbody>
						{/each}
					</table>
				</div>
				<p class="mt-1.5 text-xs text-tv-muted">Yahoo's figures, by the period's last month{data.yahoo?.fetched_at ? ` · asked ${day(Math.floor(data.yahoo.fetched_at / 1000))}` : ''}.</p>
			{:else}
				<p class="text-[13px] text-tv-muted">Yahoo has no statements for {data.symbol.ticker}.</p>
			{/if}
		</section>
	</div>
</div>
