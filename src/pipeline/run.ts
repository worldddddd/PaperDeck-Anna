import { DEFAULT_THEME } from '../layouts/model';
import { complete, stream, type LlmResult } from '../host/anna';
import { missingNumbers } from '../checks/numbers';
import { resolveSources } from '../checks/sources';
import {
  BODY_LAYOUTS,
  contentSchemas,
  LIMITS,
  type Deck,
  type Figure,
  type Language,
  type LayoutId,
  type PaperDigest,
  type Slide,
  type TalkType,
} from '../schema/deck';
import { NdjsonReader, parseJsonLoose, looseObjects } from './json';
import {
  bodySlideCount,
  layoutSpecFor,
  outlinePrompt,
  repairPrompt,
  slidePrompt,
  SYSTEM,
  wrapupPrompt,
  type SlideJob,
} from './prompts';

export const MAX_TOKENS = { outline: 2200, slide: 1100, wrapup: 1400, repair: 700 };
const FIGURE_LAYOUTS: LayoutId[] = ['figure', 'figure_bullets', 'table'];

export const uid = () => Math.random().toString(36).slice(2, 10);

export interface Settings {
  talkType: TalkType;
  minutes: number;
  language: Language;
  withQa: boolean;
  theme?: string;
  fonts?: { head?: string; body?: string };
}

const TALK_SUBTITLE: Record<Language, Record<TalkType, string>> = {
  zh: { group_meeting: '组会论文分享', own_work: '研究工作汇报', course: '课程论文展示' },
  en: { group_meeting: 'Paper reading group', own_work: 'Research presentation', course: 'Course presentation' },
};

export function newDeck(digest: PaperDigest, s: Settings, fileName: string): Deck {
  const now = new Date().toISOString();
  return {
    id: uid() + uid(),
    schemaVersion: 1,
    createdAt: now,
    updatedAt: now,
    meta: {
      title: digest.title,
      paperTitle: digest.title,
      authors: cleanAuthors(digest.authors ?? '', s.language),
      talkType: s.talkType,
      minutes: s.minutes,
      language: s.language,
      withQa: s.withQa,
      theme: s.theme ?? DEFAULT_THEME,
      ...(s.fonts && (s.fonts.head || s.fonts.body) ? { fonts: s.fonts } : {}),
    },
    source: { fileName, pageCount: digest.pageCount },
    figures: digest.figures.map((f) => ({ ...f })),
    slides: [],
    usage: { totalCu: 0, calls: [] },
  };
}

const CLOSING_TITLE: Record<Language, Record<TalkType, string>> = {
  zh: { group_meeting: '要点与讨论', own_work: '结论与下一步', course: '记住这几点' },
  en: { group_meeting: 'Takeaways and discussion', own_work: 'Conclusions and next steps', course: 'What to remember' },
};

/** PDF author lines carry affiliation marks (∗ † ‡ 1 2) and lose their commas; keep names only. */
export function cleanAuthors(raw: string, lang: Language): string {
  const names = raw
    .replace(/[∗*†‡§¶#⋆✝]+|\d+(?=\s|,|$)/g, ',')
    .split(/,|;|\band\b|\s{2,}/i)
    .map((x) => x.replace(/\s+/g, ' ').trim())
    .filter((x) => x.length > 1 && !/@|university|institute|inc\.|\blab\b/i.test(x));
  const uniq = [...new Set(names)];
  if (uniq.length > 4) return uniq.slice(0, 3).join(', ') + (lang === 'zh' ? ' 等' : ' et al.');
  return uniq.join(', ');
}

function titleSlide(deck: Deck): Slide {
  const lang = deck.meta.language;
  return {
    id: uid(),
    layout: 'title',
    title: deck.meta.paperTitle,
    content: { subtitle: TALK_SUBTITLE[lang][deck.meta.talkType], authors: deck.meta.authors ?? '', venue: '' },
    notes:
      lang === 'zh'
        ? `大家好，今天我分享的论文是《${deck.meta.paperTitle}》。`
        : `Hi everyone, today I will present the paper "${deck.meta.paperTitle}".`,
    seconds: 20,
    sources: [{ page: 1 }],
    status: 'ready',
  };
}

function tailSlides(deck: Deck): Slide[] {
  const lang = deck.meta.language;
  const out: Slide[] = [
    {
      id: uid(),
      layout: 'closing',
      title: CLOSING_TITLE[lang][deck.meta.talkType],
      content: null,
      notes: '',
      seconds: 40,
      sources: [],
      status: 'outline',
    },
  ];
  if (deck.meta.withQa)
    out.push({
      id: uid(),
      layout: 'qa',
      title: lang === 'zh' ? '备用页：可能的提问' : 'Backup: likely questions',
      content: null,
      notes: '',
      seconds: 0,
      sources: [],
      status: 'outline',
    });
  return out;
}

/* ------------------------------ outline ----------------------------- */

interface OutlineLine {
  t?: string;
  l?: string;
  p?: string[] | string;
  s?: string[] | string;
  f?: string;
  sec?: number;
}

function toOutlineSlide(line: OutlineLine, deck: Deck, digest: PaperDigest, usedFigs: Set<string>): Slide | null {
  // Models sometimes spell the short field names out.
  const l = line as OutlineLine & { title?: string; layout?: string; points?: string[]; sections?: string[]; figure?: string; seconds?: number };
  const o: OutlineLine = { t: l.t ?? l.title, l: l.l ?? l.layout, p: l.p ?? l.points, s: l.s ?? l.sections, f: l.f ?? l.figure, sec: l.sec ?? l.seconds };
  const title = String(o.t ?? '').trim();
  if (!title) return null;
  let layout = (BODY_LAYOUTS as string[]).includes(String(o.l)) ? (o.l as LayoutId) : 'bullets';
  // Divider slides only pay off in long talks; in a 5–15 minute talk they are dead air.
  if (layout === 'section' && deck.meta.minutes < 20) return null;
  const sectionIds = (Array.isArray(o.s) ? o.s : o.s ? [o.s] : []).map(String).filter((id) => digest.sections.some((s) => s.id === id));
  let figureId = o.f && deck.figures.some((f) => f.id === o.f) ? String(o.f) : undefined;
  if (figureId && usedFigs.has(figureId) && layout !== 'table') figureId = undefined;
  if (FIGURE_LAYOUTS.includes(layout) && !figureId) layout = 'bullets';
  if (layout === 'table' && figureId && !figureId.startsWith('tab')) layout = 'figure_bullets';
  if (figureId) usedFigs.add(figureId);
  const points = (Array.isArray(o.p) ? o.p : o.p ? [o.p] : []).map(String).slice(0, 4);
  return {
    id: uid(),
    layout,
    title: title.slice(0, 80),
    content: null,
    notes: '',
    seconds: Math.max(10, Math.min(240, Number(o.sec) || 60)),
    sources: sectionIds.map((id) => {
      const s = digest.sections.find((x) => x.id === id)!;
      return { page: s.page, section: s.number ?? s.title };
    }),
    status: 'outline',
    plan: { points, sectionIds, figureId },
  };
}

export async function generateOutline(
  deck: Deck,
  digest: PaperDigest,
  onProgress: (slides: Slide[]) => void,
): Promise<{ slides: Slide[]; result: LlmResult }> {
  const n = bodySlideCount(deck.meta.minutes);
  const prompt = outlinePrompt(digest, deck.meta.talkType, deck.meta.minutes, deck.meta.language, n);
  const reader = new NdjsonReader<OutlineLine>();
  const usedFigs = new Set<string>();
  const body: Slide[] = [];
  const head = titleSlide(deck);
  const tail = tailSlides(deck);
  const emit = () => onProgress([head, ...body, ...tail]);
  const result = await stream(
    'outline',
    { systemPrompt: SYSTEM, messages: [{ role: 'user', content: prompt }], maxTokens: MAX_TOKENS.outline, temperature: 0.5 },
    (_d, full) => {
      const got = reader.push(full);
      for (const o of got) {
        const s = toOutlineSlide(o, deck, digest, usedFigs);
        if (s) body.push(s);
      }
      if (got.length) emit();
    },
  );
  for (const o of reader.push(result.text, true)) {
    const s = toOutlineSlide(o, deck, digest, usedFigs);
    if (s) body.push(s);
  }
  // Not NDJSON (a single line can also hold a whole array): read the answer again as a whole.
  const all = looseObjects<OutlineLine>(result.text);
  if (all.length > body.length) {
    usedFigs.clear();
    const again = all.map((o) => toOutlineSlide(o, deck, digest, usedFigs)).filter((s) => !!s);
    if (again.length > body.length) body.splice(0, body.length, ...again);
  }
  if (!body.length) {
    const said = result.text.trim();
    if (result.stopReason === 'maxTokens') throw new Error('大纲生成失败：模型还没写出大纲就用完了输出额度，多半是思考太长。请换一个不思考或思考较少的模型。');
    if (!said) throw new Error('大纲生成失败：模型返回了空内容。请重试，或换一个模型。');
    throw new Error(`大纲生成失败：模型没有按要求的格式回答。请重试，或换一个模型。它的回答开头是：${said.slice(0, 80)}`);
  }
  normalizeTiming(body, deck.meta.minutes * 60 - head.seconds - tail[0].seconds);
  emit();
  return { slides: [head, ...body, ...tail], result };
}

/** Models rarely hit the time budget; scale planned seconds so the talk fits the requested length. */
export function normalizeTiming(body: Slide[], budget: number) {
  const sum = body.reduce((n, s) => n + s.seconds, 0);
  if (!sum || budget <= 0) return;
  const k = budget / sum;
  for (const s of body) s.seconds = Math.max(10, Math.round((s.seconds * k) / 5) * 5);
}

/* --------------------------- normalisation -------------------------- */

const corpusCache = new WeakMap<PaperDigest, string>();
function corpusOf(d: PaperDigest): string {
  let c = corpusCache.get(d);
  if (!c) {
    c = [d.title, d.abstract, ...d.sections.map((s) => s.text), ...d.figures.map((f) => `${f.caption}\n${f.rawText ?? ''}`)].join('\n');
    corpusCache.set(d, c);
  }
  return c;
}

export function slideText(slide: Pick<Slide, 'title' | 'content'>): string {
  const parts: string[] = [slide.title];
  const walk = (v: unknown) => {
    if (typeof v === 'string') parts.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => k !== 'figureId' && walk(x));
  };
  walk(slide.content);
  return parts.join('\n');
}

type AnyContent = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Validate + coerce model content for a layout. Returns null with an error message if unusable. */
export function normalizeContent(
  layout: LayoutId,
  raw: unknown,
  figures: Figure[],
  planFigure: string | undefined,
): { content?: AnyContent; layout: LayoutId; error?: string; warnings: string[] } {
  const warnings: string[] = [];
  let lay = layout;
  let c = (raw && typeof raw === 'object' ? { ...(raw as AnyContent) } : {}) as AnyContent;

  if (FIGURE_LAYOUTS.includes(lay) && lay !== 'table') {
    if (!figures.some((f) => f.id === c.figureId)) c.figureId = planFigure;
    if (!figures.some((f) => f.id === c.figureId)) {
      lay = 'bullets';
      c = { bullets: c.bullets ?? c.takeaways ?? [] };
    }
  }
  if (lay === 'figure' && !Array.isArray(c.takeaways) && Array.isArray(c.bullets)) c.takeaways = c.bullets;
  if (lay === 'figure_bullets' && !Array.isArray(c.bullets) && Array.isArray(c.takeaways)) c.bullets = c.takeaways;
  if (lay === 'table' && Array.isArray(c.rows)) {
    const cols = Array.isArray(c.columns) ? c.columns.length : 0;
    if (c.rows.length > LIMITS.tableRows) {
      c.rows = c.rows.slice(0, LIMITS.tableRows);
      warnings.push(`表格超过 ${LIMITS.tableRows} 行，已截断`);
    }
    if (cols > LIMITS.tableCols) {
      c.columns = c.columns.slice(0, LIMITS.tableCols);
      warnings.push(`表格超过 ${LIMITS.tableCols} 列，已截断`);
    }
    const w = Math.min(cols, LIMITS.tableCols);
    c.rows = c.rows.map((r: unknown[]) => {
      const row = (Array.isArray(r) ? r : [r]).map((x) => (x == null ? '' : String(x)));
      while (row.length < w) row.push('');
      return row.slice(0, w);
    });
    if (typeof c.highlightRow === 'number' && (c.highlightRow < 0 || c.highlightRow >= c.rows.length)) c.highlightRow = null;
  }
  const schema = contentSchemas[lay];
  const parsed = schema.safeParse(c);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { layout: lay, warnings, error: `${issue.path.join('.') || 'content'}: ${issue.message}` };
  }
  const content = parsed.data as AnyContent;
  const maxB = (LIMITS.maxBullets as Record<string, number>)[lay];
  for (const key of ['bullets', 'takeaways']) {
    if (maxB && Array.isArray(content[key]) && content[key].length > maxB) content[key] = content[key].slice(0, maxB);
  }
  return { content, layout: lay, warnings };
}

/* ------------------------------ slides ------------------------------ */

async function callJson(step: string, prompt: string, maxTokens: number, temperature: number, spec: string) {
  const r = await complete(step, { systemPrompt: SYSTEM, messages: [{ role: 'user', content: prompt }], maxTokens, temperature });
  let parsed = parseJsonLoose<AnyContent>(r.text);
  let cu = r.cu;
  if (!parsed.value) {
    const fix = await complete('repair', {
      systemPrompt: SYSTEM,
      messages: [{ role: 'user', content: repairPrompt(r.text, parsed.error ?? 'unparseable', spec) }],
      maxTokens: MAX_TOKENS.repair,
      temperature: 0,
    });
    cu += fix.cu;
    parsed = parseJsonLoose<AnyContent>(fix.text);
  }
  return { value: parsed.value, error: parsed.error, cu, raw: r.text, truncated: r.stopReason === 'maxTokens' };
}

/** Generate (or regenerate) one body slide. Mutates nothing; returns the new slide. */
export async function generateSlide(job: SlideJob): Promise<Slide> {
  const { deck, digest, slide } = job;
  const lang = deck.meta.language;
  if (slide.layout === 'section') {
    return {
      ...slide,
      content: { subtitle: (slide.plan?.points ?? []).slice(0, 1).join('') },
      notes: slide.notes || (lang === 'zh' ? `接下来我们进入「${slide.title}」部分。` : `Next, let's move on to ${slide.title}.`),
      status: 'ready',
      error: undefined,
    };
  }
  const fig = deck.figures.find((f) => f.id === (slide.plan?.figureId ?? (slide.content as AnyContent | null)?.figureId));
  const prompt = slidePrompt(job, fig);
  const spec = layoutSpecFor(slide.layout, lang, fig?.id ?? '');
  const res = await callJson(job.instruction ? 'slide_edit' : 'slide', prompt, MAX_TOKENS.slide, 0.3, spec);
  if (!res.value) return { ...slide, status: 'error', error: `模型返回的内容无法解析（${res.error}）` };

  let norm = normalizeContent(slide.layout, res.value.content, deck.figures, fig?.id);
  if (norm.error) {
    // One targeted repair: only the broken content + the error, low max tokens.
    const fix = await callJson('repair', repairPrompt(JSON.stringify(res.value.content ?? {}), norm.error, spec), MAX_TOKENS.repair, 0, spec);
    if (fix.value) norm = normalizeContent(slide.layout, fix.value.content ?? fix.value, deck.figures, fig?.id);
    if (norm.error || !norm.content) return { ...slide, status: 'error', error: `内容不符合版式要求（${norm.error}）` };
  }
  const title = String(res.value.title || slide.title).trim().slice(0, 80);
  const { refs, unverified } = resolveSources(res.value.sources, digest, slide.plan?.sectionIds ?? []);
  const warnings = [...norm.warnings];
  const miss = missingNumbers(slideText({ title, content: norm.content as never }), corpusOf(digest));
  if (miss.length) warnings.push(`原文中找不到这些数字：${miss.slice(0, 5).join('、')}，请核对`);
  if (unverified && !refs.some((r) => r.quote)) warnings.push('引文未能在原文中定位，仅保留章节出处');
  if (res.truncated) warnings.push('模型输出被截断，建议点「精简」');
  return {
    ...slide,
    layout: norm.layout,
    title,
    content: norm.content as Slide['content'],
    notes: String(res.value.notes ?? '').trim(),
    sources: refs,
    status: 'ready',
    warnings: warnings.length ? warnings : undefined,
    error: undefined,
  };
}

/** Closing takeaways + Q&A backup slide in one call. */
export async function generateWrapup(deck: Deck, digest: PaperDigest): Promise<Slide[]> {
  const qaSlide = deck.slides.find((s) => s.layout === 'qa');
  const k = qaSlide ? (deck.meta.minutes >= 15 ? 5 : 3) : 0;
  const spec = '{"closing":["…"],"discussion":["…"],"qa":[{"question":"…","answerPoints":["…"]}],"notes":"…"}';
  const res = await callJson('wrapup', wrapupPrompt(deck, digest, k), MAX_TOKENS.wrapup, 0.4, spec);
  const out: Slide[] = [];
  for (const s of deck.slides) {
    if (s.layout === 'closing') {
      const n = normalizeContent('closing', { takeaways: res.value?.closing, discussion: Array.isArray(res.value?.discussion) ? res.value.discussion : [] }, deck.figures, undefined);
      out.push(
        n.content
          ? { ...s, content: n.content as Slide['content'], notes: String(res.value?.notes ?? ''), status: 'ready', error: undefined }
          : { ...s, status: 'error', error: n.error ?? res.error ?? '生成失败' },
      );
    } else if (s.layout === 'qa') {
      const n = normalizeContent('qa', { items: res.value?.qa }, deck.figures, undefined);
      out.push(
        n.content
          ? {
              ...s,
              content: n.content as Slide['content'],
              notes: deck.meta.language === 'zh' ? '备用页：正式讲解时可以隐藏，被提问时再翻到这一页。' : 'Backup slide: keep hidden; jump here during Q&A.',
              status: 'ready',
              error: undefined,
            }
          : { ...s, status: 'error', error: n.error ?? res.error ?? '生成失败' },
      );
    } else out.push(s);
  }
  return out;
}

/** Simple promise pool. */
export async function pool<T>(items: T[], size: number, fn: (t: T) => Promise<void>, signal?: { cancelled: boolean }) {
  let i = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length && !signal?.cancelled) {
      const item = items[i++];
      await fn(item);
    }
  });
  await Promise.all(workers);
}
