import { formatRefs } from '../checks/sources';
import type { ContentOf, Deck, Figure, LayoutId, Slide } from '../schema/deck';
import { fitSize, wrapLines } from './fit';
import { fontFace, SLIDE_H, SLIDE_W, themeById, type El, type Para, type Rendered, type TextEl, type Theme } from './model';

/**
 * The 12 slide layouts. Each turns a Slide into positioned elements; the same
 * elements are drawn by the HTML preview (ui/SlideView.tsx) and the exporter (export/pptx.ts).
 *
 * Content geometry is shared by every theme (body box BX/BY/BW/BH); the theme's
 * style decides the chrome around it — kicker, title treatment, rules, footer —
 * and gives the cover and section pages their own compositions. Decoration lives
 * in the margins so it never collides with content.
 */

const BX = 0.7;
const BY = 1.75;
const BW = SLIDE_W - 1.4;
const BH = 5.05;
const HAIR = 0.014; // hairline thickness, inches

export const LAYOUT_NAMES: Record<LayoutId, string> = {
  title: '封面',
  section: '章节页',
  bullets: '要点',
  figure: '大图',
  figure_bullets: '左图右文',
  two_column: '双栏对比',
  table: '表格',
  metrics: '关键数字',
  pipeline: '流程',
  quote: '引用',
  qa: '追问备用',
  closing: '总结',
};

interface Ctx {
  deck: Deck;
  theme: Theme;
  zh: boolean;
  index: number;
  total: number;
  figure: (id: string | undefined) => Figure | undefined;
  overflow: boolean;
}

/** Fit width in Arial terms: wide Latin faces (Century Gothic, Georgia) get proportionally less room. */
function fitWidth(ctx: Ctx, paras: Para[], w: number, font: TextEl['font']) {
  const k = fontFace(ctx.theme, font, ctx.deck.meta.fonts).widthK;
  if (k === 1) return w;
  const all = paras.map((p) => p.text).join('');
  const latin = all.replace(/[⺀-鿿＀-￯\s]/g, '').length / Math.max(1, all.replace(/\s/g, '').length);
  return w / (1 + (k - 1) * latin);
}

function text(ctx: Ctx, x: number, y: number, w: number, h: number, paras: Para[], max: number, min: number, opts: Partial<TextEl> = {}): TextEl {
  const fit = fitSize(paras, fitWidth(ctx, paras, w, opts.font ?? 'body'), h, max, min, !!opts.bold);
  if (fit.overflow) ctx.overflow = true;
  return { t: 'text', x, y, w, h, paras, size: fit.size, color: ctx.theme.text, font: 'body', align: 'left', valign: 'top', ...opts };
}

/** Fixed-size label (kickers, counters, footers): never shrinks, never flags overflow. */
const label = (x: number, y: number, w: number, h: number, s: string, size: number, color: string, opts: Partial<TextEl> = {}): TextEl => ({
  t: 'text',
  x,
  y,
  w,
  h,
  paras: [{ text: s }],
  size,
  color,
  font: 'body',
  align: 'left',
  valign: 'middle',
  ...opts,
});

const hline = (theme: Theme, x: number, y: number, w: number, color = theme.line, h = HAIR): El => ({ t: 'rect', x, y, w, h, fill: color });
const vline = (theme: Theme, x: number, y: number, h: number): El => ({ t: 'rect', x, y, w: HAIR, h, fill: theme.line });
const rect = (x: number, y: number, w: number, h: number, fill: string, extra: Partial<Extract<El, { t: 'rect' }>> = {}): El => ({ t: 'rect', x, y, w, h, fill, ...extra });
const disc = (cx: number, cy: number, r: number, fill: string | undefined, extra: Partial<Extract<El, { t: 'rect' }>> = {}): El => ({
  t: 'rect',
  x: cx - r,
  y: cy - r,
  w: 2 * r,
  h: 2 * r,
  fill,
  ellipse: true,
  ...extra,
});

const pad2 = (n: number) => String(n).padStart(2, '0');

/* ------------------------------------------------------------- labels */

const TALK_LABEL = {
  zh: { group_meeting: '组会 · 论文精读', own_work: '成果汇报', course: '课程报告' },
  en: { group_meeting: 'Paper reading', own_work: 'Research talk', course: 'Course presentation' },
} as const;

function talkLabel(ctx: Ctx) {
  const m = ctx.deck.meta;
  const l = TALK_LABEL[ctx.zh ? 'zh' : 'en'][m.talkType] ?? '';
  return ctx.zh ? `${l} · ${m.minutes} 分钟` : `${l} · ${m.minutes} min`.toUpperCase();
}

/** Short name of the paper for running heads: the part before a colon, else the first words. */
function paperTag(ctx: Ctx) {
  const t = ctx.deck.meta.paperTitle.trim();
  const head = t.split(/[:：]/)[0].trim();
  if (head && head.length <= 32 && head !== t) return head;
  if (/[一-鿿]/.test(t)) return t.length > 18 ? t.slice(0, 17) + '…' : t;
  const words = t.split(/\s+/);
  return words.length > 5 ? words.slice(0, 5).join(' ') + '…' : t;
}

/** Kicker over a body slide's title: the section it belongs to, else the paper's short name. */
function kicker(ctx: Ctx) {
  const slides = ctx.deck.slides;
  for (let i = Math.min(ctx.index - 2, slides.length - 1); i >= 0; i--) {
    if (slides[i].layout === 'section') return slides[i].title;
  }
  return paperTag(ctx);
}

const caps = (ctx: Ctx, s: string) => (ctx.zh ? s : s.toUpperCase());

function sectionNo(ctx: Ctx) {
  return ctx.deck.slides.slice(0, ctx.index).filter((s) => s.layout === 'section').length || 1;
}

function yearOf(s: string | undefined) {
  return s?.match(/\b(19|20)\d{2}\b/)?.[0];
}

/* ------------------------------------------------------------- chrome */

const TITLE_OPTS = (ctx: Ctx): Partial<TextEl> => ({ font: 'head', bold: true, valign: 'bottom', role: 'title' });

function chrome(ctx: Ctx, slide: Slide): El[] {
  const { theme } = ctx;
  const k = caps(ctx, kicker(ctx));
  const refs = formatRefs(slide.sources);
  const counter = `${pad2(ctx.index)} / ${pad2(ctx.total)}`;
  switch (theme.style) {
    case 'night':
      return [
        disc(SLIDE_W - 0.55, 0.45, 0.06, theme.accent),
        disc(SLIDE_W - 0.55, 0.45, 0.32, undefined, { line: theme.accent2, lineW: 0.75 }),
        disc(BX + 0.05, 0.47, 0.05, theme.accent),
        label(BX + 0.22, 0.32, BW - 1.5, 0.3, k, 10, theme.accent, { font: 'mono', spacing: 1.5 }),
        text(ctx, BX, 0.62, BW - 0.6, 0.85, [{ text: slide.title }], 28, 19, TITLE_OPTS(ctx)),
        rect(BX, 1.55, 0.55, 0.045, theme.accent),
        hline(theme, BX, 6.95, BW),
        label(BX, 7.02, 5.5, 0.3, caps(ctx, paperTag(ctx)), 8.5, theme.muted, { font: 'mono', spacing: 1 }),
        ...(refs ? [label(6.3, 7.02, 5.0, 0.3, refs, 8.5, theme.muted, { font: 'mono', align: 'right', role: 'source' })] : []),
        label(11.43, 7.02, 1.2, 0.3, counter, 8.5, theme.text, { font: 'mono', align: 'right' }),
      ];
    case 'journal':
      return [
        rect(BX, 0.3, BW, 0.035, theme.text),
        label(BX, 0.4, BW - 2, 0.28, k, 9.5, theme.accent, { font: 'mono', spacing: 1.2 }),
        label(BX + BW - 2, 0.4, 2, 0.28, `No. ${pad2(ctx.index)}`, 11, theme.muted, { font: 'head', italic: true, align: 'right' }),
        text(ctx, BX, 0.72, BW, 0.78, [{ text: slide.title }], 30, 19, TITLE_OPTS(ctx)),
        hline(theme, BX, 1.58, BW),
        hline(theme, BX, 6.95, BW),
        label(BX, 7.02, 6.0, 0.3, paperTag(ctx), 10, theme.muted, { font: 'head', italic: true }),
        ...(refs ? [label(6.3, 7.02, 5.6, 0.3, refs, 8.5, theme.muted, { font: 'mono', align: 'right', role: 'source' })] : []),
        label(12.03, 7.02, 0.6, 0.3, String(ctx.index), 10, theme.text, { font: 'head', align: 'right' }),
      ];
    case 'swiss':
      return [
        rect(0, 0, 0.16, SLIDE_H, theme.accent),
        label(SLIDE_W - 2.75, 0.12, 2.1, 1.3, pad2(ctx.index), 64, theme.accent2, { font: 'display', align: 'right', bold: true }),
        rect(BX, 0.42, 0.13, 0.13, theme.accent),
        label(BX + 0.24, 0.33, BW - 3, 0.3, k, 10, theme.text, { bold: true, spacing: 1.2 }),
        text(ctx, BX, 0.65, BW - 2.3, 0.85, [{ text: slide.title }], 30, 19, TITLE_OPTS(ctx)),
        rect(BX, 1.56, BW, 0.035, theme.text),
        label(BX, 7.02, 6.0, 0.3, caps(ctx, paperTag(ctx)), 8.5, theme.text, { bold: true, spacing: 1 }),
        ...(refs ? [label(6.3, 7.02, 6.33, 0.3, refs, 8.5, theme.muted, { align: 'right', role: 'source' })] : []),
      ];
    case 'mist': {
      const kw = Math.min(BW - 3, 0.42 + k.length * (ctx.zh ? 0.15 : 0.085));
      return [
        disc(SLIDE_W - 0.4, -0.6, 2.2, theme.accentSoft),
        disc(SLIDE_W - 1.6, 0.9, 0.5, theme.accent2, { alpha: 0.85 }),
        rect(BX, 0.3, kw, 0.32, theme.panel, { radius: 0.16 }),
        label(BX, 0.3, kw, 0.32, k, 9.5, theme.accent, { font: 'mono', align: 'center', spacing: 0.8 }),
        text(ctx, BX, 0.7, BW - 2.4, 0.82, [{ text: slide.title }], 28, 19, TITLE_OPTS(ctx)),
        label(BX, 7.0, 6.0, 0.3, paperTag(ctx), 9, theme.muted),
        ...(refs ? [label(6.3, 7.0, 5.0, 0.3, refs, 9, theme.muted, { align: 'right', role: 'source' })] : []),
        rect(11.73, 7.0, 0.9, 0.3, theme.text, { radius: 0.15 }),
        label(11.73, 7.0, 0.9, 0.3, counter, 8.5, theme.bg, { font: 'mono', align: 'center' }),
      ];
    }
    default: {
      const short = ctx.deck.meta.paperTitle.length > 70 ? ctx.deck.meta.paperTitle.slice(0, 68) + '…' : ctx.deck.meta.paperTitle;
      return [
        text(ctx, BX, 0.45, BW, 1.0, [{ text: slide.title }], 28, 20, TITLE_OPTS(ctx)),
        hline(theme, BX, 1.55, BW),
        label(BX, 7.0, 6.0, 0.3, short, 9, theme.muted),
        ...(refs ? [label(6.9, 7.0, 5.1, 0.3, refs, 9, theme.muted, { align: 'right', role: 'source' })] : []),
        label(12.13, 7.0, 0.5, 0.3, String(ctx.index), 9, theme.muted, { align: 'right' }),
      ];
    }
  }
}

/** Card behind paper figures (they are white) on any non-white background. */
function needsCard(theme: Theme) {
  return theme.bg !== 'FFFFFF';
}

/** Fit an image of known aspect inside a box (contain), centred. */
function imageIn(ctx: Ctx, fig: Figure | undefined, x: number, y: number, w: number, h: number): El[] {
  const { theme } = ctx;
  if (!fig?.image || !fig.width || !fig.height) {
    return [{ t: 'placeholder', x, y, w, h, label: fig ? `${fig.label}（图片未截取，可在右侧「框选原图」）` : '未选择配图' }];
  }
  const card = needsCard(theme);
  const p = card ? 0.14 : 0;
  const r = fig.width / fig.height;
  let iw = w - 2 * p;
  let ih = iw / r;
  if (ih > h - 2 * p) {
    ih = h - 2 * p;
    iw = ih * r;
  }
  const ix = x + (w - iw) / 2;
  const iy = y + (h - ih) / 2;
  const els: El[] = [];
  if (card) els.push(rect(ix - p, iy - p, iw + 2 * p, ih + 2 * p, 'FFFFFF', { radius: theme.style === 'mist' ? 0.12 : 0.04, line: theme.dark ? undefined : theme.line, lineW: 0.75 }));
  els.push({ t: 'image', x: ix, y: iy, w: iw, h: ih, src: fig.image });
  return els;
}

/** Panel behind a step / card, drawn per style. */
function panel(ctx: Ctx, x: number, y: number, w: number, h: number): El[] {
  const { theme } = ctx;
  switch (theme.style) {
    case 'night':
      return [rect(x, y, w, h, theme.panel, { radius: 0.06 })];
    case 'swiss':
      return [rect(x, y, w, h, theme.panel), rect(x, y, w, 0.07, theme.accent)];
    case 'mist':
      return [rect(x, y, w, h, theme.panel, { radius: 0.14 })];
    case 'journal':
      return [rect(x, y, w, h, theme.panel), rect(x, y, w, 0.035, theme.text)];
    default:
      return [{ t: 'rect', x, y, w, h, line: theme.line, radius: 0.08 }];
  }
}

/** List items are fragments, not sentences: drop a trailing full stop. */
const item = (t: string) => t.replace(/\s*[。．.]$/, '');
const bullets = (items: string[], scale = 1): Para[] => items.map((t) => ({ text: item(t), bullet: true, scale }));

/* -------------------------------------------------------------- cover */

function cover(slide: Slide, c: ContentOf<'title'> | null, ctx: Ctx): El[] {
  const { theme } = ctx;
  const zh = ctx.zh;
  const els: El[] = [rect(0, 0, SLIDE_W, SLIDE_H, theme.bg)];
  const year = yearOf(c?.venue);
  const tag = paperTag(ctx);
  const mark = year ?? (tag.length <= 10 ? tag : undefined);
  switch (theme.style) {
    case 'night': {
      const cx = 10.9;
      const cy = 3.6;
      els.push(disc(cx, cy, 2.85, undefined, { line: theme.accent2, lineW: 0.75 }));
      els.push(disc(cx, cy, 2.0, undefined, { line: theme.accent2, lineW: 0.75 }));
      els.push(disc(cx, cy, 1.15, theme.accent, { alpha: 0.14 }));
      els.push(disc(cx, cy, 1.15, undefined, { line: theme.accent, lineW: 1 }));
      els.push(disc(cx + 2.0 * Math.cos(-0.7), cy + 2.0 * Math.sin(-0.7), 0.13, theme.accent));
      els.push(disc(cx + 2.85 * Math.cos(2.4), cy + 2.85 * Math.sin(2.4), 0.07, theme.text));
      if (mark) els.push(label(cx - 1.15, cy - 0.5, 2.3, 1.0, mark, mark.length > 6 ? 22 : 30, theme.accent, { font: 'display', bold: true, align: 'center' }));
      els.push(disc(0.98, 1.38, 0.05, theme.accent));
      els.push(label(1.15, 1.23, 7.5, 0.3, talkLabel(ctx), 11, theme.accent, { font: 'mono', spacing: 2 }));
      els.push(text(ctx, 0.9, 1.55, 7.6, 2.5, [{ text: slide.title }], 44, 24, { font: 'head', bold: true, valign: 'bottom', role: 'title' }));
      if (c?.subtitle) els.push(text(ctx, 0.9, 4.3, 7.6, 0.55, [{ text: c.subtitle }], 18, 12, { color: theme.muted }));
      els.push(rect(0.9, 5.05, 0.8, 0.05, theme.accent));
      const cols: [string, string, number][] = [];
      if (c?.authors) cols.push([zh ? '作者' : 'AUTHORS', c.authors, 4.6]);
      if (c?.venue) cols.push([zh ? '出处' : 'VENUE', c.venue, 2.8]);
      let x = 0.9;
      for (const [k, v, w] of cols) {
        els.push(label(x, 5.45, w, 0.28, k, 9, theme.muted, { font: 'mono', spacing: 1.5 }));
        els.push(text(ctx, x, 5.78, w, 0.85, [{ text: v }], 15, 10));
        x += w + 0.4;
      }
      return els;
    }
    case 'journal': {
      const bx = 8.95;
      els.push(rect(bx, 0, SLIDE_W - bx, SLIDE_H, theme.accent));
      els.push(rect(bx + 0.5, 0.75, SLIDE_W - bx - 1.0, 0.02, theme.onAccent));
      els.push(label(bx + 0.5, 0.85, SLIDE_W - bx - 1.0, 0.3, caps(ctx, TALK_LABEL[zh ? 'zh' : 'en'][ctx.deck.meta.talkType]), 9.5, theme.onAccent, { font: 'mono', spacing: 2 }));
      if (mark) els.push(text(ctx, bx + 0.45, 1.4, SLIDE_W - bx - 0.9, 2.0, [{ text: mark }], 88, 40, { font: 'head', italic: true, color: theme.onAccent }));
      if (c?.venue) els.push(text(ctx, bx + 0.5, 4.6, SLIDE_W - bx - 1.0, 1.6, [{ text: c.venue }], 26, 14, { font: 'head', color: theme.onAccent, valign: 'bottom' }));
      els.push(rect(bx + 0.5, 6.45, SLIDE_W - bx - 1.0, 0.02, theme.onAccent));
      els.push(label(bx + 0.5, 6.55, SLIDE_W - bx - 1.0, 0.3, zh ? `${ctx.deck.meta.minutes} 分钟` : `${ctx.deck.meta.minutes} minutes`, 11, theme.onAccent, { font: 'head', italic: true }));
      els.push(rect(0.9, 0.75, 7.4, 0.04, theme.text));
      els.push(label(0.9, 0.88, 7.4, 0.3, caps(ctx, paperTag(ctx)), 9.5, theme.accent, { font: 'mono', spacing: 1.5 }));
      els.push(text(ctx, 0.9, 1.35, 7.4, 3.05, [{ text: slide.title }], 42, 24, { font: 'head', bold: true, valign: 'bottom', role: 'title' }));
      els.push(hline(theme, 0.9, 4.65, 7.4));
      if (c?.subtitle) els.push(text(ctx, 0.9, 4.85, 7.4, 0.55, [{ text: c.subtitle }], 18, 12, { font: 'head', italic: true, color: theme.muted }));
      if (c?.authors) els.push(text(ctx, 0.9, 5.6, 7.4, 0.9, [{ text: c.authors }], 15, 10));
      return els;
    }
    case 'swiss': {
      els.push(rect(0.9, 0.82, 0.14, 0.14, theme.accent));
      els.push(label(1.15, 0.74, 9, 0.3, caps(ctx, talkLabel(ctx)), 11, theme.text, { bold: true, spacing: 1.5 }));
      els.push(text(ctx, 0.9, 1.15, 11.5, 2.6, [{ text: slide.title }], 46, 26, { font: 'head', bold: true, valign: 'bottom', role: 'title' }));
      if (c?.subtitle) els.push(text(ctx, 0.9, 4.0, 11.5, 0.6, [{ text: c.subtitle }], 18, 12, { color: theme.muted }));
      els.push(rect(0, 4.95, SLIDE_W, SLIDE_H - 4.95, theme.accent));
      if (mark) els.push(text(ctx, 6.4, 5.05, 6.4, 2.2, [{ text: mark }], 110, 48, { font: 'display', bold: true, align: 'right', valign: 'bottom', color: theme.onAccent }));
      const w = mark ? 5.8 : 11.5;
      if (c?.authors) els.push(text(ctx, 0.9, 5.35, w, 0.95, [{ text: c.authors }], 18, 11, { bold: true, color: theme.onAccent }));
      if (c?.venue) els.push(text(ctx, 0.9, 6.35, w, 0.5, [{ text: c.venue }], 14, 10, { color: theme.onAccent }));
      return els;
    }
    case 'mist': {
      els.push(disc(11.6, 1.2, 3.5, theme.accentSoft));
      els.push(disc(12.0, 5.6, 1.9, theme.accent2, { alpha: 0.8 }));
      els.push(disc(9.1, 4.6, 0.7, theme.accent, { alpha: 0.9 }));
      els.push(disc(-0.2, 7.3, 1.3, theme.accentSoft));
      const tl = talkLabel(ctx);
      const kw = 0.5 + tl.length * (zh ? 0.16 : 0.09);
      els.push(rect(0.9, 1.15, kw, 0.36, theme.panel, { radius: 0.18 }));
      els.push(label(0.9, 1.15, kw, 0.36, tl, 10, theme.accent, { font: 'mono', align: 'center', spacing: 1 }));
      els.push(text(ctx, 0.9, 1.7, 7.9, 2.55, [{ text: slide.title }], 44, 24, { font: 'head', bold: true, valign: 'bottom', role: 'title' }));
      if (c?.subtitle) els.push(text(ctx, 0.9, 4.45, 7.9, 0.55, [{ text: c.subtitle }], 18, 12, { color: theme.muted }));
      if (c?.authors) els.push(text(ctx, 0.9, 5.3, 7.9, 0.8, [{ text: c.authors }], 16, 10));
      if (c?.venue) els.push(text(ctx, 0.9, 6.15, 7.9, 0.45, [{ text: c.venue }], 13, 10, { color: theme.accent, bold: true }));
      return els;
    }
    default: {
      if (c?.subtitle) els.push(text(ctx, 1.0, 1.55, 11.3, 0.45, [{ text: c.subtitle }], 16, 12, { color: theme.muted }));
      els.push(text(ctx, 1.0, 2.05, 11.3, 2.25, [{ text: slide.title }], 40, 24, { font: 'head', bold: true, valign: 'bottom', role: 'title' }));
      els.push(hline(theme, 1.0, 4.55, 11.3));
      if (c?.authors) els.push(text(ctx, 1.0, 4.8, 11.3, 0.7, [{ text: c.authors }], 16, 11));
      if (c?.venue) els.push(text(ctx, 1.0, 5.55, 11.3, 0.45, [{ text: c.venue }], 14, 10, { color: theme.muted }));
      return els;
    }
  }
}

/* ------------------------------------------------------- section page */

function section(slide: Slide, c: ContentOf<'section'> | null, ctx: Ctx): El[] {
  const { theme } = ctx;
  const n = pad2(sectionNo(ctx));
  const sub = c?.subtitle;
  const tag = caps(ctx, paperTag(ctx));
  switch (theme.style) {
    case 'night':
      return [
        disc(11.4, 3.75, 2.6, undefined, { line: theme.accent2, lineW: 0.75 }),
        disc(11.4, 3.75, 1.5, undefined, { line: theme.accent2, lineW: 0.75 }),
        disc(11.4 + 2.6 * Math.cos(-2.3), 3.75 + 2.6 * Math.sin(-2.3), 0.12, theme.accent),
        label(0.9, 0.9, 8, 0.3, ctx.zh ? `第 ${sectionNo(ctx)} 部分` : `PART ${n}`, 11, theme.accent, { font: 'mono', spacing: 2 }),
        label(0.75, 1.15, 5, 2.4, n, 140, theme.accent, { font: 'display', bold: true, valign: 'bottom' }),
        text(ctx, 0.9, 3.8, 8.6, 1.4, [{ text: slide.title }], 40, 24, { font: 'head', bold: true, valign: 'top', role: 'title' }),
        ...(sub ? [text(ctx, 0.9, 5.2, 8.6, 0.9, [{ text: sub }], 18, 12, { color: theme.muted })] : []),
        label(BX, 7.02, 6, 0.3, tag, 8.5, theme.muted, { font: 'mono', spacing: 1 }),
      ];
    case 'journal':
      return [
        rect(0, 0, SLIDE_W, SLIDE_H, theme.accent),
        rect(0.9, 0.75, SLIDE_W - 1.8, 0.03, theme.onAccent),
        label(0.9, 0.85, 8, 0.3, ctx.zh ? `第 ${sectionNo(ctx)} 部分` : `PART ${n}`, 10, theme.onAccent, { font: 'mono', spacing: 2 }),
        label(0.8, 1.3, 5, 2.4, n, 130, theme.onAccent, { font: 'head', italic: true, valign: 'bottom' }),
        text(ctx, 0.9, 3.95, 11.5, 1.4, [{ text: slide.title }], 42, 24, { font: 'head', bold: true, color: theme.onAccent, role: 'title' }),
        ...(sub ? [text(ctx, 0.9, 5.4, 11.5, 0.9, [{ text: sub }], 18, 12, { font: 'head', italic: true, color: theme.onAccent })] : []),
        rect(0.9, 6.7, SLIDE_W - 1.8, 0.02, theme.onAccent),
      ];
    case 'swiss':
      return [
        rect(0, 0, SLIDE_W, SLIDE_H, theme.accent),
        label(5.4, 0.2, 7.4, 3.9, n, 230, theme.onAccent, { font: 'display', bold: true, align: 'right', valign: 'top' }),
        rect(0.9, 4.3, 1.2, 0.06, theme.onAccent),
        text(ctx, 0.9, 4.55, 11.5, 1.4, [{ text: slide.title }], 46, 24, { font: 'head', bold: true, color: theme.onAccent, role: 'title' }),
        ...(sub ? [text(ctx, 0.9, 6.0, 11.5, 0.8, [{ text: sub }], 18, 12, { color: theme.onAccent })] : []),
      ];
    case 'mist':
      return [
        disc(10.8, 3.75, 3.2, theme.accentSoft),
        disc(12.3, 1.4, 0.9, theme.accent2, { alpha: 0.85 }),
        label(8.3, 2.0, 5, 3.4, n, 170, theme.accent, { font: 'display', bold: true, align: 'center' }),
        label(0.9, 2.3, 6, 0.3, ctx.zh ? `第 ${sectionNo(ctx)} 部分` : `PART ${n}`, 11, theme.accent, { font: 'mono', spacing: 2 }),
        text(ctx, 0.9, 2.7, 7.4, 1.4, [{ text: slide.title }], 40, 24, { font: 'head', bold: true, valign: 'top', role: 'title' }),
        ...(sub ? [text(ctx, 0.9, 4.2, 7.4, 0.9, [{ text: sub }], 18, 12, { color: theme.muted })] : []),
      ];
    default:
      return [
        text(ctx, 1.0, 2.3, 11.3, 1.5, [{ text: slide.title }], 36, 24, { font: 'head', bold: true, valign: 'bottom', role: 'title' }),
        hline(theme, 1.0, 4.0, 2.0, theme.text),
        ...(sub ? [text(ctx, 1.0, 4.25, 11.3, 0.9, [{ text: sub }], 18, 12, { color: theme.muted })] : []),
        label(BX, 7.0, 6.0, 0.3, ctx.deck.meta.paperTitle.slice(0, 70), 9, theme.muted),
        label(12.13, 7.0, 0.5, 0.3, String(ctx.index), 9, theme.muted, { align: 'right' }),
      ];
  }
}

/* -------------------------------------------------------- body layouts */

type R = (slide: Slide, c: never, ctx: Ctx) => El[];

const LAYOUTS: Record<LayoutId, R> = {
  title: (slide, c: ContentOf<'title'>, ctx) => cover(slide, c, ctx),

  section: (slide, c: ContentOf<'section'>, ctx) => section(slide, c, ctx),

  bullets: (slide, c: ContentOf<'bullets'>, ctx) => [
    ...chrome(ctx, slide),
    text(ctx, BX, BY + 0.1, BW * 0.86, BH - 0.2, bullets(c?.bullets ?? []), 26, 14, { role: 'body' }),
  ],

  figure: (slide, c: ContentOf<'figure'>, ctx) => {
    const { theme } = ctx;
    const fig = ctx.figure(c?.figureId);
    const tk = c?.takeaways ?? [];
    const tkH = tk.length ? 0.45 + 0.42 * tk.length : 0;
    const els: El[] = [...chrome(ctx, slide), ...imageIn(ctx, fig, BX, BY, BW, BH - tkH)];
    if (tk.length) {
      const y = BY + BH - tkH + 0.15;
      els.push(hline(theme, BX, y, BW));
      if (theme.style !== 'quiet') els.push(rect(BX, y - 0.02, 0.55, 0.05, theme.accent));
      els.push(text(ctx, BX, y + 0.15, BW, tkH - 0.3, bullets(tk), 20, 12, { valign: 'top', role: 'body' }));
    }
    return els;
  },

  figure_bullets: (slide, c: ContentOf<'figure_bullets'>, ctx) => {
    const fig = ctx.figure(c?.figureId);
    const iw = 7.3;
    return [
      ...chrome(ctx, slide),
      ...imageIn(ctx, fig, BX, BY, iw, BH),
      text(ctx, BX + iw + 0.45, BY + 0.1, BW - iw - 0.45, BH - 0.2, bullets(c?.bullets ?? []), 22, 12, { role: 'body' }),
    ];
  },

  two_column: (slide, c: ContentOf<'two_column'>, ctx) => {
    const { theme } = ctx;
    const gap = 0.9;
    const w = (BW - gap) / 2;
    const els: El[] = chrome(ctx, slide);
    els.push(vline(theme, BX + w + gap / 2, BY + 0.1, BH - 0.3));
    [c?.left, c?.right].forEach((col, i) => {
      const x = BX + i * (w + gap);
      if (theme.style !== 'quiet') els.push(rect(x, BY + 0.08, 0.45, 0.05, i === 0 ? theme.muted : theme.accent));
      els.push(text(ctx, x, BY + 0.2, w, 0.7, [{ text: col?.heading ?? '' }], 22, 14, { bold: true, font: 'head', valign: 'middle', color: i === 1 && theme.style !== 'quiet' ? theme.accent : theme.text }));
      els.push(text(ctx, x, BY + 1.05, w, BH - 1.2, bullets(col?.bullets ?? []), 20, 11, { role: 'body' }));
    });
    return els;
  },

  table: (slide, c: ContentOf<'table'>, ctx) => {
    const els: El[] = chrome(ctx, slide);
    const columns = c?.columns ?? [];
    const rows = c?.rows ?? [];
    const capH = c?.caption ? 0.5 : 0;
    const availH = BH - capH - 0.1;
    const n = rows.length + 1;
    const colW = BW / Math.max(1, columns.length);
    // Usable width per cell: minus side padding, in Arial terms. The header and the highlighted row are bold.
    const cells = [columns, ...rows].flatMap((r, i) =>
      r.map((cell) => ({ text: String(cell), w: fitWidth(ctx, [{ text: String(cell) }], colW - 0.22, 'body'), bold: i === 0 || i - 1 === c?.highlightRow })),
    );
    // Largest font where every cell fits on ≤2 lines and the table fits the height.
    let size = 10;
    let rowH = 0.4;
    for (let s = 20; s >= 10; s--) {
      const lineH = (s * 1.25) / 72;
      const maxLines = Math.max(1, ...cells.map((c) => wrapLines(c.text, (c.w * 72) / s / 1.04 / (c.bold ? 1.08 : 1))));
      const rh = Math.min(2, maxLines) * lineH + 0.18;
      if (rh * n <= availH && maxLines <= 2) {
        size = s;
        rowH = rh;
        break;
      }
      size = s;
      rowH = rh;
    }
    if (rowH * n > availH) ctx.overflow = true;
    const tableH = Math.min(availH, rowH * n);
    els.push({ t: 'table', x: BX, y: BY + 0.05, w: BW, h: tableH, columns, rows, highlight: c?.highlightRow ?? null, size, rowH });
    if (c?.caption) els.push(text(ctx, BX, BY + 0.2 + tableH, BW, capH, [{ text: c.caption }], 14, 10, { color: ctx.theme.muted, italic: ctx.theme.serif }));
    return els;
  },

  metrics: (slide, c: ContentOf<'metrics'>, ctx) => {
    const { theme } = ctx;
    const items = c?.items ?? [];
    const n = Math.max(1, items.length);
    const quiet = theme.style === 'quiet';
    const carded = theme.style === 'night' || theme.style === 'mist' || theme.style === 'swiss';
    const gap = carded ? 0.35 : 0.5;
    const w = (BW - gap * (n - 1)) / n;
    const els: El[] = chrome(ctx, slide);
    const pad = carded ? 0.35 : 0;
    const vals = items.map((it) => [{ text: it.value }]);
    // Same value size on every column.
    const vSize = Math.min(...vals.map((p) => fitSize(p, fitWidth(ctx, p, w - 2 * pad - 0.1, quiet ? 'head' : 'display'), 1.3, 64, 24, true).size));
    const top = BY + (carded ? 0.6 : 1.1);
    items.forEach((it, i) => {
      const x = BX + i * (w + gap);
      if (carded) els.push(...panel(ctx, x, top - 0.1, w, 3.4));
      else {
        els.push(hline(theme, x, top, w, quiet ? theme.text : theme.line));
        if (!quiet) els.push(rect(x, top - 0.02, 0.6, 0.05, theme.accent));
      }
      els.push(label(x + pad, top + 0.25, w - 2 * pad, 0.3, pad2(i + 1), 10, theme.muted, { font: 'mono', spacing: 1 }));
      els.push({ t: 'text', x: x + pad, y: top + 0.6, w: w - 2 * pad, h: 1.3, paras: [{ text: it.value }], size: vSize, color: theme.accent, font: quiet ? 'head' : 'display', bold: true, valign: 'middle', align: 'left' });
      els.push(text(ctx, x + pad, top + 2.0, w - 2 * pad, 1.3, [{ text: it.label }], 18, 11, { color: theme.text }));
    });
    return els;
  },

  pipeline: (slide, c: ContentOf<'pipeline'>, ctx) => {
    const { theme } = ctx;
    const steps = c?.steps ?? [];
    const n = Math.max(1, steps.length);
    const gap = 0.55;
    const w = (BW - gap * (n - 1)) / n;
    const y = BY + 0.8;
    const h = 2.9;
    const quiet = theme.style === 'quiet';
    const els: El[] = chrome(ctx, slide);
    const nameSize = Math.min(...steps.map((s) => fitSize([{ text: s.name }], fitWidth(ctx, [{ text: s.name }], w - 0.44, 'head'), 0.7, 22, 12, true).size), 22);
    const descSize = Math.min(...steps.map((s) => fitSize([{ text: s.desc || ' ' }], fitWidth(ctx, [{ text: s.desc || ' ' }], w - 0.44, 'body'), h - 1.6, 16, 10).size), 16);
    steps.forEach((s, i) => {
      const x = BX + i * (w + gap);
      els.push(...panel(ctx, x, y, w, h));
      els.push(label(x + 0.22, y + 0.25, 1.2, 0.35, quiet ? String(i + 1) : pad2(i + 1), quiet ? 13 : 12, quiet ? theme.muted : theme.accent, { font: quiet ? 'body' : 'mono', bold: !quiet, spacing: quiet ? 0 : 1 }));
      els.push({ t: 'text', x: x + 0.22, y: y + 0.7, w: w - 0.44, h: 0.7, paras: [{ text: s.name }], size: nameSize, color: theme.text, font: 'head', bold: true, valign: 'top' });
      els.push({ t: 'text', x: x + 0.22, y: y + 1.45, w: w - 0.44, h: h - 1.6, paras: [{ text: s.desc }], size: descSize, color: theme.muted, font: 'body' });
      if (i < n - 1) els.push({ t: 'arrow', x1: x + w + 0.1, y1: y + h / 2, x2: x + w + gap - 0.1, y2: y + h / 2, color: quiet ? theme.muted : theme.accent });
    });
    return els;
  },

  quote: (slide, c: ContentOf<'quote'>, ctx) => {
    const { theme } = ctx;
    if (theme.style === 'quiet')
      return [
        ...chrome(ctx, slide),
        rect(BX, BY + 0.5, 0.04, 3.2, theme.text),
        text(ctx, BX + 0.5, BY + 0.5, BW - 1.5, 3.2, [{ text: c?.text ?? '' }], 32, 18, { valign: 'middle', font: 'head', role: 'body' }),
        ...(c?.attribution ? [text(ctx, BX + 0.5, BY + 3.95, BW - 1.5, 0.5, [{ text: c.attribution }], 16, 11, { color: theme.muted })] : []),
      ];
    return [
      ...chrome(ctx, slide),
      label(BX - 0.1, BY + 0.05, 1.6, 1.8, '“', 150, theme.accent, { font: 'serif', bold: true, valign: 'top' }),
      text(ctx, BX + 1.4, BY + 0.55, BW - 2.4, 3.1, [{ text: c?.text ?? '' }], 32, 18, { valign: 'middle', font: 'head', italic: theme.serif, role: 'body' }),
      ...(c?.attribution
        ? [rect(BX + 1.4, BY + 3.95, 0.45, 0.04, theme.accent), text(ctx, BX + 2.0, BY + 3.75, BW - 3, 0.45, [{ text: c.attribution }], 16, 11, { color: theme.muted, valign: 'middle' })]
        : []),
    ];
  },

  qa: (slide, c: ContentOf<'qa'>, ctx) => {
    const { theme } = ctx;
    const items = c?.items ?? [];
    const cols = items.length > 3 ? 2 : 1;
    const gap = 0.7;
    const w = (BW - gap * (cols - 1)) / cols;
    const per = Math.ceil(items.length / cols);
    const els: El[] = chrome(ctx, slide);
    const groups = Array.from({ length: cols }, (_, i) => items.slice(i * per, (i + 1) * per));
    const paraSets = groups.map((g) =>
      g.flatMap((it, k) => [
        { text: `Q${items.indexOf(it) + 1}  ${it.question}`, bold: true, gap: k === 0 ? 0 : 0.9 },
        ...it.answerPoints.map((a) => ({ text: item(a), bullet: true, scale: 0.88, color: theme.muted })),
      ]),
    );
    const size = Math.min(...paraSets.map((p) => fitSize(p, fitWidth(ctx, p, w, 'body'), BH - 0.1, 18, 10).size));
    paraSets.forEach((paras, i) => {
      const f = fitSize(paras, fitWidth(ctx, paras, w, 'body'), BH - 0.1, size, size);
      if (f.overflow) ctx.overflow = true;
      els.push({ t: 'text', x: BX + i * (w + gap), y: BY + 0.1, w, h: BH - 0.1, paras, size, color: theme.text, font: 'body', role: 'body' });
    });
    return els;
  },

  closing: (slide, c: ContentOf<'closing'>, ctx) => {
    const { theme } = ctx;
    const quiet = theme.style === 'quiet';
    const tk = c?.takeaways ?? [];
    const dsc = c?.discussion ?? [];
    const els: El[] = chrome(ctx, slide);
    const discH = dsc.length ? 0.6 + 0.55 * dsc.length : 0;
    const area = BH - discH - 0.2;
    const rowH = area / Math.max(3, tk.length);
    const numW = quiet ? 0.7 : 1.0;
    const size = Math.min(...tk.map((t) => fitSize([{ text: item(t) }], fitWidth(ctx, [{ text: item(t) }], BW - numW - 0.3, 'body'), rowH - 0.15, 24, 12).size), 24);
    tk.forEach((t, i) => {
      const y = BY + 0.05 + i * rowH;
      els.push({ t: 'text', x: BX, y, w: numW - 0.1, h: rowH - 0.1, paras: [{ text: quiet ? String(i + 1) : pad2(i + 1) }], size: quiet ? size : size * 1.15, color: theme.accent, font: quiet ? 'head' : 'display', bold: true, valign: 'top' });
      els.push({ t: 'text', x: BX + numW, y, w: BW - numW - 0.1, h: rowH - 0.1, paras: [{ text: item(t) }], size, color: theme.text, font: 'body', valign: 'top', role: 'body' });
    });
    if (dsc.length) {
      const y = BY + BH - discH;
      if (theme.style === 'night' || theme.style === 'mist') els.push(rect(BX - 0.15, y - 0.05, BW + 0.3, discH + 0.05, theme.style === 'night' ? theme.panel : theme.panel, { radius: 0.1 }));
      else els.push(hline(theme, BX, y, BW));
      els.push(label(BX, y + 0.12, BW, 0.4, ctx.zh ? '讨论' : 'FOR DISCUSSION', 12, quiet ? theme.muted : theme.accent, { font: quiet ? 'body' : 'mono', spacing: quiet ? 0 : 1.5 }));
      els.push(text(ctx, BX, y + 0.55, BW, discH - 0.6, bullets(dsc), 18, 11, { role: 'body' }));
    }
    return els;
  },
};

export function renderSlide(deck: Deck, slide: Slide, index: number): Rendered {
  const ctx: Ctx = {
    deck,
    theme: themeById(deck.meta.theme),
    zh: deck.meta.language === 'zh',
    index,
    total: deck.slides.length,
    figure: (id) => deck.figures.find((f) => f.id === id),
    overflow: false,
  };
  const fn = LAYOUTS[slide.layout] ?? LAYOUTS.bullets;
  const els = fn(slide, (slide.content ?? null) as never, ctx);
  for (const e of els) {
    if (e.t !== 'text') continue;
    const cjk = /[一-鿿]/.test(e.paras.map((p) => p.text).join(''));
    // CJK needs far less tracking than Latin caps.
    if (e.spacing && cjk) e.spacing = Math.min(e.spacing, 0.5);
    // Chinese has no italics: slanted CJK is a synthetic oblique. Kaiti plays that role.
    if (e.italic && cjk) {
      e.italic = false;
      e.font = 'kai';
    }
  }
  return { els, overflow: ctx.overflow };
}
