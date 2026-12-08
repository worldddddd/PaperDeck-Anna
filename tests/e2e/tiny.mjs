import puppeteer from 'puppeteer-core';
const model = process.argv[2];
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const p = await b.newPage();
await p.goto('http://localhost:5180/', { waitUntil: 'networkidle0' });
const f = await (async () => { for (let i = 0; i < 30; i++) { const x = p.frames().find((x) => x.url().includes('/anna-apps/')); if (x) return x; await new Promise((r) => setTimeout(r, 500)); } })();
await f.waitForFunction(() => window.__paperdeck, { timeout: 30000 });
try {
  const r = await f.evaluate(async (model) => await window.__paperdeck.host().rt.llm.complete({ messages: [{ role: 'user', content: 'Reply with the single word OK.' }], maxTokens: 20, temperature: 0, thinking: false, modelPreferences: { hints: [{ name: model }] } }), model);
  console.log(JSON.stringify(r));
} catch (e) { console.log('ERR', e.message.slice(0, 400)); }
await b.close();
