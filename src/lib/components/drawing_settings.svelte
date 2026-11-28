<script>
	/** A line's settings: colour, width, style, text (Bought / Sold...), extend (trend lines), its price / time. */
	import Dialog from '$lib/components/dialog.svelte';
	import { select_all } from '$lib/actions/select_all.js';

	/** @type {{ drawing: any, decimals: number, on_save: (d: any) => void, on_delete: () => void, on_close: () => void }} */
	let { drawing, decimals, on_save, on_delete, on_close } = $props();

	/** @type {any} */
	let d = $state({ style: {}, points: [] });
	$effect(() => {
		d = structuredClone($state.snapshot(drawing));
	});

	const PALETTE = ['#FFB74D', '#FFEB3B', '#2962FF', '#089981', '#F23645', '#9C27B0', '#00BCD4', '#E91E63', '#FFFFFF', '#787878'];
	/** @type {Record<string, string>} */
	const names = { trend_line: 'Trend line', horizontal_line: 'Horizontal line', vertical_line: 'Vertical line' };
</script>

<Dialog title={names[drawing.kind] || 'Line'} on_close={on_close}>
	<div class="space-y-4 text-sm">
		<div class="flex items-center justify-between">
			<span>Colour</span>
			<span class="flex items-center gap-1">
				{#each PALETTE as c}
					<button class="h-5 w-5 rounded-sm ring-offset-1 ring-offset-tv-popup {d.style.color === c ? 'ring-2 ring-tv-white' : ''}" style:background={c} aria-label={c} onclick={() => (d.style.color = c)}></button>
				{/each}
				<input type="color" bind:value={d.style.color} class="ml-1 h-6 w-7 cursor-pointer border-0 bg-transparent p-0" />
			</span>
		</div>
		<div class="flex items-center justify-between">
			<span>Width</span>
			<span class="flex gap-1">
				{#each [1, 2, 3, 4] as w}
					<button class="flex h-7 w-9 items-center justify-center rounded border {d.style.width === w ? 'border-tv-blue' : 'border-tv-line-strong'} hover:bg-tv-hover-strong" aria-label="Width {w}" onclick={() => (d.style.width = w)}>
						<span class="w-5 bg-tv-white" style:height="{w}px"></span>
					</button>
				{/each}
			</span>
		</div>
		<div class="flex items-center justify-between">
			<span>Style</span>
			<span class="flex gap-1">
				{#each [{ v: 0, l: 'Solid' }, { v: 2, l: 'Dashed' }, { v: 1, l: 'Dotted' }] as s}
					<button class="rounded border px-2.5 py-1 {d.style.line_style === s.v ? 'border-tv-blue text-tv-white' : 'border-tv-line-strong'} hover:bg-tv-hover-strong" onclick={() => (d.style.line_style = s.v)}>{s.l}</button>
				{/each}
			</span>
		</div>
		<label class="flex items-center justify-between gap-4">
			<span>Text</span>
			<input bind:value={d.style.text} maxlength="60" placeholder="e.g. Bought" class="w-48 rounded border border-tv-line-strong bg-black px-2 py-1 text-tv-white outline-none focus:border-tv-blue" />
		</label>
		{#if d.kind === 'horizontal_line'}
			<label class="flex items-center justify-between gap-4">
				<span>Price</span>
				<input type="number" step="any" bind:value={d.points[0].price} use:select_all class="w-48 rounded border border-tv-line-strong bg-black px-2 py-1 text-right text-tv-white outline-none focus:border-tv-blue" />
			</label>
		{/if}
		{#if d.kind === 'trend_line'}
			<div class="flex items-center justify-between">
				<span>Extend</span>
				<span class="flex gap-4">
					<label class="flex items-center gap-1.5"><input type="checkbox" class="accent-tv-blue" bind:checked={d.style.extend_left} /> Left</label>
					<label class="flex items-center gap-1.5"><input type="checkbox" class="accent-tv-blue" bind:checked={d.style.extend_right} /> Right</label>
				</span>
			</div>
			{#each d.points as p, i}
				<label class="flex items-center justify-between gap-4">
					<span>Price {i + 1}</span>
					<input type="number" step="any" bind:value={p.price} use:select_all class="w-48 rounded border border-tv-line-strong bg-black px-2 py-1 text-right text-tv-white outline-none focus:border-tv-blue" />
				</label>
			{/each}
		{/if}
		<p class="text-xs text-tv-muted">Prices to {decimals} decimals are shown on the chart.</p>
	</div>
	{#snippet footer()}
		<button class="mr-auto rounded-md px-3 py-1.5 text-sm text-tv-down hover:bg-tv-hover-strong" onclick={() => (on_delete(), on_close())}>Delete</button>
		<button class="rounded-md border border-tv-line-strong px-4 py-1.5 text-sm hover:bg-tv-hover-strong" onclick={on_close}>Cancel</button>
		<button
			class="rounded-md bg-tv-white px-4 py-1.5 text-sm font-medium text-black hover:bg-white"
			onclick={() => {
				d.points = d.points.map((/** @type {any} */ p) => ({ time: Number(p.time), price: Number(p.price) }));
				on_save($state.snapshot(d));
				on_close();
			}}>Ok</button
		>
	{/snippet}
</Dialog>
