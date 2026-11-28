<script>
	import { enhance } from '$app/forms';
	import Icon from '$lib/components/ui/icon.svelte';

	/** @type {{ data: any, form: any }} */
	let { data, form } = $props();

	const card = 'rounded-lg border border-tv-line-strong bg-tv-popup p-5';
	const input = 'w-full rounded border border-tv-line-strong bg-black px-2.5 py-1.5 text-tv-white outline-none focus:border-tv-blue';
	const button = 'rounded-md border border-tv-line-strong px-3.5 py-1.5 text-sm hover:bg-tv-hover-strong disabled:cursor-not-allowed disabled:opacity-40';
	const primary = 'rounded-md bg-tv-blue px-3.5 py-1.5 text-sm font-medium text-white hover:bg-tv-blue-hover disabled:cursor-not-allowed disabled:opacity-40';
	const ZONES = ['UTC', 'Europe/London', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Asia/Tokyo', 'Australia/Sydney', 'Australia/Brisbane'];

	/** @type {import('@sveltejs/kit').SubmitFunction} */
	const keep = () => async ({ update }) => update({ reset: false });
</script>

<svelte:head><title>Settings - TradedView</title></svelte:head>

<div class="h-full overflow-y-auto">
	<div class="mx-auto max-w-3xl px-4 py-6">
		<div class="mb-6 flex items-center justify-between">
			<a href="/" class="flex items-center gap-1 text-sm text-tv-text hover:text-tv-white"><Icon name="chevron_left" size={20} />Back to the chart</a>
			<h1 class="text-xl font-semibold text-tv-white">Settings</h1>
			<span class="w-28"></span>
		</div>

		{#if form?.error}<div class="mb-4 rounded-md border border-tv-down/40 bg-[#331f20] px-4 py-2 text-sm text-white">{form.error}</div>{/if}
		{#if form?.note}<div class="mb-4 rounded-md border border-tv-up/40 bg-[#082621] px-4 py-2 text-sm text-white">{form.note}</div>{/if}
		{#if data.gmail_result}<div class="mb-4 rounded-md border border-tv-line-strong bg-tv-popup px-4 py-2 text-sm">Gmail: {data.gmail_result}</div>{/if}

		<div class="space-y-5">
			<!-- alerts -->
			<section class={card}>
				<h2 class="mb-1 text-[15px] font-semibold text-tv-white">Alerts</h2>
				<p class="mb-4 text-sm text-tv-muted">Every alert shows in the app (a pop-up, a sound and the browser's notification). Each alert can also send an e-mail and a Telegram message - these are the ticks a new alert starts with.</p>
				<form method="POST" action="?/alerts" use:enhance={keep} class="space-y-3 text-sm">
					<label class="flex items-center gap-2"><input type="checkbox" name="email_enabled" checked={data.settings.email_enabled} class="accent-tv-blue" /> Send e-mail alerts</label>
					<label class="block">
						<span class="mb-1 block text-xs text-tv-muted">Send them to (empty = the connected Gmail address)</span>
						<input name="alert_email_to" type="email" value={data.settings.alert_email_to} class={input} />
					</label>
					<div class="flex gap-5">
						<label class="flex items-center gap-2"><input type="checkbox" name="default_email" checked={data.settings.alert_channels.email} class="accent-tv-blue" /> New alerts: e-mail</label>
						<label class="flex items-center gap-2"><input type="checkbox" name="default_telegram" checked={data.settings.alert_channels.telegram} class="accent-tv-blue" /> New alerts: Telegram</label>
					</div>
					<button class={primary}>Save</button>
					{#if form?.saved === 'alerts'}<span class="ml-2 text-tv-up">Saved</span>{/if}
				</form>
			</section>

			<!-- gmail -->
			<section class={card}>
				<h2 class="mb-1 text-[15px] font-semibold text-tv-white">E-mail (Gmail)</h2>
				<p class="mb-4 text-sm text-tv-muted">
					{#if data.gmail.connected}Connected as <span class="text-tv-white">{data.gmail.address || 'Gmail'}</span>.{:else}Not connected.{/if}
					It only asks Google to send. In the Google Cloud console make an OAuth client ("Web application") with this redirect address:
					<code class="block mt-1 rounded bg-black px-2 py-1 text-xs text-tv-white">{data.gmail.redirect_uri}</code>
				</p>
				<form method="POST" action="?/gmail_client" use:enhance={keep} class="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
					<label class="block"><span class="mb-1 block text-xs text-tv-muted">Client id</span><input name="client_id" class={input} autocomplete="off" /></label>
					<label class="block"><span class="mb-1 block text-xs text-tv-muted">Client secret {data.gmail.has_client ? '(set - empty keeps it)' : ''}</span><input name="client_secret" type="password" class={input} autocomplete="off" /></label>
					<div><button class={button}>Save client</button></div>
				</form>
				<div class="mt-3 flex flex-wrap gap-2">
					<form method="POST" action="?/gmail_connect"><button class={primary} disabled={!data.gmail.has_client}>{data.gmail.connected ? 'Reconnect Gmail' : 'Connect Gmail'}</button></form>
					{#if data.gmail.connected}
						<form method="POST" action="?/test_email" use:enhance={keep}><button class={button}>Send a test e-mail</button></form>
						<form method="POST" action="?/gmail_disconnect" use:enhance={keep}><button class="{button} text-tv-down">Disconnect</button></form>
					{/if}
				</div>
			</section>

			<!-- telegram -->
			<section class={card}>
				<h2 class="mb-1 text-[15px] font-semibold text-tv-white">Telegram <span class="ml-2 rounded px-1.5 py-0.5 text-xs {data.telegram.enabled ? 'bg-[#082621] text-tv-up' : 'bg-tv-line-strong text-tv-muted'}">{data.telegram.enabled ? 'on' : 'off'}</span></h2>
				<p class="mb-4 text-sm text-tv-muted">A bot made with BotFather. Nothing is sent while this is off. To find the chat id: send your bot any message in Telegram, then press Find chat id.</p>
				<form method="POST" action="?/telegram" use:enhance={keep} class="space-y-3 text-sm">
					<label class="block"><span class="mb-1 block text-xs text-tv-muted">Bot token {data.telegram.has_token ? '(set - empty keeps it)' : ''}</span><input name="token" type="password" class={input} autocomplete="off" placeholder="123456789:ABC..." /></label>
					<label class="block"><span class="mb-1 block text-xs text-tv-muted">Chat id</span><input name="chat_id" value={data.telegram.chat_id} class={input} autocomplete="off" /></label>
					<label class="flex items-center gap-2"><input type="checkbox" name="enabled" checked={data.telegram.enabled} class="accent-tv-blue" /> Send Telegram alerts</label>
					<div class="flex flex-wrap gap-2">
						<button class={primary}>Save</button>
						<button class={button} formaction="?/find_chat_id" disabled={!data.telegram.has_token}>Find chat id</button>
						<button class={button} formaction="?/test_telegram" disabled={!data.telegram.enabled}>Send a test</button>
					</div>
				</form>
			</section>

			<!-- Claude reads the London announcements -->
			<section class={card}>
				<h2 class="mb-1 text-[15px] font-semibold text-tv-white">Claude reads announcements <span class="ml-2 rounded px-1.5 py-0.5 text-xs {data.claude.enabled ? 'bg-[#082621] text-tv-up' : 'bg-tv-line-strong text-tv-muted'}">{data.claude.enabled ? 'on' : 'off'}</span></h2>
				<p class="mb-4 text-sm text-tv-muted">
					Claude ({data.claude.model}) reads the London announcements (RNS) of your holdings - and of any stock you tick in its News card - and rates each one; you are told only about the important ones, with its summary. Routine notices (holdings notifications, voting rights, own-share buys) are not sent. Only the announcement's public text goes to Anthropic. A key from console.anthropic.com (an API account, separate from a Claude subscription).
				</p>
				<form method="POST" action="?/claude" use:enhance={keep} class="space-y-3 text-sm">
					<label class="block"
						><span class="mb-1 block text-xs text-tv-muted">Anthropic API key {data.claude.has_key ? (data.claude.from_env ? '(from ANTHROPIC_API_KEY - one here replaces it)' : '(set - empty keeps it)') : ''}</span><input
							name="key"
							type="password"
							class={input}
							autocomplete="off"
							placeholder="sk-ant-..."
						/></label
					>
					<label class="flex items-center gap-2"><input type="checkbox" name="enabled" checked={data.claude.enabled} class="accent-tv-blue" /> Read announcements with Claude</label>
					<div class="flex flex-wrap items-center gap-2">
						<button class={primary}>Save</button>
						<button class={button} formaction="?/test_claude" disabled={!data.claude.has_key}>Test</button>
						<span class="text-xs text-tv-muted">This month: {data.claude.month.reads} read, about ${data.claude.month.cost.toFixed(2)}</span>
					</div>
					{#if data.claude.last_error}<p class="text-xs text-tv-down">{data.claude.last_error}</p>{/if}
				</form>
				<!-- results read for their figures (the Financials pages): only when asked - each one costs money -->
				{#if data.claude.enabled && data.figures?.todo > 0}
					<form method="POST" action="?/read_figures" use:enhance={keep} class="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-tv-line pt-3 text-sm">
						<span class="text-tv-text">Results from the last 12 months not read for their figures: {data.figures.todo} <span class="text-tv-muted">(about ${data.figures.cost.toFixed(2)})</span></span>
						<button class={button}>Read them</button>
					</form>
				{/if}
			</section>

			<!-- IBKR -->
			<section class={card}>
				<h2 class="mb-1 text-[15px] font-semibold text-tv-white">IB Gateway</h2>
				<p class="text-sm">
					<span class="inline-block h-2 w-2 rounded-full {data.ibkr.state === 'connected' ? 'bg-tv-up' : data.ibkr.state === 'connecting' ? 'bg-tv-orange' : 'bg-tv-faint'}"></span>
					{data.ibkr.enabled ? data.ibkr.state : 'switched off (IBKR_ENABLED=0)'} - {data.ibkr.host}:{data.ibkr.port}, client id {data.ibkr.client_id} (read-only)
				</p>
				{#if data.ibkr.error}<p class="mt-1 text-xs text-tv-muted">{data.ibkr.error}</p>{/if}
				<p class="mt-2 text-xs text-tv-muted">Set in the server's environment (IBKR_HOST, IBKR_PORT, IBKR_CLIENT_ID).</p>
			</section>

			<!-- symbols, time zone -->
			<section class={card}>
				<h2 class="mb-3 text-[15px] font-semibold text-tv-white">Symbols and time</h2>
				<p class="mb-3 text-sm">
					{data.symbols.ok || 0} symbols with prices{#if data.symbols.unmatched}, <span class="text-tv-orange">{data.symbols.unmatched} with no source</span>{/if}{#if data.symbols.needs_ibkr}, {data.symbols.needs_ibkr} bonds waiting for IBKR{/if}.
					<a href="/symbols" class="text-tv-blue hover:underline">Fix symbols…</a>
				</p>
				<p class="mb-3 text-sm">
					{#if data.backup}Last safe copy of the database: {new Date(data.backup.at).toLocaleString('en-AU', { timeZone: data.settings.time_zone })} {data.backup.ok ? `(${Math.round(data.backup.size / 1024)} KB)` : `- failed: ${data.backup.error}`}{:else}No safe copy of the database yet (one is made a minute after the app starts, then hourly).{/if}
				</p>
				<form method="POST" action="?/time_zone" use:enhance={keep} class="flex items-end gap-2 text-sm">
					<label class="block flex-1"><span class="mb-1 block text-xs text-tv-muted">Times are shown in</span>
						<select name="time_zone" class={input}>
							{#each ZONES.includes(data.settings.time_zone) ? ZONES : [data.settings.time_zone, ...ZONES] as z}<option value={z} selected={z === data.settings.time_zone}>{z}</option>{/each}
						</select>
					</label>
					<button class={button}>Save</button>
				</form>
			</section>

			<!-- password -->
			<section class={card}>
				<h2 class="mb-3 text-[15px] font-semibold text-tv-white">Password</h2>
				<form method="POST" action="?/password" use:enhance class="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
					<label class="block"><span class="mb-1 block text-xs text-tv-muted">Current</span><input name="current" type="password" autocomplete="current-password" class={input} /></label>
					<label class="block"><span class="mb-1 block text-xs text-tv-muted">New (10+ characters)</span><input name="password" type="password" autocomplete="new-password" class={input} /></label>
					<label class="block"><span class="mb-1 block text-xs text-tv-muted">New again</span><input name="again" type="password" autocomplete="new-password" class={input} /></label>
					<div><button class={button}>Change password</button></div>
				</form>
			</section>

			<!-- credits (Lightweight Charts' licence asks for its notice and a link; the chart shows no logo) -->
			<p class="px-1 text-xs text-tv-muted">
				Charts: TradingView Lightweight Charts™ Copyright (с) 2025 TradingView, Inc.
				<a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer" class="underline hover:text-tv-text">https://www.tradingview.com/</a>.
				TradedView is MIT-licensed and comes with no warranty.
			</p>
		</div>
	</div>
</div>
