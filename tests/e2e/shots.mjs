// README screenshots of the app UI from the dev harness (no LLM calls).
// Needs `anna-app dev ... --port 5180` running and a LLaMA deck in storage.
// Slide showcase images are made separately by tests/e2e/showcase (see DEVELOPMENT.md).
import puppeteer from 'puppeteer-core';

const OUT = 'docs/img';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const p = await b.newPage();
await p.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1.5 });
await p.goto('http://localhost:5180/', { waitUntil: 'networkidle0' });
const f = await (async () => {
  for (let i = 0; i < 40; i++) {
    const x = p.frames().find((x) => x.url().includes('/anna-apps/'));
    if (x) return x;
    await wait(500);
  }
})();
await f.waitForFunction(() => window.__paperdeck, { timeout: 30000 });
await f.waitForSelector('.deck-open', { timeout: 20000 });
const iframe = await p.$('iframe');
const shot = async (name) => {
  await wait(400);
  await iframe.screenshot({ path: `${OUT}/${name}.jpg`, type: 'jpeg', quality: 90 });
  console.log(name);
};
const click = (sel, text) => f.evaluate((sel, text) => [...document.querySelectorAll(sel)].find((x) => !text || x.textContent.includes(text)).click(), sel, text);

await shot('ui-home');

await click('button', '用示例论文试试');
await f.waitForSelector('.setup .paper-title', { timeout: 30000 });
await wait(2500);
await shot('ui-setup');

await click('.brand');
await f.waitForSelector('.deck-open');
await click('.deck-open', 'LLaMA');
await f.waitForSelector('.editor', { timeout: 20000 });
// Screenshots use the default theme and fonts.
await click('.look-btn');
await wait(300);
await click('.theme-card', '期刊');
await shot('ui-appearance-theme');
await click('.look-head .seg button', '字体');
await shot('ui-appearance-font');
await click('.look-panel .icon-btn');
await f.evaluate(() => document.querySelectorAll('.thumb')[4].click());
await shot('ui-editor');
await click('.btn.primary', '导出');
await f.waitForSelector('.export-menu');
await shot('ui-export');
await f.evaluate(() => document.querySelector('.menu-scrim').click());

await click('.ed-bar button', '大纲');
await f.waitForSelector('.outline-head', { timeout: 10000 });
await shot('ui-outline');
await b.close();
