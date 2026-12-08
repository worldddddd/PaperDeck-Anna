// End-to-end smoke test of the built bundle in mock mode (no Anna host → no CU).
// Usage: node tests/e2e/smoke.mjs [outDir]   (expects `vite preview` on :4173)
import puppeteer from 'puppeteer-core';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const out = resolve(process.argv[2] || 'tmp/shots');
mkdirSync(out, { recursive: true });
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--window-size=1440,900'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => m.type() === 'error' && errors.push('console: ' + m.text()));
const cdp = await page.createCDPSession();
await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: out });

const clickText = async (sel, text) => {
  await page.waitForFunction((s, t) => [...document.querySelectorAll(s)].some((b) => b.textContent.includes(t) && !b.disabled), { timeout: 60000 }, sel, text);
  await page.evaluate((s, t) => [...document.querySelectorAll(s)].find((b) => b.textContent.includes(t) && !b.disabled).click(), sel, text);
};

await page.goto('http://localhost:4173/', { waitUntil: 'networkidle0' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle0' });
await page.screenshot({ path: `${out}/1-home.png` });
await clickText('button', '用示例论文试试');
await page.waitForSelector('.paper-title', { timeout: 60000 });
await page.waitForFunction(() => !document.body.textContent.includes('正在截取论文原图'), { timeout: 120000 });
await page.screenshot({ path: `${out}/2-setup.png` });
await clickText('button', '生成大纲');
await page.waitForFunction(() => document.querySelector('.sticky-bar .btn.primary') && !document.querySelector('.sticky-bar .btn.primary').disabled, { timeout: 60000 });
await page.screenshot({ path: `${out}/3-outline.png`, fullPage: false });
await clickText('.sticky-bar button', '生成 ');
await page.waitForSelector('.editor', { timeout: 10000 });
await page.waitForFunction(() => !document.querySelector('.ed-bar .spinner'), { timeout: 120000 });
await new Promise((r) => setTimeout(r, 800));
await page.screenshot({ path: `${out}/4-editor.png` });
const n = await page.$$eval('.thumb', (t) => t.length);
for (let i = 0; i < n; i++) {
  await page.evaluate((i) => document.querySelectorAll('.thumb')[i].click(), i);
  await new Promise((r) => setTimeout(r, 120));
  const el = await page.$('.stage > .slide-frame');
  await el.screenshot({ path: `${out}/slide-${String(i + 1).padStart(2, '0')}.png` });
}
writeFileSync(`${out}/deck.json`, JSON.stringify(await page.evaluate(() => window.__paperdeck.getState().deck)));
// Three exports from the menu: pptx with notes, pptx without notes, speaker script.
for (const item of ['演示者视图', '不含备注', '演讲稿']) {
  const before = readdirSync(out).length;
  await clickText('.ed-bar button', '导出');
  await clickText('.export-item', item);
  for (let i = 0; i < 40 && readdirSync(out).length === before; i++) await new Promise((r) => setTimeout(r, 250));
  await new Promise((r) => setTimeout(r, 500));
}
console.log('slides:', n, '| files:', readdirSync(out).filter((f) => /\.(pptx|docx)$/.test(f)));
console.log('warnings:', await page.$$eval('.thumb .tw', (x) => x.map((e) => e.title)));
console.log(errors.length ? errors.join('\n') : 'no page errors');
await new Promise((r) => setTimeout(r, 3000));
await browser.close();
