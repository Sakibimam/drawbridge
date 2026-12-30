import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: { fs: { allow: ['..'] } },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
    rollupOptions: { input: ['index', 'proof', 'token'].map((name) => `${import.meta.dirname}/${name}.html`) },
  },
});
