import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// GitHub Pages cannot send security headers, so the demo page carries its own policy.
// connect-src 'none' also proves that typed text cannot leave the browser.
const demoPolicy = {
  name: 'demo-content-security-policy',
  transformIndexHtml: () => [
    {
      tag: 'meta',
      injectTo: /** @type {const} */ ('head-prepend'),
      attrs: {
        'http-equiv': 'Content-Security-Policy',
        content:
          "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self' data:; img-src 'self' data:; connect-src 'none'; base-uri 'none'; form-action 'none'",
      },
    },
  ],
};

export default defineConfig(({ mode }) => ({
  plugins: mode === 'demo' ? [react(), demoPolicy] : [react()],
  // Relative paths, because GitHub Pages serves the demo from a sub-folder
  base: mode === 'demo' ? './' : '/',
  build: { outDir: mode === 'demo' ? 'dist-demo' : 'dist' },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: false,
      },
      '/evidence': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: false,
      },
      '/health': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: false,
      },
    },
  },
}));
