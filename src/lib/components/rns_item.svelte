<script>
	/**
	 * One London announcement: Claude's rating (a dot - red high, orange medium, grey low; a ring: routine or not
	 * read), the headline (opens it on Investegate), Claude's summary cut to three lines - all of it, with the
	 * points, anything to do and the dates, when clicked. Used by the symbol's News card and the News tab.
	 */
	/** @type {{ a: any, read: any, top?: boolean, ticker?: string, claude_on?: boolean, reading?: boolean, on_read?: (a: any) => void, on_ticker?: () => void }} */
	let { a, read, top = false, ticker = '', claude_on = false, reading = false, on_read, on_ticker } = $props();

	let opened = $state(false);
	const DOT = /** @type {Record<string, string>} */ ({ high: '#F23645', medium: '#FF9800', low: '#787B86' });
	const short_day = (/** @type {number} */ t) =>
		new Date(t * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: new Date(t * 1000).getFullYear() === new Date().getFullYear() ? undefined : '2-digit', timeZone: 'Europe/London' });
	const date_long = (/** @type {string} */ d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
	const is_read = $derived(read?.status === 'read');
</script>

<div class="flex items-start gap-2 leading-5">
	{#if !top}<span class="tabular w-[46px] shrink-0 text-xs text-tv-muted">{short_day(a.time)}</span>{/if}
	<span
		class="mt-[7px] h-2 w-2 shrink-0 rounded-full"
		style:background={is_read && read.importance ? DOT[read.importance] : 'transparent'}
		style:border={is_read ? 'none' : '1px solid #434651'}
		title={is_read ? `Claude: ${read.importance}` : read?.status === 'routine' || a.routine ? 'routine' : 'not read'}
	></span>
	<div class="min-w-0 flex-1">
		{#if ticker}
			<button class="mr-1 rounded bg-tv-line-strong px-1 text-[11px] font-semibold text-tv-white hover:bg-tv-blue" title="Open its chart" onclick={() => on_ticker?.()}>{ticker}</button>
		{/if}
		<a href={a.url} target="_blank" rel="noopener noreferrer" class="hover:underline {top || read?.importance === 'high' ? 'text-tv-white' : a.kind === 'dividend' ? 'text-[#5B9CF6]' : a.routine ? 'text-tv-muted' : 'text-tv-text'}">{top ? `${a.provider} - ` : ''}{a.headline}</a>
		{#if is_read && read.summary}
			<button class="w-full text-left text-xs leading-[18px] text-tv-muted hover:text-tv-text {opened ? 'block' : 'line-clamp-3'}" title={opened ? 'Less' : 'More: the points, anything to do, the dates'} onclick={() => (opened = !opened)}>{read.summary}</button>
			{#if opened}
				<div class="mt-1 rounded bg-black/40 px-2 py-1.5 text-xs leading-[18px] text-tv-text">
					{#if read.points?.length}<ul class="list-disc pl-4">{#each read.points as p, k (k)}<li>{p}</li>{/each}</ul>{/if}
					{#if read.action}<p class="mt-1 text-[#FF9800]">To do: {read.action}</p>{/if}
					{#if read.dates?.length}<p class="mt-1 text-tv-muted">{read.dates.map((/** @type {any} */ d) => `${d.what}: ${date_long(d.date)}`).join(' · ')}</p>{/if}
				</div>
			{/if}
		{:else if read?.status === 'error'}
			<span class="block text-xs text-tv-down">{read.error}</span>
		{:else if !read && !a.routine && claude_on && on_read}
			<button class="text-xs text-[#B39DDB] hover:text-tv-white disabled:opacity-50" disabled={reading} onclick={() => on_read(a)}>{reading ? 'Claude is reading...' : 'Read with Claude'}</button>
		{/if}
	</div>
</div>
