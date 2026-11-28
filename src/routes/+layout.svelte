<script>
	import './layout.css';

	let { children } = $props();
</script>

<svelte:head>
	<title>TradedView</title>
</svelte:head>

{@render children()}
