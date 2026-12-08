import type { Figure, PaperDigest, Section } from '../schema/deck';

/**
 * Pure text-layout analysis: positioned text items → PaperDigest.
 * Runs on the output of pdf.js getTextContent (see extract.ts), costs 0 CU.
 * Coordinates are PDF points with the origin at the top-left (y grows down).
 */

export interface TextItem {
  str: string;
  x: number;
  y: number; // top of the glyph box
  w: number;
  h: number; // font size
  font: string;
}

export interface PageText {
  page: number; // 1-based
  width: number;
  height: number;
  items: TextItem[];
}

export type Column = 'left' | 'right' | 'full';

export interface Line {
  page: number;
  text: string;
  x0: number;
  x1: number;
  y: number;
  h: number;
  font: string; // dominant font
  col: Column;
}

/* ----------------------------- lines ------------------------------ */

function dominant<T>(entries: [T, number][]): T | undefined {
  const m = new Map<T, number>();
  for (const [k, n] of entries) m.set(k, (m.get(k) ?? 0) + n);
  let best: T | undefined;
  let bestN = -1;
  for (const [k, n] of m) if (n > bestN) [best, bestN] = [k, n];
  return best;
}

/** Decide whether a page is two-column and assign every item to a column. */
function assignColumns(page: PageText): Map<TextItem, Column> {
  const mid = page.width / 2;
  const res = new Map<TextItem, Column>();
  let left = 0,
    right = 0,
    cross = 0;
  for (const it of page.items) {
    const n = it.str.length;
    if (it.x < mid - 8 && it.x + it.w > mid + 8) cross += n;
    else if (it.x + it.w / 2 < mid) left += n;
    else right += n;
  }
  const twoCol = right > 0.25 * (left + right + cross) && left > 0.25 * (left + right + cross) && cross < 0.35 * (left + right + cross);
  for (const it of page.items) {
    if (!twoCol) res.set(it, 'full');
    else if (it.x < mid - 8 && it.x + it.w > mid + 8) res.set(it, 'full');
    else res.set(it, it.x + it.w / 2 < mid ? 'left' : 'right');
  }
  return res;
}

export function buildLines(page: PageText): Line[] {
  const cols = assignColumns(page);
  const items = page.items.filter((i) => i.str.trim() !== '' || i.w > 0);
  const groups: Record<Column, TextItem[]> = { left: [], right: [], full: [] };
  for (const it of items) groups[cols.get(it)!].push(it);

  const lines: Line[] = [];
  for (const col of ['full', 'left', 'right'] as Column[]) {
    const arr = groups[col].sort((a, b) => a.y - b.y || a.x - b.x);
    const rows: TextItem[][] = [];
    for (const it of arr) {
      const row = rows.find((r) => {
        const ref = r[0];
        return Math.abs(ref.y + ref.h / 2 - (it.y + it.h / 2)) < Math.max(ref.h, it.h) * 0.45;
      });
      if (row) row.push(it);
      else rows.push([it]);
    }
    // Split rows at large horizontal gaps (wrap-figures put a caption next to body text on the same baseline).
    const segments: TextItem[][] = [];
    for (const row of rows) {
      row.sort((a, b) => a.x - b.x);
      let seg: TextItem[] = [];
      let end = -Infinity;
      for (const it of row) {
        const segText = seg.map((s) => s.str).join('').trim();
        const isNumberLabel = /^([1-9]\d?(\.\d{1,2}){0,2}|[A-H](\.\d{1,2})?)\.?$/.test(segText);
        if (seg.length && it.str.trim() && !isNumberLabel && it.x - end > Math.max(it.h * 0.8, 6)) {
          segments.push(seg);
          seg = [];
        }
        seg.push(it);
        if (it.str.trim()) end = Math.max(end, it.x + it.w);
      }
      if (seg.length) segments.push(seg);
    }
    for (const row of segments) {
      let text = '';
      let lastEnd = -Infinity;
      for (const it of row) {
        if (text && it.x - lastEnd > it.h * 0.15 && !text.endsWith(' ') && !it.str.startsWith(' ')) text += ' ';
        text += it.str;
        lastEnd = Math.max(lastEnd, it.x + it.w);
      }
      text = text.replace(/\s+/g, ' ').trim();
      if (!text) continue;
      const nonEmpty = row.filter((i) => i.str.trim());
      lines.push({
        page: page.page,
        text,
        x0: Math.min(...row.map((i) => i.x)),
        x1: Math.max(...row.map((i) => i.x + i.w)),
        y: Math.min(...nonEmpty.map((i) => i.y)),
        h: dominant(nonEmpty.map((i) => [Math.round(i.h * 2) / 2, i.str.length] as [number, number])) ?? row[0].h,
        font: dominant(nonEmpty.map((i) => [i.font, i.str.length] as [string, number])) ?? row[0].font,
        col,
      });
    }
  }
  // Reading order: full-width lines above the columns, left column, right column, full-width below.
  const colLines = lines.filter((l) => l.col !== 'full');
  const firstColY = colLines.length ? Math.min(...colLines.map((l) => l.y)) : Infinity;
  const rank = (l: Line) => (l.col === 'full' ? (l.y < firstColY ? 0 : 3) : l.col === 'left' ? 1 : 2);
  return lines.sort((a, b) => rank(a) - rank(b) || a.y - b.y || a.x0 - b.x0);
}

/* --------------------------- structure ---------------------------- */

const HEADING_RE = /^((?:[1-9]\d?)(?:\.\d{1,2}){0,2})\.?\s+([A-Z][^.!?]{1,70})$/;
const NAMED_HEADINGS =
  /^(abstract|introduction|related work|background|method(s|ology)?|approach|experiments?|results|discussion|conclusions?|limitations|acknowledg(e)?ments?|references|bibliography|appendix|appendices)\b/i;
const CAPTION_RE = /^(Figure|Fig\.|Table)\s*(\d{1,2})\s*[:.|]\s*(.*)$/;
const STOP_RE = /^(references|bibliography)$/i;

export interface BodyStyle {
  size: number;
  font: string;
}

export function bodyStyle(lines: Line[]): BodyStyle {
  const size = dominant(lines.map((l) => [l.h, l.text.length] as [number, number])) ?? 10;
  const font = dominant(lines.filter((l) => Math.abs(l.h - size) < 0.6).map((l) => [l.font, l.text.length] as [string, number])) ?? '';
  return { size, font };
}

function isHeading(l: Line, body: BodyStyle): { number?: string; title: string } | null {
  const t = l.text.trim();
  if (t.length > 80) return null;
  const styled = l.h > body.size * 1.08 || (l.font !== body.font && l.h >= body.size * 0.95);
  if (!styled) return null;
  const m = HEADING_RE.exec(t);
  if (m) {
    const top = parseInt(m[1], 10);
    if (top > 15) return null;
    if (/\d{3,}/.test(m[2])) return null;
    return { number: m[1], title: m[2].trim() };
  }
  const n = NAMED_HEADINGS.exec(t);
  if (n && t.length < 40) return { title: t.replace(/[.:]$/, '') };
  // Appendix-style "A Details", "B.1 More results"
  const a = /^([A-H](?:\.\d{1,2})?)\s+([A-Z][^.!?]{1,60})$/.exec(t);
  if (a && l.h >= body.size * 1.0) return { number: a[1], title: a[2].trim() };
  return null;
}

function dehyphenJoin(parts: string[]): string {
  let out = '';
  for (const p of parts) {
    if (!out) out = p;
    else if (/[a-z]-$/.test(out) && /^[a-z]/.test(p)) out = out.slice(0, -1) + p;
    else out += ' ' + p;
  }
  return out.replace(/\s+/g, ' ').trim();
}

function slugId(number: string | undefined, title: string, used: Set<string>): string {
  let base = number ? 's' + number : 's-' + title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 20);
  let id = base;
  let k = 2;
  while (used.has(id)) id = `${base}-${k++}`;
  used.add(id);
  return id;
}

export interface CaptionHit {
  figure: Figure;
  lines: Line[];
  box: [number, number]; // x-range of the caption block
}

function hasColonCaption(pageLines: Line[][], word: string, num: string): boolean {
  const re = new RegExp('^' + word.replace('.', '\\.') + '\\s*' + num + '\\s*:');
  return pageLines.some((ls) => ls.some((l) => re.test(l.text)));
}

function collectCaptions(pageLines: Line[][], body: BodyStyle): CaptionHit[] {
  const seen = new Set<string>();
  const hits: CaptionHit[] = [];
  for (const lines of pageLines) {
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const m = CAPTION_RE.exec(l.text);
      if (!m) continue;
      const kind = m[1].startsWith('T') ? 'table' : 'figure';
      const id = (kind === 'table' ? 'tab' : 'fig') + m[2];
      if (seen.has(id)) continue;
      if (m[0].charAt(m[0].indexOf(m[2]) + m[2].length) !== ':' && hasColonCaption(pageLines, m[1], m[2])) continue;
      // A caption starts at the left edge of its column/box and is not a mid-paragraph mention.
      const prev = lines[i - 1];
      if (prev && prev.col === l.col && l.y - prev.y < prev.h * 1.6 && !/[.:]$/.test(prev.text) && prev.h >= body.size * 0.95 && Math.abs(prev.x0 - l.x0) < 2) {
        // looks like a continuation of a paragraph ("... as shown in\nFigure 3: ...") – still accept only if text after colon is long
        if (m[3].length < 10) continue;
      }
      seen.add(id);
      // Same-row pieces (a caption label can sit in one column while its text item crosses the centre).
      const capLines = [l];
      let cx0 = l.x0,
        cx1 = l.x1;
      const byY = [...lines].sort((a, b) => a.y - b.y || a.x0 - b.x0);
      for (const n of byY) {
        if (l.text.length > 14) break; // only bare labels like "Table 2:" get same-row text appended
        if (n === l || Math.abs(n.y - l.y) > l.h * 0.5) continue;
        if (n.x0 >= cx1 - 2 && n.x0 - cx1 < l.h * 3) {
          capLines.push(n);
          cx1 = Math.max(cx1, n.x1);
        }
      }
      // Continuation lines: directly below and horizontally overlapping the caption block.
      let lastY = l.y;
      let lastH = l.h;
      for (const n of byY) {
        if (capLines.length > 10) break;
        if (n.y <= lastY + 0.5 || capLines.includes(n)) continue;
        if (n.y - lastY > lastH * 1.7) break;
        const overlap = Math.min(n.x1, cx1) - Math.max(n.x0, cx0);
        if (overlap < Math.min(n.x1 - n.x0, cx1 - cx0) * 0.5) continue;
        if (CAPTION_RE.test(n.text) || isHeading(n, body)) break;
        if (n.h < l.h * 0.85 || n.h > l.h * 1.15) break;
        capLines.push(n);
        cx0 = Math.min(cx0, n.x0);
        cx1 = Math.max(cx1, n.x1);
        lastY = n.y;
        lastH = n.h;
      }
      const caption = dehyphenJoin(capLines.sort((a, b) => a.y - b.y || a.x0 - b.x0).map((c) => c.text));
      hits.push({
        figure: {
          id,
          kind,
          label: `${kind === 'table' ? 'Table' : 'Figure'} ${m[2]}`,
          page: l.page,
          caption: caption.length > 400 ? caption.slice(0, 400) + '…' : caption,
        },
        lines: capLines,
        box: [cx0, cx1],
      });
    }
  }
  return hits.sort((a, b) => (a.figure.kind === b.figure.kind ? 0 : a.figure.kind === 'figure' ? -1 : 1) || parseInt(a.figure.id.slice(3)) - parseInt(b.figure.id.slice(3)));
}

/* ------------------------- figure regions -------------------------- */

/**
 * Estimate a crop box for each caption: the empty-of-prose band above the
 * caption (figures) or above/below it (tables, chosen by item density).
 */
export function estimateBoxes(hits: CaptionHit[], pageLines: Line[][], pages: PageText[], body: BodyStyle) {
  const capSet = new Set(hits.flatMap((h) => h.lines));
  for (const hit of hits) {
    const page = pages[hit.figure.page - 1];
    const lines = pageLines[hit.figure.page - 1];
    const cap = hit.lines[0];
    const capEnd = hit.lines[hit.lines.length - 1];
    const allX0 = Math.min(...lines.map((l) => l.x0));
    const allX1 = Math.max(...lines.map((l) => l.x1));
    const mid = page.width / 2;
    let xr: [number, number];
    const capW = hit.box[1] - hit.box[0];
    if (cap.col === 'left' && hit.box[1] > mid + 30) xr = [allX0, allX1];
    else if (cap.col === 'left') xr = [allX0, mid - 4];
    else if (cap.col === 'right') xr = [mid + 4, allX1];
    else if (capW < (allX1 - allX0) * 0.6 && (hit.box[0] > allX0 + 40 || hit.box[1] < allX1 - 40)) xr = [hit.box[0], hit.box[1]];
    else xr = [allX0, allX1];
    const twoColPage = lines.filter((l) => l.col !== 'full').length > lines.length * 0.3;
    const xw = Math.min(xr[1] - xr[0], twoColPage ? (allX1 - allX0) / 2 : Infinity);
    const overlaps = (l: Line) => l.x1 > xr[0] + 2 && l.x0 < xr[1] - 2;
    const isProse = (l: Line) =>
      Math.abs(l.h - body.size) < 0.8 && l.x1 - l.x0 > xw * 0.6 && l.text.length > 40 && !hit.lines.includes(l);
    const isOtherCaption = (l: Line) => (capSet.has(l) || CAPTION_RE.test(l.text)) && !hit.lines.includes(l);
    const topLimit = Math.max(24, Math.min(...lines.map((l) => l.y)) - 4);
    const bottomLimit = Math.min(page.height - 24, Math.max(...lines.map((l) => l.y + l.h)) + 4);

    const above = () => {
      let top = topLimit;
      for (const l of lines) if (overlaps(l) && l.y + l.h < cap.y - 1 && (isProse(l) || isOtherCaption(l))) top = Math.max(top, l.y + l.h + 3);
      // extend upward stop at prose of a following caption block's lines
      const box: [number, number, number, number] = [xr[0] - 4, top, xr[1] + 4, cap.y - 2];
      const n = lines.filter((l) => overlaps(l) && l.y >= box[1] && l.y + l.h <= box[3] + 1).length;
      return { box, n };
    };
    const below = () => {
      const start = capEnd.y + capEnd.h + 2;
      let bot = bottomLimit;
      for (const l of lines) if (overlaps(l) && l.y > start && (isProse(l) || isOtherCaption(l))) bot = Math.min(bot, l.y - 3);
      const box: [number, number, number, number] = [xr[0] - 4, start, xr[1] + 4, bot];
      const n = lines.filter((l) => overlaps(l) && l.y >= box[1] && l.y + l.h <= box[3] + 1).length;
      return { box, n };
    };
    const a = above();
    const b = below();
    const ha = a.box[3] - a.box[1];
    const hb = b.box[3] - b.box[1];
    let pick = a;
    if (hit.figure.kind === 'table') {
      // tables: the side with more short cell lines wins (ACL puts captions below, NeurIPS above)
      if ((b.n > a.n && hb > 24) || ha < 24) pick = b;
    } else if (ha < 40 && hb > 40) pick = b;
    const box = pick.box;
    if (box[3] - box[1] < 16) continue;
    hit.figure.bbox = [Math.max(0, box[0]), Math.max(0, box[1]), Math.min(page.width, box[2]), Math.min(page.height, box[3])];
    const inside = lines
      .filter((l) => l.x0 >= box[0] - 2 && l.x1 <= box[2] + 2 && l.y >= box[1] - 2 && l.y + l.h <= box[3] + 2)
      .sort((a, b) => a.y - b.y || a.x0 - b.x0);
    // Group into visual rows so table cells read as "cell | cell | cell".
    const rows: Line[][] = [];
    for (const l of inside) {
      const r = rows.find((r) => Math.abs(r[0].y - l.y) < l.h * 0.5);
      if (r) r.push(l);
      else rows.push([l]);
    }
    const raw = rows.map((r) => r.sort((a, b) => a.x0 - b.x0).map((l) => l.text).join(' | ')).join('\n');
    if (raw) hit.figure.rawText = raw.slice(0, 2500);
  }
}

/* ----------------------------- digest ----------------------------- */

const MAX_SECTION_CHARS = 9000;

function finishSection(cur: { s: Section; parts: string[]; pages: number[] }) {
  let text = '';
  const breaks: { at: number; page: number }[] = [];
  let i = 0;
  while (i < cur.parts.length) {
    const page = cur.pages[i];
    let j = i;
    while (j < cur.parts.length && cur.pages[j] === page) j++;
    const chunk = dehyphenJoin(cur.parts.slice(i, j));
    if (page !== cur.s.page || breaks.length) breaks.push({ at: text ? text.length + 1 : 0, page });
    text = text ? text + ' ' + chunk : chunk;
    i = j;
  }
  cur.s.text = text;
  if (breaks.length) cur.s.breaks = breaks;
}

/** Which PDF page a character offset inside a section falls on. */
export function pageAt(s: Section, offset: number): number {
  let page = s.page;
  for (const b of s.breaks ?? []) if (offset >= b.at) page = b.page;
  return page;
}

export function buildDigest(pages: PageText[]): PaperDigest {
  const pageLines = pages.map(buildLines);
  const all = pageLines.flat();
  const body = bodyStyle(all);
  const hits = collectCaptions(pageLines, body);
  estimateBoxes(hits, pageLines, pages, body);
  const captionLines = new Set(hits.flatMap((h) => h.lines));

  // Title: largest font on page 1 (top 40%), possibly multi-line.
  const p1 = pageLines[0] ?? [];
  const top = p1.filter((l) => l.y < (pages[0]?.height ?? 800) * 0.45 && l.text.length > 3 && !/arxiv/i.test(l.text));
  const maxH = Math.max(0, ...top.map((l) => l.h));
  const titleLines = top.filter((l) => l.h >= maxH - 0.6).sort((a, b) => a.y - b.y);
  const title = titleLines.map((l) => l.text).join(' ').replace(/\s+/g, ' ').trim();

  const sections: Section[] = [];
  const used = new Set<string>();
  let cur: { s: Section; parts: string[]; pages: number[] } | null = null;
  let abstractParts: string[] | null = null;
  let abstractDone: string[] = [];
  const preamble: Line[] = [];
  let stoppedAt: number | null = null;

  for (const l of all) {
    if (titleLines.includes(l) || captionLines.has(l)) continue;
    const h = isHeading(l, body);
    if (h && STOP_RE.test(h.title)) {
      stoppedAt = l.page;
      break;
    }
    if (h && /^abstract$/i.test(h.title)) {
      abstractParts = [];
      continue;
    }
    if (h) {
      if (cur) finishSection(cur);
      if (abstractParts) abstractDone = abstractParts;
      abstractParts = null;
      const s: Section = { id: slugId(h.number, h.title, used), number: h.number, title: h.title, page: l.page, text: '' };
      sections.push(s);
      cur = { s, parts: [], pages: [] };
      continue;
    }
    if (l.h < body.size * 0.82) continue; // footnotes, axis labels, page numbers
    if (/^\d{1,3}$/.test(l.text)) continue;
    if (abstractParts) abstractParts.push(l.text);
    else if (cur) {
      cur.parts.push(l.text);
      cur.pages.push(l.page);
    }
    else preamble.push(l);
  }
  if (cur) finishSection(cur);

  let abstract = dehyphenJoin(abstractParts ?? abstractDone);
  // Some templates run "Abstract" inline or put it before the first heading without a label.
  if (!abstract) {
    const pre = dehyphenJoin(preamble.filter((l) => l.page === 1 && l.h >= body.size * 0.9).map((l) => l.text));
    const i = pre.search(/abstract/i);
    abstract = (i >= 0 ? pre.slice(i + 8) : pre.slice(-1500)).trim();
  }
  const authors = dehyphenJoin(preamble.filter((l) => l.page === 1 && !/abstract/i.test(l.text)).slice(0, 4).map((l) => l.text)).slice(0, 200);

  // Fallback when no headings were found: page-based chunks.
  if (sections.length < 2) {
    sections.length = 0;
    const lim = stoppedAt ?? pages.length + 1;
    for (let p = 1; p < lim; p += 2) {
      const text = dehyphenJoin(all.filter((l) => (l.page === p || l.page === p + 1) && !captionLines.has(l) && l.h >= body.size * 0.82).map((l) => l.text));
      if (text) sections.push({ id: `p${p}`, title: `Pages ${p}–${Math.min(p + 1, lim - 1)}`, page: p, text });
    }
  }

  for (const s of sections) if (s.text.length > MAX_SECTION_CHARS) s.text = s.text.slice(0, MAX_SECTION_CHARS) + ' …';
  const nonEmpty = sections.filter((s) => s.text.length > 20 || sections.some((c) => c.id.startsWith(s.id + '.')));
  const figures = hits.map((h) => h.figure).filter((f) => !stoppedAt || f.page < stoppedAt);

  return {
    title: title || 'Untitled paper',
    authors,
    abstract: abstract.slice(0, 2500),
    sections: nonEmpty,
    figures,
    pageCount: pages.length,
    truncatedNote: stoppedAt ? `已跳过参考文献及之后的内容（p.${stoppedAt}–${pages.length}）` : undefined,
    totalChars: nonEmpty.reduce((n, s) => n + s.text.length, 0),
  };
}
