// Probe the dev harness: catalog + one tiny completion (records CU).
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const p = await b.newPage();
p.on('console', (m) => m.type() === 'error' && console.log('console', m.text()));
await p.goto('http://localhost:5180/', { waitUntil: 'networkidle0' });
await new Promise((r) => setTimeout(r, 3000));
console.log('frames:', p.frames().map((f) => f.url()));
const f = p.frames().find((x) => x.url().includes('/anna-apps/'));
await f.waitForFunction(() => window.__paperdeck, { timeout: 30000 });
console.log('mode:', await f.evaluate(() => window.__paperdeck.host().mode));
const cat = await f.evaluate(async () => JSON.stringify(await window.__paperdeck.host().rt.llm.catalog({})));
console.log('catalog:', cat.slice(0, 3000));
if (process.argv[2] === 'call') {
  const r = await f.evaluate(async () => JSON.stringify(await window.__paperdeck.host().rt.llm.complete({ messages: [{ role: 'user', content: 'Reply with the single word OK.' }], maxTokens: 20, temperature: 0 })));
  console.log('complete:', r);
}
await b.close();
