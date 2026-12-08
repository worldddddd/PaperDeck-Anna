// Full run against the real LLM inside `anna-app dev` (costs CU — run sparingly).
// Usage: [MODEL=<model id>] node tests/e2e/real.mjs <outDir> [minutes] [language] [pdfPath]
import puppeteer from 'puppeteer-core';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const [outArg, minutes = '15', lang = 'zh', pdfPath] = process.argv.slice(2);
const out = resolve(outArg || 'tmp/real');
mkdirSync(out, { recursive: true });
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--window-size=1700,1100'] });
const p = await b.newPage();
await p.setViewport({ width: 1700, height: 1100 });
const logs = [];
p.on('console', (m) => logs.push(m.type() + ' ' + m.text()));
await p.goto('http://localhost:5180/', { waitUntil: 'networkidle0' });
const f = await (async () => { for (let i = 0; i < 40; i++) { const x = p.frames().find((x) => x.url().includes('/anna-apps/')); if (x) return x; await new Promise((r) => setTimeout(r, 500)); } })();
await f.waitForFunction(() => window.__paperdeck, { timeout: 30000 });
if (process.env.MODEL) await f.evaluate((m) => window.__paperdeck.preferModel(m), process.env.MODEL);
const clickText = async (sel, text, timeout = 120000) => {
  await f.waitForFunction((s, t) => [...document.querySelectorAll(s)].some((b) => b.textContent.includes(t) && !b.disabled), { timeout }, sel, text);
  await f.evaluate((s, t) => [...document.querySelectorAll(s)].find((b) => b.textContent.includes(t) && !b.disabled).click(), sel, text);
};
const t0 = Date.now();
const stamp = (s) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${s}`);
if (pdfPath) {
  const input = await f.$('input[type=file]');
  await input.uploadFile(resolve(pdfPath));
} else await clickText('button', '用示例论文试试');
await f.waitForSelector('.paper-title', { timeout: 60000 });
await f.waitForFunction(() => !document.body.textContent.includes('正在截取论文原图'), { timeout: 180000 });
stamp('parsed + cropped');
await f.evaluate((m, l) => {
  [...document.querySelectorAll('.seg button')].find((c) => c.textContent.trim() === String(m))?.click();
  [...document.querySelectorAll('.seg button')].find((c) => c.textContent.includes(l === 'zh' ? '中文' : 'English'))?.click();
}, minutes, lang);
await clickText('button', '生成大纲');
await f.waitForFunction(() => { const b = document.querySelector('.sticky-bar .btn.primary'); return b && !b.disabled; }, { timeout: 180000 });
stamp('outline done');
const frameEl = await p.$('iframe');
await (await frameEl.contentFrame()).evaluate(() => window.scrollTo(0, 0));
await p.screenshot({ path: `${out}/outline.png` });
await clickText('.sticky-bar button', '生成 ');
await f.waitForSelector('.editor', { timeout: 10000 });
await f.waitForFunction(() => !document.querySelector('.ed-bar .spinner'), { timeout: 600000 });
stamp('all slides done');
await new Promise((r) => setTimeout(r, 1500));
const deck = await f.evaluate(() => window.__paperdeck.getState().deck);
writeFileSync(`${out}/deck.json`, JSON.stringify(deck, null, 1));
const n = deck.slides.length;
for (let i = 0; i < n; i++) {
  await f.evaluate((i) => document.querySelectorAll('.thumb')[i].click(), i);
  await new Promise((r) => setTimeout(r, 150));
  const el = await f.$('.stage > .slide-frame');
  await el.screenshot({ path: `${out}/slide-${String(i + 1).padStart(2, '0')}.png` });
}
console.log('usage total CU:', deck.usage.totalCu.toFixed(3));
const by = {};
for (const c of deck.usage.calls) { by[c.step] ??= { n: 0, cu: 0, in: 0, out: 0 }; by[c.step].n++; by[c.step].cu += c.cu; by[c.step].in += c.inTok ?? 0; by[c.step].out += c.outTok ?? 0; }
console.log(JSON.stringify(by));
for (const [i, s] of deck.slides.entries()) console.log(`${i + 1}. [${s.layout}] ${s.status} ${s.title}${s.warnings ? ' ⚠ ' + s.warnings.join(' | ') : ''}${s.error ? ' ✗ ' + s.error : ''}`);
writeFileSync(`${out}/console.log`, logs.join('\n'));
await b.close();
