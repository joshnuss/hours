import adapter from '@sveltejs/adapter-node';
import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	ssr: { noExternal: ['@fontsource-variable/geist'] },
	// hooks.server.ts checks origins per route: OAuth token POSTs are cross-site forms.
	plugins: [tailwindcss(), sveltekit({ adapter: adapter(), csrf: { trustedOrigins: ['*'] } })]
});
