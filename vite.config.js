import tailwindcss from '@tailwindcss/vite';
import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [
		tailwindcss(),
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},

			// adapter-node: `npm run build` -> build/, run with `node build` (e.g. a systemd service -
			// README.md "Running it on a server")
			// SvelteKit's own CSRF check stays ON - its default, so nothing is set here (readme_ai.md rule 8): the
			// app has one address (ORIGIN on the server).
			adapter: adapter()
		})
	],
	server: {
		port: 5190,
		strictPort: true
	}
});
