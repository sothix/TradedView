<script>
	/**
	 * The News tab (the user, 25 Nov 2026: "a news tab that shows all the important news for me", "under
	 * alerts"): Important - every announcement Claude rated high or medium, any company's - or All - every
	 * announcement of the stocks Claude reads for you (holdings, and ticked ones). Newest first; the ticker opens
	 * its chart. Opening the tab clears the red dot on its icon.
	 */
	import { onMount, untrack } from 'svelte';
	import { get_json, post_json } from '$lib/client/api.js';
	import RnsItem from './rns_item.svelte';

	/** @type {{ on_open: (tv_symbol: string) => void, refresh?: number }} */
	let { on_open, refresh = 0 } = $props();

	let all = $state(false);
	/** @type {any} */
	let data = $state(null);
	let loading = $state(true);
	/** @type {Record<string, any>} read here since the tab opened */
	let reads = $state({});
	let reading = $state('');

	async function load() {
		loading = true;
		const want = all;
		const r = await get_json(`/api/news${want ? '?all=1' : ''}`).catch(() => null);
		if (want === all) data = r;
		loading = false;
	}

	$effect(() => {
		all;
		refresh;
		untrack(load);
	});

	onMount(() => {
		post_json('/api/news', { action: 'seen' }).catch(() => {});
	});

	/** @param {any} a */
	async function read_now(a) {
		const key = `${a.code}:${a.id}`;
		reading = key;
		try {
			const r = await post_json('/api/rns', { code: a.code, id: a.id });
			reads = { ...reads, [key]: r.read };
		} catch (/** @type {any} */ e) {
			reads = { ...reads, [key]: { status: 'error', error: e?.message || 'Claude could not read it' } };
		} finally {
			reading = '';
		}
	}

	const items = $derived(data?.items || []);
</script>

<div class="flex h-full min-h-0 flex-col">
	<div class="flex items-center justify-between px-4 pt-3 pb-2">
		<h2 class="text-[15px] font-semibold text-tv-white">News</h2>
		<div class="flex gap-3 text-[13px]">
			<button class="pb-0.5 {!all ? 'border-b-2 border-tv-blue text-tv-white' : 'text-tv-text hover:text-tv-white'}" onclick={() => (all = false)}>Important</button>
			<button class="pb-0.5 {all ? 'border-b-2 border-tv-blue text-tv-white' : 'text-tv-text hover:text-tv-white'}" onclick={() => (all = true)}>All</button>
		</div>
	</div>
	<div class="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-4 pb-4 text-[13px]">
		{#if data && !data.claude}
			<p class="rounded bg-tv-hover px-3 py-2 text-xs text-tv-muted">Claude is off, so nothing is rated. Switch it on in Settings ("Claude reads announcements").</p>
		{/if}
		{#each items as a (`${a.code}:${a.id}`)}
			{@const key = `${a.code}:${a.id}`}
			<RnsItem {a} read={reads[key] || a.read} ticker={a.code} on_ticker={() => on_open(a.tv_symbol)} claude_on={!!data?.claude} reading={reading === key} on_read={read_now} />
		{:else}
			{#if !loading}
				<p class="pt-6 text-center text-xs text-tv-muted">
					{all ? 'No announcements yet for the stocks Claude reads (your holdings, and any you tick in a stock’s News card).' : 'Nothing important yet. Claude rates each new announcement as it comes in.'}
				</p>
			{/if}
		{/each}
	</div>
</div>
