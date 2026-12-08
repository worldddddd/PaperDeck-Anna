/**
 * Offline stand-in for the Anna host, used when the bundle is opened outside Anna
 * (vite dev server, plain browser). LLM answers are assembled from the prompt's own
 * source text — no model, no CU — so UI work never spends quota. Clearly labelled
 * "演示模式" in the UI.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function sentences(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?。！？])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 30 && s.length < 220);
}

function short(s: string, n: number) {
  const words = s.split(' ');
  return words.length > n ? words.slice(0, n).join(' ') + '…' : s;
}

function mockOutline(prompt: string): string {
  const n = Number(/exactly (\d+) body slides/.exec(prompt)?.[1] ?? 10);
  const secs = [...prompt.matchAll(/^\[(s[\w.-]+|p\d+)\] (.+?) \(p\.(\d+)\): (.*)$/gm)].map((m) => ({ id: m[1], title: m[2], text: m[4] }));
  const figs = [...prompt.matchAll(/^\[((?:fig|tab)\d+)\] p\.\d+ (.*)$/gm)].map((m) => ({ id: m[1], cap: m[2] }));
  const lines: string[] = [];
  const pool = ['bullets', 'figure_bullets', 'table', 'pipeline', 'two_column', 'metrics', 'figure', 'quote'];
  let fi = 0;
  for (let i = 0; i < n; i++) {
    const s = secs[Math.min(secs.length - 1, Math.floor((i / n) * secs.length))] ?? { id: 's1', title: 'Section', text: '' };
    let l = i === 0 ? 'bullets' : pool[i % pool.length];
    let f = '';
    if (l === 'figure_bullets' || l === 'figure') {
      const g = figs.slice(fi).find((x) => x.id.startsWith('fig')) ?? figs[fi];
      if (g) {
        f = g.id;
        fi = figs.indexOf(g) + 1;
      } else l = 'bullets';
    }
    if (l === 'table') {
      const t = figs.slice(fi).find((x) => x.id.startsWith('tab'));
      if (t) {
        f = t.id;
        fi = figs.indexOf(t) + 1;
      } else l = 'bullets';
    }
    lines.push(JSON.stringify({ t: s.title, l, p: [short(s.text, 10)], s: [s.id], f, sec: 60 }));
  }
  return lines.join('\n');
}

function mockSlide(prompt: string): string {
  const layout = /^Layout: (\w+)/m.exec(prompt)?.[1] ?? 'bullets';
  const title = /^Slide title \(you may tighten it\): (.*)$/m.exec(prompt)?.[1] ?? 'Slide';
  const fid = /^Figure: \[(\w+)\]/m.exec(prompt)?.[1] ?? '';
  const src = prompt.split('SOURCE TEXT:\n')[1] ?? '';
  const sid = /^\[([\w.-]+)\]/m.exec(src)?.[1] ?? 's1';
  const ss = sentences(src);
  const pick = (k: number, n = 14) => Array.from({ length: k }, (_, i) => short(ss[i] ?? `Point ${i + 1}`, n));
  const after = prompt.split(/Text inside this table[^\n]*\n/)[1] ?? '';
  const rawLines: string[] = [];
  for (const l of after.split('\n')) {
    if (!l.includes('|')) break;
    rawLines.push(l);
  }
  const rawTable = rawLines.join('\n');
  let content: any;
  switch (layout) {
    case 'figure':
      content = { figureId: fid, takeaways: pick(2) };
      break;
    case 'figure_bullets':
      content = { figureId: fid, bullets: pick(3, 12) };
      break;
    case 'two_column':
      content = { left: { heading: 'Baseline', bullets: pick(2, 9) }, right: { heading: 'This work', bullets: pick(3, 9).slice(1) } };
      break;
    case 'table': {
      const rows = rawTable
        .split('\n')
        .map((r) => r.split(/\s*\|\s*|\s+(?=[\d.]+(?:\s|$))/).filter(Boolean))
        .filter((r) => r.length > 1);
      const w = Math.min(5, Math.max(2, ...rows.map((r) => r.length)));
      const norm = rows.map((r) => [...r, ...Array(w).fill('')].slice(0, w));
      content = { columns: norm[0] ?? ['Model', 'Score'], rows: norm.slice(1, 6).length ? norm.slice(1, 6) : [['—', '—']], highlightRow: null, caption: '' };
      break;
    }
    case 'metrics': {
      const nums = [...src.matchAll(/(\d+(?:\.\d+)?\s?(?:%|B|T|×)?)/g)].map((m) => m[1]).filter((x) => x.length > 1).slice(0, 3);
      content = { items: (nums.length >= 2 ? nums : ['65B', '1.4T']).map((v, i) => ({ value: v, label: `Metric ${i + 1}` })) };
      break;
    }
    case 'pipeline':
      content = { steps: ['Input', 'Encode', 'Train', 'Evaluate'].map((name, i) => ({ name, desc: short(ss[i] ?? '', 7) })) };
      break;
    case 'quote':
      content = { text: short(ss[0] ?? 'Key claim.', 30), attribution: '§' + sid.replace(/^s/, '') };
      break;
    default:
      content = { bullets: pick(4) };
  }
  const quote = short((src.split('\n')[1] ?? '').split(' ').slice(0, 8).join(' '), 8).replace('…', '');
  return JSON.stringify({ title, content, notes: `（演示模式生成的备注）${ss.slice(0, 2).join(' ')}`, sources: [{ s: sid, q: quote }] });
}

function mockWrapup(prompt: string): string {
  const qa = /qa: (\d+) questions/.exec(prompt);
  const n = qa ? Number(qa[1]) : 0;
  const ss = sentences(prompt.split('TEXT:\n')[1] ?? '');
  return JSON.stringify({
    closing: [0, 1, 2].map((i) => short(ss[i] ?? 'Takeaway', 14)),
    qa: Array.from({ length: n }, (_, i) => ({ question: `Mock question ${i + 1}: what are the limitations?`, answerPoints: [short(ss[i + 3] ?? 'Answer', 10)] })),
    notes: '（演示模式）',
  });
}

function answer(args: any): string {
  const step = args?.metadata?.step;
  const prompt: string = args?.messages?.[args.messages.length - 1]?.content ?? '';
  if (step === 'outline') return mockOutline(prompt);
  if (step === 'wrapup') return mockWrapup(prompt);
  if (step === 'repair') return prompt.split('\n').slice(2).join('\n');
  return mockSlide(prompt);
}

function result(text: string) {
  return {
    role: 'assistant',
    content: { type: 'text', text },
    model: 'mock',
    stopReason: 'endTurn',
    usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
    _meta: { quotaConsumed: 0, provider: 'mock' },
  };
}

export function createMockRuntime() {
  const store = window.localStorage;
  const P = 'paperdeck-mock:';
  return {
    llm: {
      async complete(args: any) {
        await sleep(400 + Math.random() * 600);
        return result(answer(args));
      },
      stream(args: any) {
        const text = answer(args);
        return {
          async *[Symbol.asyncIterator]() {
            for (let i = 0; i < text.length; i += 24) {
              await sleep(25);
              yield { event: 'model_token', text: text.slice(i, i + 24) };
            }
            yield { event: 'complete', ...result(text) };
          },
        };
      },
      async catalog() {
        return { models: [{ modelName: 'mock', displayName: 'Mock (offline)' }], quota: { remainingCU: 1000 } };
      },
    },
    storage: {
      async get({ key }: any) {
        const v = store.getItem(P + key);
        return v == null ? { value: null, exists: false } : { value: JSON.parse(v), exists: true };
      },
      async set({ key, value }: any) {
        store.setItem(P + key, JSON.stringify(value));
        return { etag: '1' };
      },
      async delete({ key }: any) {
        store.removeItem(P + key);
        return { deleted: true };
      },
      async list({ prefix = '' }: any = {}) {
        const items = Object.keys(store)
          .filter((k) => k.startsWith(P + prefix))
          .map((k) => ({ key: k.slice(P.length) }));
        return { items, next_cursor: null };
      },
    },
    on() {},
  };
}
