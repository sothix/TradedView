<script>
	/**
	 * Create / edit an alert, TradingView's dialog: the symbol, Crossing / Crossing Up / Down / Greater / Less,
	 * a value (or the line it was opened from), Only once / Once per bar / Once per minute, an end date, the
	 * message, and where it goes (the app always; e-mail and Telegram when they're on in Settings).
	 */
	import { onMount, untrack } from 'svelte';
	import Dialog from '$lib/components/dialog.svelte';
	import { get_json, post_json } from '$lib/client/api.js';
	import { select_all } from '$lib/actions/select_all.js';

	/** @type {{ start: any, on_close: () => void, on_saved: (a: any) => void }} */
	let { start, on_close, on_saved } = $props();

	const CONDITIONS = { crossing: 'Crossing', crossing_up: 'Crossing Up', crossing_down: 'Crossing Down', greater: 'Greater Than', less: 'Less Than' };
	const TRIGGERS = { once: 'Only once', once_per_bar: 'Once per bar (day)', once_per_minute: 'Once per minute' };

	// the dialog is made afresh each time it opens: what it was opened with is read once, on purpose
	const first = untrack(() => start);
	const edit = first.edit || null;
	const symbol = edit ? { id: edit.symbol_id, ticker: edit.ticker, tv_symbol: edit.tv_symbol } : first.symbol;
	const drawing = edit?.drawing_id ? { id: edit.drawing_id, kind: edit.drawing_kind } : first.drawing;
	const decimals = first.decimals ?? 2;
	const start_price = first.price || 0;

	let condition = $state(edit?.condition || 'crossing');
	let value = $state(edit ? edit.value : drawing?.kind === 'horizontal_line' ? drawing.points?.[0]?.price : Number(start_price.toFixed(decimals)));
	let on_line = $state(!!drawing && drawing.kind !== 'vertical_line' && (edit ? edit.kind === 'drawing' : drawing.kind === 'trend_line'));
	let trigger = $state(edit?.trigger || 'once');
	let expires = $state(edit?.expires_at ? new Date(edit.expires_at).toISOString().slice(0, 10) : '');
	let message = $state(edit?.message || '');
	let email = $state(edit ? !!edit.channels.email : false);
	let telegram = $state(edit ? !!edit.channels.telegram : false);
	/** @type {any} */
	let channels = $state(null);
	let error = $state('');
	let busy = $state(false);

	onMount(async () => {
		try {
			const r = await get_json('/api/alerts');
			channels = r.channels;
			if (!edit) {
				email = !!r.channels.defaults.email;
				telegram = !!r.channels.defaults.telegram;
			}
		} catch (/** @type {any} */ e) {
			error = e.message;
		}
	});

	const default_text = $derived(`${symbol.ticker} ${/** @type {any} */ (CONDITIONS)[condition]} ${on_line ? (drawing?.kind === 'trend_line' ? 'Trend Line' : 'Horizontal Line') : value ?? ''}`);

	async function save() {
		busy = true;
		error = '';
		try {
			const alert = {
				id: edit?.id,
				kind: on_line ? 'drawing' : 'price',
				drawing_id: on_line ? drawing.id : null,
				condition,
				value: on_line ? null : Number(value),
				trigger,
				expires_at: expires ? Date.parse(`${expires}T23:59:59`) : null,
				message: message.trim(),
				channels: { app: true, email, telegram }
			};
			const r = await post_json('/api/alerts', { action: 'save', symbol_id: symbol.id, alert });
			on_saved(r.alert);
			on_close();
		} catch (/** @type {any} */ e) {
			error = e.message;
		} finally {
			busy = false;
		}
	}
</script>

<Dialog title={edit ? `Edit alert on ${symbol.ticker}` : `Create alert on ${symbol.ticker}`} width="480px" {on_close}>
	<div class="space-y-4 text-sm">
		<div>
			<div class="mb-1.5 text-xs text-tv-muted">Condition</div>
			<div class="grid grid-cols-2 gap-2">
				<div class="rounded border border-tv-line-strong bg-black px-2 py-1.5 text-tv-white">{symbol.tv_symbol}</div>
				<select bind:value={condition} class="rounded border border-tv-line-strong bg-black px-2 py-1.5 text-tv-white outline-none focus:border-tv-blue">
					{#each Object.entries(CONDITIONS) as [k, v]}<option value={k}>{v}</option>{/each}
				</select>
			</div>
			<div class="mt-2 grid grid-cols-2 gap-2">
				{#if drawing && drawing.kind !== 'vertical_line'}
					<select bind:value={on_line} class="rounded border border-tv-line-strong bg-black px-2 py-1.5 text-tv-white outline-none focus:border-tv-blue">
						<option value={true}>{drawing.kind === 'trend_line' ? 'Trend line' : 'Horizontal line'}</option>
						<option value={false}>Value</option>
					</select>
				{:else}
					<div class="px-2 py-1.5 text-tv-muted">Value</div>
				{/if}
				{#if !on_line}
					<input type="number" step="any" bind:value use:select_all class="rounded border border-tv-line-strong bg-black px-2 py-1.5 text-right text-tv-white outline-none focus:border-tv-blue" />
				{:else}
					<div class="px-2 py-1.5 text-tv-muted">follows the line</div>
				{/if}
			</div>
		</div>
		<div class="grid grid-cols-2 gap-2">
			<label>
				<div class="mb-1.5 text-xs text-tv-muted">Trigger</div>
				<select bind:value={trigger} class="w-full rounded border border-tv-line-strong bg-black px-2 py-1.5 text-tv-white outline-none focus:border-tv-blue">
					{#each Object.entries(TRIGGERS) as [k, v]}<option value={k}>{v}</option>{/each}
				</select>
			</label>
			<label>
				<div class="mb-1.5 text-xs text-tv-muted">Expiration (empty = open-ended)</div>
				<input type="date" bind:value={expires} class="w-full rounded border border-tv-line-strong bg-black px-2 py-1 text-tv-white outline-none [color-scheme:dark] focus:border-tv-blue" />
			</label>
		</div>
		<label class="block">
			<div class="mb-1.5 text-xs text-tv-muted">Message</div>
			<textarea bind:value={message} rows="2" maxlength="300" placeholder={default_text} class="w-full resize-none rounded border border-tv-line-strong bg-black px-2 py-1.5 text-tv-white outline-none placeholder:text-tv-muted focus:border-tv-blue"></textarea>
		</label>
		<div>
			<div class="mb-1.5 text-xs text-tv-muted">Notifications</div>
			<div class="space-y-1.5">
				<label class="flex items-center gap-2"><input type="checkbox" checked disabled class="accent-tv-blue" /> In the app (pop-up, sound, browser notification)</label>
				<label class="flex items-center gap-2">
					<input type="checkbox" bind:checked={email} class="accent-tv-blue" /> E-mail
					{#if channels?.email.note}<span class="text-xs text-tv-orange">{channels.email.note}</span>{/if}
				</label>
				<label class="flex items-center gap-2">
					<input type="checkbox" bind:checked={telegram} class="accent-tv-blue" /> Telegram
					{#if channels?.telegram.note}<span class="text-xs text-tv-orange">{channels.telegram.note}</span>{/if}
				</label>
			</div>
		</div>
		{#if error}<p class="text-tv-down">{error}</p>{/if}
	</div>
	{#snippet footer()}
		<button class="rounded-md border border-tv-line-strong px-4 py-1.5 text-sm hover:bg-tv-hover-strong" onclick={on_close}>Cancel</button>
		<button class="rounded-md bg-tv-blue px-4 py-1.5 text-sm font-medium text-white hover:bg-tv-blue-hover disabled:opacity-60" disabled={busy} onclick={save}>{edit ? 'Save' : 'Create'}</button>
	{/snippet}
</Dialog>
