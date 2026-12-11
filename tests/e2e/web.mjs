// End-to-end test of the standalone web build, with OpenRouter replaced by canned answers (no cost).
// Usage: npm run build:web && node tests/e2e/web.mjs [outDir]
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';

const out = resolve(process.argv[2] || 'tmp/web');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// Served under a sub-path, like GitHub Pages.
const BASE = '/PaperDeck-Anna/';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.txt': 'text/plain' };
const server = createServer((q, r) => {
  const p = new URL(q.url, 'http://x').pathname;
  const f = p.startsWith(BASE) ? join('dist-web', p.slice(BASE.length) || 'index.html') : '';
  if (!f || !existsSync(f)) return r.writeHead(404).end();
  r.writeHead(200, { 'Content-Type': MIME[extname(f)] ?? 'application/octet-stream' }).end(readFileSync(f));
}).listen(0);
const URL_ = `http://localhost:${server.address().port}${BASE}`;

const browser = await puppeteer.launch({ executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: process.env.CI ? ['--no-sandbox'] : [] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const problems = [];
page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
page.on('console', (m) => ['error', 'warn'].includes(m.type()) && problems.push(`${m.type()}: ${m.text()}`));
page.on('dialog', (d) => d.accept());
const cdp = await page.createCDPSession();
await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: out });

/* ---- fake OpenRouter ---- */
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
const calls = [];
let outlineText = null; // overrides the canned outline
let fail = null; // (body) => {status, error} | null
const usage = { prompt_tokens: 100, completion_tokens: 50, cost: 0.0004 };
function answer(prompt) {
  if (/body slides/.test(prompt)) {
    const ids = [...prompt.matchAll(/^\[(s[\w.-]+)\]/gm)].map((m) => m[1]);
    return ids.slice(0, 3).map((s, i) => JSON.stringify({ t: `第 ${i + 1} 页`, l: 'bullets', p: ['要点'], s: [s], sec: 60 })).join('\n');
  }
  if (/"closing"|closing:/.test(prompt)) return JSON.stringify({ closing: ['结论一', '结论二'], discussion: ['讨论'], qa: [{ question: '问题', answerPoints: ['回答'] }], notes: '备注' });
  return JSON.stringify({ title: '新标题', content: { bullets: ['新的要点一', '新的要点二'] }, notes: '新备注', sources: [] });
}
await page.setRequestInterception(true);
page.on('request', (q) => {
  const custom = q.url().startsWith('https://api.example.test/v1/');
  if (!custom && !q.url().startsWith('https://openrouter.ai')) {
    if (!q.url().startsWith(URL_) && !/^(data|blob):/.test(q.url())) problems.push('unexpected request: ' + q.url());
    return q.continue();
  }
  if (q.method() === 'OPTIONS') return q.respond({ status: 204, headers: CORS });
  const json = (status, b) => q.respond({ status, headers: CORS, contentType: 'application/json', body: JSON.stringify(b) });
  calls.push({ url: q.url(), auth: q.headers().authorization, body: q.postData() && JSON.parse(q.postData()) });
  if (q.url().endsWith('/key')) return /good/.test(q.headers().authorization) ? json(200, { data: {} }) : json(401, { error: { message: 'no' } });
  const price = { prompt: '0.0000008', completion: '0.000004' };
  if (q.url().endsWith('/models')) return json(200, { data: custom ? [{ id: 'my-model' }, { id: 'my-embedding' }] : [{ id: 'google/gemini-3.8-flash', pricing: price, reasoning: { mandatory: true } }, { id: 'acme/tiny', pricing: price }, { id: 'acme/first', pricing: price }] });
  const b = JSON.parse(q.postData());
  const f = fail?.(b);
  if (f) return json(f.status, { error: { code: f.status, message: f.error } });
  const prompt = b.messages.at(-1).content;
  const text = outlineText != null && /body slides/.test(prompt) ? outlineText : answer(prompt);
  if (!b.stream) return json(200, { model: b.model, choices: [{ message: { content: text }, finish_reason: 'stop' }], usage });
  const sse = [...(text.match(/[\s\S]{1,20}/g) ?? []).map((t) => ({ choices: [{ delta: { content: t } }] })), { model: b.model, choices: [{ delta: {}, finish_reason: outlineText === '' ? 'length' : 'stop' }], usage }];
  q.respond({ status: 200, headers: CORS, contentType: 'text/event-stream', body: sse.map((x) => `data: ${JSON.stringify(x)}\n\n`).join('') + 'data: [DONE]\n\n' });
});

const state = () => page.evaluate(() => {
  const s = window.__paperdeck.getState();
  return { screen: s.screen, slides: s.deck?.slides, cost: s.deck?.usage.totalCu, cropping: s.cropping, generating: s.generating, figs: s.deck?.figures.filter((f) => f.image).length, toasts: s.toasts.map((t) => t.text), keyDialog: !!s.keyDialog };
});
const until = async (fn, what, ms = 60000) => {
  const end = Date.now() + ms;
  for (;;) {
    const s = await state();
    if (fn(s)) return s;
    if (Date.now() > end) throw new Error(`timeout: ${what}; toasts: ${s.toasts}`);
    await new Promise((r) => setTimeout(r, 100));
  }
};
const click = async (sel, text) => {
  await page.waitForFunction((s, t) => [...document.querySelectorAll(s)].some((b) => b.textContent.includes(t) && !b.disabled), { timeout: 20000 }, sel, text);
  await page.evaluate((s, t) => [...document.querySelectorAll(s)].find((b) => b.textContent.includes(t) && !b.disabled).click(), sel, text);
};
const shot = (n) => page.screenshot({ path: `${out}/${n}.png` });
const step = (t) => console.log('✓', t);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  await page.goto(URL_, { waitUntil: 'networkidle0' });
  await shot('1-home');

  /* example: everything but generation works without a key */
  await click('button', '查看生成好的案例');
  let s = await until((x) => x.screen === 'editor' && x.figs > 0 && !x.cropping, 'example opened');
  const n = s.slides.length;
  for (let i = 0; i < n; i++) {
    await page.evaluate((k) => document.querySelectorAll('.thumb')[k].click(), i);
    await pause(80);
    if (i === 0) await shot('2-example');
    await (await page.$('.stage')).screenshot({ path: `${out}/slide-${String(i + 1).padStart(2, '0')}.png` });
  }
  await page.evaluate(() => document.querySelectorAll('.thumb')[1].click());
  await click('.src-head', '查看原文');
  assert.ok((await page.$eval('.src-text', (e) => e.textContent)).length > 50, 'source text shown');
  assert.ok(await page.$('.src-text mark'), 'quote highlighted');
  for (const [kind, ext] of [['PowerPoint含', '.pptx'], ['不含备注', '.pptx'], ['演讲稿', '.docx']]) {
    const before = readdirSync(out).filter((f) => f.endsWith(ext)).length;
    await click('.export button', '导出');
    await click('.export-item', kind);
    for (let t = 0; readdirSync(out).filter((f) => f.endsWith(ext)).length === before; t++) {
      assert.ok(t < 100, `download ${kind}`);
      await pause(100);
    }
  }
  assert.equal(calls.length, 0, 'the example made no API call');
  step('example opens, shows sources and exports without a key');

  /* edits survive a reload */
  await page.evaluate(() => document.querySelectorAll('.thumb')[1].click());
  await pause(100);
  await page.evaluate(() => {
    const el = document.querySelector('.panel input.full');
    el.value = '我改过的标题';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await pause(2500);
  await page.reload({ waitUntil: 'networkidle0' });
  await click('button', '查看生成好的案例');
  s = await until((x) => x.screen === 'editor' && !x.cropping, 'example reopened');
  assert.equal(s.slides[1].title, '我改过的标题');
  await click('.example-note button', '恢复原样');
  s = await until((x) => x.slides?.[1].title !== '我改过的标题' && !x.cropping, 'example reset');
  step('edits persist; the example can be reset');

  /* key dialog */
  await page.evaluate(() => document.querySelectorAll('.thumb')[1].click());
  const oldTitle = s.slides[1].title;
  await click('.panel button', '重写');
  await page.waitForSelector('.key-dialog');
  await shot('3-key');
  await click('.key-dialog button', '取消');
  await pause(300);
  assert.equal((await state()).slides[1].title, oldTitle, 'cancel leaves the slide alone');
  await click('.panel button', '重写');
  await page.waitForSelector('.key-dialog');
  await page.type('.key-dialog input[type=password]', 'sk-or-wrong');
  await page.type('.model-id', 'acme/first');
  await click('.key-dialog button', '验证并保存');
  await page.waitForSelector('.key-dialog .alert.error');
  await page.$eval('.key-dialog input[type=password]', (e) => e.select());
  await page.type('.key-dialog input[type=password]', 'sk-or-good1234');
  await page.$eval('.model-id', (e) => e.select());
  await page.keyboard.press('Backspace');
  await click('.key-dialog button', '验证并保存');
  await page.waitForFunction(() => document.querySelector('.key-dialog .alert.error')?.textContent.includes('模型'));
  await click('.key-dialog button', '获取模型列表');
  await page.waitForFunction(() => document.querySelector('.key-dialog').textContent.includes('刷新模型列表'));
  await page.focus('.model-id');
  await page.waitForSelector('.model-option');
  assert.equal((await page.$$('.model-option')).length, 3);
  await shot('3-models');
  await page.type('.model-id', 'first');
  await pause(100);
  assert.equal((await page.$$('.model-option')).length, 1, 'typing filters the list');
  await page.keyboard.press('Escape');
  await pause(100);
  assert.ok(await page.$('.key-dialog'), 'Escape closes the list, not the dialog');
  assert.equal(await page.$('.model-option'), null);
  await page.keyboard.press('ArrowDown');
  await pause(100);
  await page.keyboard.press('Enter');
  await pause(100);
  assert.equal(await page.$eval('.model-id', (e) => e.value), 'acme/first');
  await click('.key-dialog button', '验证并保存');
  s = await until((x) => x.slides[1].title === '新标题', 'the rewrite continues after the key is saved');
  assert.equal(s.keyDialog, false);
  const stored = await page.evaluate(() => [JSON.stringify(sessionStorage).includes('good1234'), JSON.stringify(localStorage).includes('good1234')]);
  assert.deepEqual(stored, [true, false], 'key is session-only by default');
  step('key dialog: cancel, wrong key, right key resumes the action');

  /* own paper */
  await click('.brand', 'PaperDeck');
  await click('button', '用示例论文自己生成');
  await until((x) => x.screen === 'setup' && x.cropping === null && x.figs === undefined, 'parsed');
  await page.waitForFunction(() => !document.body.textContent.includes('正在截取论文原图'), { timeout: 60000 });
  await shot('4-setup');
  await click('button', '生成大纲');
  s = await until((x) => x.screen === 'outline' && x.slides?.length === 6, 'outline');
  await pause(300);
  await shot('5-outline');
  fail = () => ({ status: 402, error: 'Insufficient credits' });
  await click('.sticky-bar button', '生成 ');
  s = await until((x) => x.screen === 'editor' && !x.generating && x.toasts.some((t) => t.includes('额度不足')), 'out of credits');
  await shot('6-credits');
  fail = null;
  await click('.ed-bar button', '继续生成');
  s = await until((x) => !x.generating && x.slides.every((y) => y.status === 'ready'), 'resumed');
  assert.ok(s.cost > 0.001 && s.cost < 0.01, `cost ${s.cost}`);
  await pause(1500);
  await shot('7-done');
  await click('.brand', 'PaperDeck');
  await pause(300);
  await page.evaluate(() => document.querySelector('.recent').scrollIntoView());
  await shot('8-home-decks');
  step('own paper: out-of-credit pause, resume, cost in dollars');

  for (const c of calls) if (c.body) assert.deepEqual(c.body.reasoning, { enabled: false });

  /* separate API for the outline and the slides */
  await click('header button', 'API');
  await page.waitForSelector('.key-dialog');
  await click('.key-dialog .seg button', '分开填');
  assert.equal((await page.$$('.api-fields')).length, 2);
  await page.type('.api-fields:nth-of-type(1) input[type=password]', 'sk-or-good-outline');
  const type = async (sel, text) => {
    await page.$eval(sel, (e) => e.select());
    await page.type(sel, text);
  };
  await type('.api-fields:nth-of-type(1) .model-id', 'google/gemini-3.8-flash');
  await type('.api-fields:nth-of-type(2) .model-id', 'acme/nope');
  await click('.key-dialog button', '验证并保存');
  await page.waitForSelector('.key-dialog .alert.error');
  assert.match(await page.$eval('.key-dialog .alert.error', (e) => e.textContent), /正文：.*acme\/nope/);
  await pause(200);
  await shot('9-split');
  await page.$eval('.api-fields:nth-of-type(2) input.model-id', (e) => e.select());
  await page.type('.api-fields:nth-of-type(2) input.model-id', 'acme/tiny');
  await click('.key-dialog button', '验证并保存');
  await until((x) => !x.keyDialog, 'split settings saved');
  const from = calls.length;
  await click('button', '用示例论文自己生成');
  await until((x) => x.screen === 'setup' && x.cropping === null, 'parsed again');
  await page.waitForFunction(() => !document.body.textContent.includes('正在截取论文原图'), { timeout: 60000 });
  fail = (b) => (b.model.startsWith('google/') ? { status: 403, error: 'This model is not available in your region.' } : null);
  await click('button', '生成大纲');
  s = await until((x) => x.toasts.some((t) => t.includes('大纲的模型 google/gemini-3.8-flash')), 'a chosen model is not swapped');
  fail = null;
  await until((x) => x.screen === 'setup', 'back to setup');
  await click('button', '生成大纲');
  await until((x) => x.screen === 'outline' && x.slides?.length === 6, 'split outline');
  await click('.sticky-bar button', '生成 ');
  await until((x) => x.screen === 'editor' && !x.generating && x.slides.every((y) => y.status === 'ready'), 'split slides');
  for (const c of calls.slice(from)) {
    const outline = /body slides/.test(c.body.messages.at(-1).content);
    assert.equal(c.body.model, outline ? 'google/gemini-3.8-flash' : 'acme/tiny');
    assert.equal(c.auth, outline ? 'Bearer sk-or-good-outline' : 'Bearer sk-or-good1234');
    assert.deepEqual(c.body.reasoning, outline ? { effort: 'low' } : { enabled: false });
  }
  step('outline and slides can use their own key and model');

  /* any OpenAI-compatible address for the slides, OpenRouter kept for the outline */
  await click('header button', 'API');
  await page.waitForSelector('.key-dialog');
  const bodyFields = '.api-fields:nth-of-type(2) ';
  await page.type(bodyFields + 'input[inputmode=url]', 'api.example.test/v1');
  assert.ok(!(await page.$eval(bodyFields + 'input[type=password]', (e) => e.placeholder)).includes('1234'), 'the saved key is not offered to another address');
  const idField = bodyFields + 'input.model-id';
  await page.$eval(idField, (e) => e.select());
  await page.keyboard.press('Backspace');
  await page.type(bodyFields + 'input[type=password]', 'sk-custom');
  await click(bodyFields + 'button', '获取模型列表');
  await page.waitForFunction((x) => document.querySelector(x).textContent.includes('刷新模型列表'), {}, bodyFields);
  await page.focus(idField);
  await page.waitForSelector('.model-option');
  await shot('10-custom');
  const at = await page.$$('.model-option');
  assert.equal(at.length, 1, 'embedding model left out');
  await at[0].click();
  assert.equal(await page.$eval(idField, (e) => e.value), 'my-model', 'picked with the mouse');
  const from2 = calls.length;
  await click('.key-dialog button', '验证并保存');
  await until((x) => !x.keyDialog, 'custom address saved');
  await page.evaluate(() => document.querySelectorAll('.thumb')[1].click());
  await click('.panel button', '重写');
  await pause(300);
  await until((x) => x.slides.every((y) => y.status === 'ready'), 'rewritten by the custom API');
  const mine = calls.slice(from2).filter((c) => c.url.startsWith('https://api.example.test') && c.body);
  assert.ok(mine.length >= 2);
  for (const c of mine) {
    assert.equal(c.url, 'https://api.example.test/v1/chat/completions');
    assert.equal(c.auth, 'Bearer sk-custom');
    assert.equal(c.body.model, 'my-model');
    assert.ok(!('reasoning' in c.body));
  }
  assert.ok(calls.slice(from2).every((c) => c.url.startsWith('https://openrouter.ai') === (c.auth !== 'Bearer sk-custom')), 'each key only goes to its own address');
  await shot('11-custom-done');
  step('slides can use any OpenAI-compatible address');

  /* models that think too long, or ignore the one-object-per-line format */
  await page.evaluate(() => document.querySelector('.brand').click());
  await click('button', '用示例论文自己生成');
  await until((x) => x.screen === 'setup' && x.cropping === null, 'parsed for format tests');
  await page.waitForFunction(() => !document.body.textContent.includes('正在截取论文原图'), { timeout: 60000 });
  outlineText = '';
  await click('button', '生成大纲');
  await page.waitForFunction(() => document.querySelector('.setup .alert.error')?.textContent.includes('用完了输出额度'));
  await shot('12-outline-error');
  outlineText = JSON.stringify({ slides: [1, 2, 3].map((i) => ({ title: `页 ${i}`, layout: 'bullets', points: ['要点'], sections: ['s1'], seconds: 60 })) }, null, 2);
  await click('button', '生成大纲');
  s = await until((x) => x.screen === 'outline' && x.slides?.length === 6, 'outline in another format');
  assert.equal(s.slides[1].title, '页 1');
  step('outline failures are explained on the page; other JSON layouts are accepted');

  const real = problems.filter((p) => !/status of 40[123]|SDK connect|providers? error/.test(p));
  assert.deepEqual(real, [], 'no console errors');
  step('no console errors, no requests to other hosts');
} catch (e) {
  await shot('failed').catch(() => {});
  console.error(problems);
  throw e;
} finally {
  await browser.close();
  server.close();
}
