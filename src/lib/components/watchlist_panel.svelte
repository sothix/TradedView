<script>
	/**
	 * The watchlist on the right, TradingView's: the list's name (click for the other lists), + to add a symbol,
	 * Symbol / Last / Chg / Chg% with sections between, the chart's symbol highlighted. Click a row to chart it,
	 * Up / Down to move through the list, drag rows to reorder, right-click for remove / flag / section.
	 */
	import { fmt_last, fmt_change, fmt_pct, tone } from '$lib/chart/format.js';
	import Icon from '$lib/components/ui/icon.svelte';

	/** @type {{ lists: any[], id: number, rows: any[], current: string, on_open_list: (id: number) => void, on_pick: (tv: string) => void, on_add: () => void, on_action: (body: any) => void, on_new_list: () => void, on_rename_list: () => void, on_delete_list: () => void }} */
	let { lists, id, rows, current, on_open_list, on_pick, on_add, on_action, on_new_list, on_rename_list, on_delete_list } = $props();

	let lists_open = $state(false);
	/** @type {{ row: any, x: number, y: number } | null} */
	let menu = $state(null);
	/** @type {Set<number>} collapsed section ids */
	let collapsed = $state(new Set());
	/** @type {number | null} */
	let dragging = $state(null);
	/** @type {number | null} */
	let drop_at = $state(null);

	const name = $derived(lists.find((l) => l.id === id)?.name || 'Watchlist');
	const starred = $derived(lists.filter((l) => l.star != null).sort((a, b) => a.star - b.star));

	/** Shift+W: the lists menu (the page calls it). */
	export function open_lists() {
		lists_open = true;
		menu = null;
	}

	/** rows shown (a collapsed section hides the rows under it) */
	const shown = $derived.by(() => {
		/** @type {any[]} */
		const out = [];
		let hide = false;
		for (const r of rows) {
			if (r.kind === 'section') {
				hide = collapsed.has(r.id);
				out.push(r);
			} else if (!hide) out.push(r);
		}
		return out;
	});

	const FLAGS = [
		{ flag: 'red', color: '#F23645' },
		{ flag: 'orange', color: '#FF9800' },
		{ flag: 'green', color: '#089981' },
		{ flag: 'blue', color: '#2962FF' },
		{ flag: 'purple', color: '#9C27B0' },
		{ flag: 'cyan', color: '#00BCD4' },
		{ flag: 'pink', color: '#E91E63' }
	];
	const flag_color = (/** @type {string} */ f) => FLAGS.find((x) => x.flag === f)?.color;

	/** @param {number} sid */
	function toggle(sid) {
		const next = new Set(collapsed);
		if (next.has(sid)) next.delete(sid);
		else next.add(sid);
		collapsed = next;
	}

	/** Up / Down through the list (TradingView's) - called by the page. @param {number} by */
	export function step(by) {
		const symbols = shown.filter((r) => r.kind === 'symbol');
		const i = symbols.findIndex((r) => r.tv_symbol === current);
		const next = symbols[Math.max(0, Math.min(symbols.length - 1, (i < 0 ? -1 : i) + by))];
		if (next) {
			on_pick(next.tv_symbol);
			queueMicrotask(() => document.querySelector(`[data-row="${next.id}"]`)?.scrollIntoView({ block: 'nearest' }));
		}
	}

	/** @param {DragEvent} e @param {any} r */
	function drop(e, r) {
		e.preventDefault();
		if (dragging == null || dragging === r.id) return;
		const order = rows.map((x) => x.id).filter((x) => x !== dragging);
		const at = order.indexOf(r.id);
		order.splice(at, 0, dragging);
		on_action({ action: 'reorder', item_ids: order });
		dragging = null;
		drop_at = null;
	}

	function close_menus() {
		lists_open = false;
		menu = null;
	}
</script>

<svelte:window onclick={close_menus} />

<div class="flex h-full min-h-0 flex-col">
	<!-- header -->
	<div class="flex h-[46px] shrink-0 items-center justify-between px-3">
		<div class="relative">
			<button
				class="flex items-center gap-0.5 rounded px-1.5 py-1 text-[15px] font-semibold text-tv-white hover:bg-tv-hover-strong"
				onclick={(e) => {
					e.stopPropagation();
					lists_open = !lists_open;
					menu = null;
				}}
			>
				{name}<Icon name="chevron_down" size={20} />
			</button>
			{#if lists_open}
				<!-- svelte-ignore a11y_click_events_have_key_events -->
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<div class="absolute top-full left-0 z-40 mt-1 max-h-[70vh] w-64 overflow-y-auto rounded-md border border-tv-line-strong bg-tv-popup py-1 shadow-2xl" onclick={(e) => e.stopPropagation()}>
					<button class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-tv-hover-strong" onclick={() => (close_menus(), on_new_list())}>
						<Icon name="plus" size={18} /> Create new list…
					</button>
					<button class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-tv-hover-strong" onclick={() => (close_menus(), on_rename_list())}>Rename</button>
					<button class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-tv-down hover:bg-tv-hover-strong" onclick={() => (close_menus(), on_delete_list())}>Delete this list…</button>
					<button class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-tv-hover-strong" title="The IBKR account's positions, with a line at each average cost" onclick={() => (close_menus(), on_action({ action: 'holdings' }))}>Holdings from IBKR</button>
					<div class="my-1 border-t border-tv-line-strong"></div>
					<div class="px-3 pb-1 text-[11px] tracking-wide text-tv-muted uppercase">Watchlists</div>
					{#each lists as l (l.id)}
						<div class="flex items-center hover:bg-tv-hover-strong">
							<button
								class="px-2 py-1.5 text-[15px] leading-none {l.star != null ? 'text-tv-orange' : 'text-tv-faint hover:text-tv-text'}"
								title={l.star != null ? 'Take the star off' : 'Star it: a circle under the list name'}
								onclick={() => on_action({ action: 'star', star_id: l.id, on: l.star == null })}>{l.star != null ? '★' : '☆'}</button
							>
							<button class="flex min-w-0 flex-1 items-center justify-between py-1.5 pr-3 text-left text-sm {l.id === id ? 'text-tv-white' : ''}" onclick={() => (close_menus(), on_open_list(l.id))}>
								<span class="truncate">{l.name}</span><span class="text-xs text-tv-muted">{l.count}</span>
							</button>
						</div>
					{/each}
				</div>
			{/if}
		</div>
		<div class="flex items-center">
			<button class="rounded p-1 text-tv-text hover:bg-tv-hover-strong hover:text-tv-white" title="Add symbol" onclick={on_add}><Icon name="plus" size={24} /></button>
			<button
				class="rounded p-1 text-tv-text hover:bg-tv-hover-strong hover:text-tv-white"
				title="Add section"
				onclick={() => {
					const t = prompt('Section title');
					if (t) on_action({ action: 'add_section', title: t });
				}}><Icon name="symbols" size={24} /></button
			>
		</div>
	</div>

	<!-- the starred lists: a circle each, one click to open (TradingView's) -->
	{#if starred.length}
		<div class="flex shrink-0 items-center gap-1 px-3 pb-1.5">
			{#each starred as l (l.id)}
				<button
					class="flex h-[22px] w-[22px] items-center justify-center rounded-full text-[11px] font-semibold transition
						{l.id === id ? 'bg-tv-white text-black' : 'bg-tv-line-strong text-tv-text hover:bg-tv-hover-strong hover:text-tv-white'}"
					title={l.name}
					onclick={() => on_open_list(l.id)}>{l.name.trim().slice(0, 1).toUpperCase()}</button
				>
			{/each}
		</div>
	{/if}

	<!-- columns -->
	<div class="grid shrink-0 grid-cols-[minmax(0,1fr)_72px_64px_64px] gap-1 border-b border-tv-line px-3 pb-1 text-[12px] text-tv-muted">
		<span>Symbol</span><span class="text-right">Last</span><span class="text-right">Chg</span><span class="text-right">Chg%</span>
	</div>

	<!-- rows -->
	<div class="min-h-0 flex-1 overflow-y-auto">
		{#each shown as r (r.id)}
			{#if r.kind === 'section'}
				<button
					data-row={r.id}
					class="flex h-[30px] w-full items-center gap-1 px-2 text-left text-[11px] font-semibold tracking-wide text-tv-muted uppercase hover:bg-tv-hover {drop_at === r.id ? 'border-t border-tv-blue' : ''}"
					draggable="true"
					ondragstart={() => (dragging = r.id)}
					ondragover={(e) => (e.preventDefault(), (drop_at = r.id))}
					ondrop={(e) => drop(e, r)}
					onclick={() => toggle(r.id)}
					oncontextmenu={(e) => (e.preventDefault(), e.stopPropagation(), (menu = { row: r, x: e.clientX, y: e.clientY }))}
				>
					<Icon name={collapsed.has(r.id) ? 'chevron_right' : 'chevron_down'} size={16} />{r.title}
				</button>
			{:else}
				<button
					data-row={r.id}
					class="relative grid h-[32px] w-full grid-cols-[minmax(0,1fr)_72px_64px_64px] items-center gap-1 px-3 text-left text-[13px]
						{r.tv_symbol === current ? 'bg-tv-selected' : 'hover:bg-tv-hover'} {drop_at === r.id ? 'border-t border-tv-blue' : ''}"
					draggable="true"
					ondragstart={() => (dragging = r.id)}
					ondragover={(e) => (e.preventDefault(), (drop_at = r.id))}
					ondragend={() => ((dragging = null), (drop_at = null))}
					ondrop={(e) => drop(e, r)}
					onclick={() => on_pick(r.tv_symbol)}
					oncontextmenu={(e) => (e.preventDefault(), e.stopPropagation(), (menu = { row: r, x: e.clientX, y: e.clientY }))}
					title={r.name || r.tv_symbol}
				>
					{#if r.flag}<span class="absolute top-0 left-0 h-full w-[3px]" style:background={flag_color(r.flag)}></span>{/if}
					<span class="flex min-w-0 items-center gap-2">
						<span class="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full text-[10px] font-semibold {r.sec_type === 'bond' ? 'bg-[#3a2f12] text-tv-orange' : 'bg-tv-line-strong text-tv-white'}">
							{(r.ticker || '?').slice(0, 1)}
						</span>
						<span class="truncate font-medium {r.status === 'ok' ? 'text-tv-white' : 'text-tv-muted line-through'}">{r.ticker}</span>
					</span>
					<span class="tabular text-right text-tv-white">{fmt_last(r.price)}</span>
					<span class="tabular text-right {tone(r.change)}">{fmt_change(r.change)}</span>
					<span class="tabular text-right {tone(r.change_pct)}">{fmt_pct(r.change_pct).replace('+', '')}</span>
				</button>
			{/if}
		{:else}
			<p class="px-4 py-8 text-center text-sm text-tv-muted">This list is empty. Press + to add a symbol.</p>
		{/each}
	</div>
</div>

{#if menu}
	{@const r = menu.row}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="fixed z-50 w-52 rounded-md border border-tv-line-strong bg-tv-popup py-1 text-sm shadow-2xl" style:left="{Math.min(menu.x, innerWidth - 220)}px" style:top="{Math.min(menu.y, innerHeight - 260)}px" onclick={(e) => e.stopPropagation()}>
		{#if r.kind === 'symbol'}
			<div class="px-3 py-1 text-xs text-tv-muted">{r.tv_symbol}</div>
			<div class="flex gap-1.5 px-3 py-1.5">
				{#each FLAGS as f (f.flag)}
					<button class="h-4 w-4 rounded-sm ring-offset-1 ring-offset-tv-popup {r.flag === f.flag ? 'ring-2 ring-tv-white' : ''}" style:background={f.color} title={f.flag} aria-label="Flag {f.flag}" onclick={() => (on_action({ action: 'flag', symbol_id: r.symbol_id, flag: r.flag === f.flag ? '' : f.flag }), close_menus())}></button>
				{/each}
			</div>
			<button class="w-full px-3 py-1.5 text-left hover:bg-tv-hover-strong" onclick={() => (on_pick(r.tv_symbol), close_menus())}>Open on the chart</button>
		{:else}
			<button
				class="w-full px-3 py-1.5 text-left hover:bg-tv-hover-strong"
				onclick={() => {
					const t = prompt('Section title', r.title);
					if (t) on_action({ action: 'rename_section', item_id: r.id, title: t });
					close_menus();
				}}>Rename section</button
			>
		{/if}
		<button class="w-full px-3 py-1.5 text-left text-tv-down hover:bg-tv-hover-strong" onclick={() => (on_action({ action: 'remove', item_id: r.id }), close_menus())}>
			Remove from list
		</button>
	</div>
{/if}
