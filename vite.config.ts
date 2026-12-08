import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

// The bundle is served by Anna at /anna-apps/<slug>/<version>/, so every asset
// path must be relative. The SDK is loaded at runtime from the host origin.
export default defineConfig({
  base: './',
  plugins: [preact()],
  build: {
    outDir: 'bundle',
    emptyOutDir: true,
    target: 'es2022',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 2000,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
