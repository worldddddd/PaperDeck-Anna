import { defineConfig, type Plugin } from 'vite';
import preact from '@preact/preset-vite';

/**
 * Web build only: the page holds the visitor's API key, so nothing but our own scripts may
 * run and the key only goes where the visitor sends it. They may enter any API
 * address, so connect-src is open; script-src is what keeps foreign code out. (Anna sets its own CSP on its bundle.)
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data: blob:",
  "connect-src 'self' data: blob: https: http:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const webHtml: Plugin = {
  name: 'paperdeck-web-html',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler: (html) => ({
      html: html.replace('<title>PaperDeck</title>', '<title>PaperDeck：把论文 PDF 变成组会 PPT</title>'),
      tags: [
        { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' },
        { tag: 'meta', attrs: { name: 'referrer', content: 'no-referrer' }, injectTo: 'head' },
        { tag: 'meta', attrs: { name: 'description', content: '上传论文 PDF，生成带原图、出处和讲稿的可编辑 PowerPoint。' }, injectTo: 'head' },
      ],
    }),
  },
};

// Two targets from one source tree:
//   vite build             → bundle/    the Anna app. Served at /anna-apps/<slug>/<version>/, SDK loaded at runtime.
//   vite build --mode web  → dist-web/  the standalone site (any static host, any sub-path).
// Both need relative asset paths.
export default defineConfig(({ mode }) => {
  const web = mode === 'web';
  return {
    base: './',
    plugins: [preact(), ...(web ? [webHtml] : [])],
    define: { __WEB__: JSON.stringify(web) },
    build: {
      outDir: web ? 'dist-web' : 'bundle',
      emptyOutDir: true,
      target: 'es2022',
      assetsInlineLimit: 0,
      chunkSizeWarningLimit: 2000,
    },
    test: {
      environment: 'node',
      include: ['tests/**/*.test.ts'],
    },
  };
});
