<script>
	/**
	 * Fix symbols: the ones with no price source (a ticker Yahoo knows by another name, a delisted one...).
	 * Type the Yahoo name (e.g. MPT for NYSE:MPW, which became MPT) and it's checked and used; or try again.
	 */
	import { post_json } from '$lib/client/api.js';
	import { invalidateAll } from '$app/navigation';
	import Icon from '$lib/components/ui/icon.svelte';

	/** @type {{ data: { symbols: any[] } }} */
	let { data } = $props();
	let filter = $state('problems');
	let q = $state('');
	/** @type {Record<number, string>} */
	let yahoo = $state({});
	/** @type {Record<number, string>} */
	let note = $state({});

	const shown = $derived(
		data.symbols.filter((s) => (filter === 'all' || s.status !== 'ok') && (!q || s.tv_symbol.includes(q.toUpperCase()) || (s.name || '').toUpperCase().includes(q.toUpperCase())))
	);

	/** @param {any} s @param {any} body */
	async function act(s, body) {
		note[s.id] = '…';
		try {
			const r = await post_json('/api/symbols', { id: s.id, ...body });
			note[s.id] = r.symbol.status === 'ok' ? `✓ ${r.symbol.yahoo_symbol || r.symbol.source} (${r.symbol.currency})` : r.symbol.status_note || r.symbol.status;
			await invalidateAll();
		} catch (/** @type {any} */ e) {
			note[s.id] = e.message;
		}
	}
	const STATUS = { ok: 'text-tv-up', unmatched: 'text-tv-orange', needs_ibkr: 'text-tv-blue', new: 'text-tv-muted' };
</script>

<svelte:head><title>Fix symbols - TradedView</title></svelte:head>

<div class="h-full overflow-y-auto">
	<div class="mx-auto max-w-5xl px-4 py-6">
		<div class="mb-5 flex items-center justify-between">
			<a href="/" class="flex items-center gap-1 text-sm text-tv-text hover:text-tv-white"><Icon name="chevron_left" size={20} />Back to the chart</a>
			<h1 class="text-xl font-semibold text-tv-white">Symbols</h1>
			<span class="w-28"></span>
		</div>
		<div class="mb-4 flex flex-wrap items-center gap-3 text-sm">
			<button class="rounded px-3 py-1 {filter === 'problems' ? 'bg-tv-hover-strong text-tv-white' : 'hover:bg-tv-hover'}" onclick={() => (filter = 'problems')}>With no source ({data.symbols.filter((s) => s.status !== 'ok').length})</button>
			<button class="rounded px-3 py-1 {filter === 'all' ? 'bg-tv-hover-strong text-tv-white' : 'hover:bg-tv-hover'}" onclick={() => (filter = 'all')}>All ({data.symbols.length})</button>
			<input bind:value={q} placeholder="Find…" class="ml-auto w-48 rounded border border-tv-line-strong bg-black px-2 py-1 text-tv-white outline-none focus:border-tv-blue" />
		</div>
		<div class="overflow-hidden rounded-lg border border-tv-line-strong">
			<table class="w-full text-sm">
				<thead class="bg-tv-popup text-left text-xs text-tv-muted">
					<tr><th class="px-3 py-2">Symbol</th><th class="px-3 py-2">Name</th><th class="px-3 py-2">Source</th><th class="px-3 py-2">Status</th><th class="px-3 py-2">Yahoo name</th><th class="px-3 py-2"></th></tr>
				</thead>
				<tbody>
					{#each shown as s (s.id)}
						<tr class="border-t border-tv-line hover:bg-tv-hover">
							<td class="px-3 py-1.5 font-medium text-tv-white">{s.tv_symbol}</td>
							<td class="max-w-56 truncate px-3 py-1.5">{s.name || ''}</td>
							<td class="px-3 py-1.5">{s.source}{s.yahoo_symbol ? ` · ${s.yahoo_symbol}` : ''}{s.currency ? ` · ${s.currency}` : ''}</td>
							<td class="px-3 py-1.5 {/** @type {any} */ (STATUS)[s.status] || ''}" title={s.status_note || ''}>{s.status.replace('_', ' ')}</td>
							<td class="px-3 py-1.5">
								{#if s.source === 'yahoo' || s.status === 'unmatched'}
									<input bind:value={yahoo[s.id]} placeholder={s.yahoo_symbol || 'e.g. MPT'} class="w-28 rounded border border-tv-line-strong bg-black px-2 py-0.5 text-tv-white uppercase outline-none focus:border-tv-blue" />
								{/if}
							</td>
							<td class="px-3 py-1.5 whitespace-nowrap">
								{#if yahoo[s.id]}<button class="text-tv-blue hover:underline" onclick={() => act(s, { action: 'set_yahoo', yahoo_symbol: yahoo[s.id] })}>Use</button>{/if}
								{#if s.status !== 'ok' && s.source === 'yahoo'}<button class="ml-2 text-tv-text hover:text-tv-white" onclick={() => act(s, { action: 'retry' })}>Try again</button>{/if}
								{#if note[s.id]}<span class="ml-2 text-xs text-tv-muted">{note[s.id]}</span>{/if}
							</td>
						</tr>
					{:else}
						<tr><td colspan="6" class="px-3 py-6 text-center text-tv-muted">Nothing to fix.</td></tr>
					{/each}
				</tbody>
			</table>
		</div>
	</div>
</div>
