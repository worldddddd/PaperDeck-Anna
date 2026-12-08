import puppeteer from 'puppeteer-core';
const out = process.argv[2];
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const p = await b.newPage();
p.on('pageerror', (e) => console.log('ERR', e.message));
await p.setViewport({ width: 1600, height: 900, deviceScaleFactor: 2 });
const jobs = [['hero', 'view=hero'], ['fonts', 'view=fonts'], ...['journal', 'night', 'swiss', 'mist', 'ink'].map((t) => [`gallery-${t}`, `view=grid&theme=${t}`])];
for (const [name, qs] of jobs) {
  await p.goto(`http://localhost:5191/?${qs}`, { waitUntil: 'networkidle0' });
  await p.waitForSelector('body[data-ready]', { timeout: 60000 });
  const el = await p.$('.canvas');
  await el.screenshot({ path: `${out}/${name}.jpg`, type: 'jpeg', quality: 88 });
  console.log(name);
}
await b.close();
