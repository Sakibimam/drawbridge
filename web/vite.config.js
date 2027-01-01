import { defineConfig } from 'vite';
import { schematic } from './schematic.js';

/** Puts the drawings into the page itself, so that they are there before any code runs. */
const drawings = {
  name: 'drawings',
  transformIndexHtml: (html) => html.replaceAll('<!-- drawing: schematic -->', schematic),
};

export default defineConfig({
  base: './',
  plugins: [drawings],
  server: { fs: { allow: ['..'] } },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
    rollupOptions: { input: ['index', 'proof', 'token'].map((name) => `${import.meta.dirname}/${name}.html`) },
  },
});
