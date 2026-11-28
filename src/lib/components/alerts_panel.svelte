<script>
	/**
	 * The Alerts panel on the right (TradingView's): Alerts (active first, with stop / start, edit, delete) and
	 * the Log of what fired. Refreshes when the live feed says alerts changed or one fired.
	 */
	import { onMount } from 'svelte';
	import { get_json, post_json } from '$lib/client/api.js';
	import { listen } from '$lib/live_feed.js';
	import Icon from '$lib/components/ui/icon.svelte';

	/** @type {{ on_open: (tv: string) => void, on_edit: (a: any) => void }} */
	let { on_open, on_edit } = $props();

	let tab = $state('alerts');
	/** @type {any[]} */
	let alerts = $state([]);
	/** @type {any[]} */
	let log = $state([]);
	let show_stopped = $state(false);
	let error = $state('');

	async function load() {
		try {
			const r = await get_json('/api/alerts');
			alerts = r.alerts;
			log = r.log;
		} catch (/** @type {any} */ e) {
			error = e.message;
		}
	}

	onMount(() => {
		load();
		return listen((m) => {
			if (m.type === 'alert' || (m.type === 'changed' && m.what === 'alerts')) load();
		}, load);
	});

	/** @param {any} body */
	async function act(body) {
		try {
			const r = await post_json('/api/alerts', body);
			alerts = r.alerts;
		} catch (/** @type {any} */ e) {
			error = e.message;
		}
	}

	const CONDITIONS = { crossing: 'Crossing', crossing_up: 'Crossing Up', crossing_down: 'Crossing Down', greater: 'Greater Than', less: 'Less Than' };
	/** @param {number} t */
	const when = (t) => new Date(t).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
	const active = $derived(alerts.filter((a) => a.active));
	const stopped = $derived(alerts.filter((a) => !a.active));
</script>

<div class="flex h-full min-h-0 flex-col">
	<div class="flex h-[46px] shrink-0 items-center gap-4 px-4">
		{#each [['alerts', 'Alerts'], ['log', 'Log']] as [k, label]}
			<button
				class="text-[15px] font-semibold {tab === k ? 'text-tv-white' : 'text-tv-muted hover:text-tv-text'}"
				onclick={() => {
					tab = k;
					if (k === 'log') post_json('/api/alerts', { action: 'seen' }).catch(() => {});
				}}>{label}</button
			>
		{/each}
	</div>
	{#if error}<p class="px-4 text-sm text-tv-down">{error}</p>{/if}
	<div class="min-h-0 flex-1 overflow-y-auto">
		{#if tab === 'alerts'}
			{#each active as a (a.id)}
				{@render row(a)}
			{:else}
				<p class="px-4 py-6 text-center text-sm text-tv-muted">No active alerts. Alt+A on the chart makes one.</p>
			{/each}
			{#if stopped.length}
				<button class="flex w-full items-center gap-1 border-t border-tv-line px-3 py-2 text-left text-xs font-semibold tracking-wide text-tv-muted uppercase hover:bg-tv-hover" onclick={() => (show_stopped = !show_stopped)}>
					<Icon name={show_stopped ? 'chevron_down' : 'chevron_right'} size={16} /> Stopped ({stopped.length})
				</button>
				{#if show_stopped}
					{#each stopped as a (a.id)}{@render row(a)}{/each}
				{/if}
			{/if}
		{:else}
			{#each log as e (e.id)}
				<button class="block w-full border-b border-tv-line px-4 py-2 text-left hover:bg-tv-hover" onclick={() => e.tv_symbol && on_open(e.tv_symbol)}>
					<div class="flex justify-between gap-2 text-[13px]">
						<span class="font-medium {e.seen ? 'text-tv-text' : 'text-tv-white'}">{e.message}</span>
						<span class="shrink-0 text-xs text-tv-muted">{when(e.fired_at)}</span>
					</div>
					<div class="text-xs text-tv-muted">
						at {e.price}
						{#each Object.entries(e.sent || {}) as [k, v]}<span class="ml-2">{k}: {v}</span>{/each}
					</div>
				</button>
			{:else}
				<p class="px-4 py-6 text-center text-sm text-tv-muted">Nothing has fired yet.</p>
			{/each}
		{/if}
	</div>
</div>

{#snippet row(/** @type {any} */ a)}
	<div class="group border-b border-tv-line px-4 py-2 hover:bg-tv-hover">
		<div class="flex items-start justify-between gap-2">
			<button class="min-w-0 text-left" onclick={() => on_open(a.tv_symbol)}>
				<div class="truncate text-[13px] font-medium {a.active ? 'text-tv-white' : 'text-tv-muted'}">{a.message}</div>
				<div class="text-xs text-tv-muted">
					{a.tv_symbol}, {/** @type {any} */ (CONDITIONS)[a.condition]}
					{a.kind === 'drawing' ? (a.drawing_kind === 'trend_line' ? 'trend line' : 'line') : a.value}
					{#if !a.active && a.stop_reason}· {a.stop_reason}{/if}
					{#if a.last_fired_at}· fired {when(a.last_fired_at)}{/if}
				</div>
			</button>
			<span class="flex shrink-0 items-center opacity-0 group-hover:opacity-100">
				<button class="rounded p-0.5 text-tv-muted hover:text-tv-white" title={a.active ? 'Stop' : 'Start again'} onclick={() => act({ action: 'active', id: a.id, on: !a.active })}>
					<Icon name={a.active ? 'eye' : 'eye_off'} size={20} />
				</button>
				<button class="rounded p-0.5 text-tv-muted hover:text-tv-white" title="Edit" onclick={() => on_edit(a)}><Icon name="gear" size={20} /></button>
				<button class="rounded p-0.5 text-tv-muted hover:text-tv-down" title="Delete" onclick={() => confirm('Delete this alert?') && act({ action: 'delete', id: a.id })}><Icon name="trash" size={20} /></button>
			</span>
		</div>
	</div>
{/snippet}
