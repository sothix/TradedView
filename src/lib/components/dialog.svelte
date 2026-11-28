<script>
	/** A TradingView-style dialog: dark card, title, close cross; Esc and a click on the background close it. */
	import { backdrop } from '$lib/actions/backdrop.js';
	import Icon from '$lib/components/ui/icon.svelte';

	/** @type {{ title: string, width?: string, on_close: () => void, children: import('svelte').Snippet, footer?: import('svelte').Snippet }} */
	let { title, width = '440px', on_close, children, footer } = $props();
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && on_close()} />

<div class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-3" use:backdrop={on_close}>
	<div class="flex max-h-[85vh] w-full flex-col overflow-hidden rounded-lg border border-tv-line-strong bg-tv-popup shadow-2xl" style:max-width={width}>
		<div class="flex shrink-0 items-center justify-between border-b border-tv-line-strong px-5 py-3.5">
			<h2 class="text-[17px] font-semibold text-tv-white">{title}</h2>
			<button class="rounded p-1 text-tv-muted hover:bg-tv-hover-strong hover:text-tv-white" onclick={on_close} aria-label="Close"><Icon name="close" size={22} /></button>
		</div>
		<div class="min-h-0 overflow-y-auto px-5 py-4">
			{@render children()}
		</div>
		{#if footer}
			<div class="flex shrink-0 justify-end gap-2 border-t border-tv-line-strong px-5 py-3">
				{@render footer()}
			</div>
		{/if}
	</div>
</div>
