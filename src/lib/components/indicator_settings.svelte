<script>
	/** An indicator's inputs (TradingView's Settings dialog): numbers, switches, colours. Ok keeps, Cancel doesn't. */
	import Dialog from '$lib/components/dialog.svelte';
	import { INDICATORS, clean_inputs } from '$lib/indicators/index.js';
	import { select_all } from '$lib/actions/select_all.js';

	/** @type {{ indicator: any, on_save: (inputs: any) => void, on_close: () => void }} */
	let { indicator, on_save, on_close } = $props();

	const def = $derived(INDICATORS[indicator.type]);
	/** @type {Record<string, any>} */
	let values = $state({});
	$effect(() => {
		values = { ...indicator.inputs };
	});

	const PALETTE = ['#2962FF', '#FF9800', '#089981', '#F23645', '#9C27B0', '#00BCD4', '#FFEB3B', '#E91E63', '#FFFFFF', '#787878'];
</script>

<Dialog title={def?.name || indicator.type} on_close={on_close}>
	<div class="space-y-3.5">
		{#each def?.inputs || [] as x (x.key)}
			<div class="flex items-center justify-between gap-4 text-sm">
				<span>{x.label}</span>
				{#if x.type === 'bool'}
					<input type="checkbox" class="h-4 w-4 accent-tv-blue" bind:checked={values[x.key]} />
				{:else if x.type === 'int' || x.type === 'float'}
					<input
						type="number"
						step={x.step ?? (x.type === 'int' ? 1 : 0.1)}
						min={x.min}
						max={x.max}
						bind:value={values[x.key]}
						use:select_all
						class="w-28 rounded border border-tv-line-strong bg-black px-2 py-1 text-right text-tv-white outline-none focus:border-tv-blue"
					/>
				{:else if x.type === 'select'}
					<select bind:value={values[x.key]} class="w-28 rounded border border-tv-line-strong bg-black px-2 py-1 text-tv-white outline-none focus:border-tv-blue">
						{#each x.options || [] as o}<option value={o}>{o}</option>{/each}
					</select>
				{:else if x.type === 'color'}
					<span class="flex items-center gap-1">
						{#each PALETTE as c}
							<button class="h-5 w-5 rounded-sm ring-offset-1 ring-offset-tv-popup {String(values[x.key]).toUpperCase() === c ? 'ring-2 ring-tv-white' : ''}" style:background={c} aria-label={c} onclick={() => (values[x.key] = c)}></button>
						{/each}
						<input type="color" bind:value={values[x.key]} class="ml-1 h-6 w-7 cursor-pointer border-0 bg-transparent p-0" />
					</span>
				{/if}
			</div>
		{/each}
	</div>
	{#snippet footer()}
		<button class="rounded-md border border-tv-line-strong px-4 py-1.5 text-sm hover:bg-tv-hover-strong" onclick={on_close}>Cancel</button>
		<button class="rounded-md bg-tv-white px-4 py-1.5 text-sm font-medium text-black hover:bg-white" onclick={() => (on_save(clean_inputs(indicator.type, values)), on_close())}>Ok</button>
	{/snippet}
</Dialog>
