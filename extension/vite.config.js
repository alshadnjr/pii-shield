import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));

// Two builds into one folder: the popup page, then the content script, which Chrome needs as one plain file
export default defineConfig(({ mode }) => ({
  root,
  base: './',
  plugins: [react()],
  publicDir: mode === 'content' ? false : 'public',
  build: {
    outDir: 'dist',
    emptyOutDir: mode !== 'content',
    // Vite's preload helper would add a fetch call, and this extension makes none
    modulePreload: false,
    rollupOptions:
      mode === 'content'
        ? { input: `${root}src/content.js`, output: { format: 'iife', entryFileNames: 'content.js' } }
        : { input: `${root}popup.html` },
  },
}));
