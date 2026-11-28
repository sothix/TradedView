<script>
	/**
	 * Symbol search, TradingView's: opens when a letter is typed anywhere on the chart, or from the symbol
	 * button. Symbols already here first, then Yahoo's finds. Up / Down / Enter, Esc closes.
	 */
	import { get_json } from '$lib/client/api.js';
	import { backdrop } from '$lib/actions/backdrop.js';
	import Icon from '$lib/components/ui/icon.svelte';

	/** @type {{ open: boolean, start?: string, title?: string, on_pick: (r: any) => void, on_close: () => void }} */
	let { open, start = '', title = 'Symbol search', on_pick, on_close } = $props();

	let q = $state('');
	/** @type {any[]} */
	let results = $state([]);
	let at = $state(0);
	let busy = $state(false);
	let error = $state('');
	/** @type {HTMLInputElement | undefined} */
	let input = $state();
	/** @type {AbortController | null} */
	let running = null;
	/** @type {any} */
	let timer;

	$effect(() => {
		if (open) {
			q = start;
			results = [];
			at = 0;
			queueMicrotask(() => input?.focus());
			if (start) find();
		}
	});

	function find() {
		clearTimeout(timer);
		timer = setTimeout(async () => {
			running?.abort();
			const text = q.trim();
			if (!text) {
				results = [];
				return;
			}
			running = new AbortController();
			busy = true;
			error = '';
			try {
				const r = await get_json(`/api/symbols?q=${encodeURIComponent(text)}`, running.signal);
				results = r.results;
				at = 0;
			} catch (/** @type {any} */ e) {
				if (e.name !== 'AbortError') error = e.message;
			} finally {
				busy = false;
			}
		}, 180);
	}

	/** @param {KeyboardEvent} e */
	function key(e) {
		if (e.key === 'Escape') on_close();
		else if (e.key === 'ArrowDown') {
			at = Math.min(results.length - 1, at + 1);
			e.preventDefault();
		} else if (e.key === 'ArrowUp') {
			at = Math.max(0, at - 1);
			e.preventDefault();
		} else if (e.key === 'Enter') {
			const r = results[at];
			if (r) on_pick(r);
			else if (/^[A-Z0-9_]+:[A-Z0-9.!/_-]+$/i.test(q.trim())) on_pick({ tv_symbol: q.trim().toUpperCase(), known: false });
		}
	}

	const badge = (/** @type {string} */ t) => ({ equity: 'stock', etf: 'fund', mutualfund: 'fund', index: 'index', future: 'futures', currency: 'forex', cryptocurrency: 'crypto', bond: 'bond' })[t] || t;
</script>

{#if open}
	<div class="fixed inset-0 z-50 flex items-start justify-center bg-black/60 pt-[10vh]" use:backdrop={on_close}>
		<div class="flex max-h-[70vh] w-[min(760px,94vw)] flex-col overflow-hidden rounded-lg border border-tv-line-strong bg-tv-popup shadow-2xl">
			<div class="flex items-center justify-between px-5 pt-4 pb-2">
				<h2 class="text-lg font-semibold text-tv-white">{title}</h2>
				<button class="rounded p-1 text-tv-muted hover:bg-tv-hover-strong hover:text-tv-white" onclick={on_close} aria-label="Close"><Icon name="close" size={24} /></button>
			</div>
			<div class="mx-5 mb-3 flex items-center gap-2 border-b border-tv-line-strong pb-2">
				<Icon name="search" size={24} class="text-tv-muted" />
				<input
					bind:this={input}
					bind:value={q}
					oninput={find}
					onkeydown={key}
					placeholder="Symbol, name or EXCHANGE:TICKER"
					class="w-full bg-transparent text-base text-tv-white uppercase outline-none placeholder:text-tv-muted placeholder:normal-case"
					spellcheck="false"
					autocomplete="off"
				/>
				{#if busy}<span class="text-xs text-tv-muted">…</span>{/if}
			</div>
			<div class="min-h-24 overflow-y-auto pb-2">
				{#if error}<p class="px-5 py-2 text-sm text-tv-down">{error}</p>{/if}
				{#each results as r, i (r.tv_symbol + i)}
					<button
						class="flex w-full items-center gap-3 px-5 py-2 text-left text-sm {i === at ? 'bg-tv-hover-strong' : 'hover:bg-tv-hover'}"
						onmouseenter={() => (at = i)}
						onclick={() => on_pick(r)}
					>
						<span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-tv-line-strong text-[11px] font-semibold text-tv-white">
							{(r.tv_symbol.split(':')[1] || '?').slice(0, 1)}
						</span>
						<span class="w-28 shrink-0 font-semibold text-tv-white">{r.tv_symbol.split(':')[1]}</span>
						<span class="min-w-0 flex-1 truncate text-tv-text">{r.name}</span>
						<span class="shrink-0 text-xs text-tv-muted">{badge(r.type)}</span>
						<span class="w-20 shrink-0 text-right text-xs text-tv-text">{r.tv_symbol.split(':')[0]}</span>
						{#if !r.known}<span class="shrink-0 rounded bg-tv-line-strong px-1.5 text-[10px] text-tv-muted">new</span>{/if}
					</button>
				{:else}
					{#if q.trim() && !busy}<p class="px-5 py-6 text-center text-sm text-tv-muted">Nothing found</p>{/if}
				{/each}
			</div>
		</div>
	</div>
{/if}
