// Render assets/icon.svg to the PNGs the store listing and favicon use, plus a size preview.
// Usage: node scripts/render-icon.mjs
import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';

const svg = readFileSync('assets/icon.svg', 'utf8');
const url = 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
const b = await puppeteer.launch({ executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const p = await b.newPage();
for (const size of [512, 64]) {
  await p.setViewport({ width: size, height: size });
  await p.setContent(`<style>html,body{margin:0;background:transparent}</style><img src="${url}" width="${size}" height="${size}">`);
  await p.screenshot({ path: `assets/icon-${size}.png`, omitBackground: true });
}
const sizes = [256, 128, 64, 48, 32, 20];
await p.setViewport({ width: 760, height: 560 });
const row = (bg) => `<div style="display:flex;gap:28px;align-items:flex-end;padding:28px;background:${bg}">${sizes.map((s) => `<img src="${url}" width="${s}" height="${s}">`).join('')}</div>`;
await p.setContent(`<body style="margin:0">${row('#ffffff')}${row('#1f2328')}</body>`);
await p.screenshot({ path: 'tmp/icon-preview.png' });
await b.close();
console.log('ok');
