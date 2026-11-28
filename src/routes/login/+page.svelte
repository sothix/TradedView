<script>
	import { page } from '$app/state';
	import { enhance } from '$app/forms';

	/** @type {{ data: { has_password: boolean, may_set_first: boolean }, form: any }} */
	let { data, form } = $props();
	let busy = $state(false);
	const next = $derived(page.url.searchParams.get('next') || '');

	/** @type {import('@sveltejs/kit').SubmitFunction} */
	const submitting = () => {
		busy = true;
		return async ({ update }) => {
			await update({ reset: false });
			busy = false;
		};
	};
</script>

<svelte:head>
	<title>Sign in - TradedView</title>
</svelte:head>

<div class="flex h-full items-center justify-center bg-tv-bg px-4">
	<div class="w-full max-w-sm rounded-lg border border-tv-line bg-tv-popup p-7 shadow-2xl">
		<div class="mb-6 flex items-center gap-3">
			<svg viewBox="0 0 28 28" class="h-8 w-8" aria-hidden="true">
				<rect x="2" y="2" width="24" height="24" rx="6" fill="#2962ff" />
				<path d="M7 18l4.5-5 3.5 3 6-7" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
			</svg>
			<div>
				<div class="text-lg font-semibold text-tv-white">TradedView</div>
				<div class="text-xs text-tv-muted">
					{data.has_password ? 'Sign in to continue' : data.may_set_first ? 'Choose a password to start' : 'Not set up yet'}
				</div>
			</div>
		</div>

		{#if data.has_password}
			<form method="POST" action="?/login" use:enhance={submitting} class="space-y-4">
				<input type="hidden" name="next" value={next} />
				<label class="block">
					<span class="mb-1.5 block text-xs text-tv-muted">Password</span>
					<!-- svelte-ignore a11y_autofocus -->
					<input
						name="password"
						type="password"
						autocomplete="current-password"
						autofocus
						required
						class="w-full rounded-md border border-tv-line-strong bg-black px-3 py-2 text-tv-white outline-none focus:border-tv-blue"
					/>
				</label>
				{#if form?.error}<p class="text-sm text-tv-down">{form.error}</p>{/if}
				<button
					disabled={busy}
					class="w-full rounded-md bg-tv-blue py-2 font-medium text-white transition hover:bg-tv-blue-hover disabled:opacity-60"
				>
					{busy ? 'Signing in…' : 'Sign in'}
				</button>
			</form>
		{:else if data.may_set_first}
			<form method="POST" action="?/set_first" use:enhance={submitting} class="space-y-4">
				<label class="block">
					<span class="mb-1.5 block text-xs text-tv-muted">New password (10 characters or more)</span>
					<!-- svelte-ignore a11y_autofocus -->
					<input
						name="password"
						type="password"
						autocomplete="new-password"
						autofocus
						required
						class="w-full rounded-md border border-tv-line-strong bg-black px-3 py-2 text-tv-white outline-none focus:border-tv-blue"
					/>
				</label>
				<label class="block">
					<span class="mb-1.5 block text-xs text-tv-muted">The same again</span>
					<input
						name="again"
						type="password"
						autocomplete="new-password"
						required
						class="w-full rounded-md border border-tv-line-strong bg-black px-3 py-2 text-tv-white outline-none focus:border-tv-blue"
					/>
				</label>
				{#if form?.error}<p class="text-sm text-tv-down">{form.error}</p>{/if}
				<button
					disabled={busy}
					class="w-full rounded-md bg-tv-blue py-2 font-medium text-white transition hover:bg-tv-blue-hover disabled:opacity-60"
				>
					Set password and sign in
				</button>
			</form>
		{:else}
			<p class="text-sm leading-relaxed">
				No password has been set. On the server, in the app's folder, run
				<code class="rounded bg-black px-1.5 py-0.5 text-tv-white">npm run set-password</code>.
			</p>
		{/if}
	</div>
</div>
