import JSZip from 'jszip';
import PptxGenJS from 'pptxgenjs';
import { renderSlide } from '../layouts';
import { BULLET_INDENT_EM, LINE_HEIGHT, PARA_GAP } from '../layouts/fit';
import { fontFace, SLIDE_H, SLIDE_W, themeById, type El, type FontKind } from '../layouts/model';
import type { Deck } from '../schema/deck';

/**
 * Deck JSON → editable .pptx. Text stays as native text boxes, tables as native
 * tables, method pipelines as native shapes; only paper figures are images.
 */

/** pptxgenjs writes one face into latin/ea/cs; we pass "Latin::EastAsian" and split it after writing. */
function fontFor(deck: Deck, kind: FontKind) {
  const f = fontFace(themeById(deck.meta.theme), kind, deck.meta.fonts);
  return `${f.latin}::${f.ea}`;
}

async function splitFaces(bytes: Uint8Array): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(bytes);
  const re = /<a:(latin|ea|cs) typeface="([^"]*?)::([^"]*)"/g;
  for (const name of Object.keys(zip.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f))) {
    const xml = await zip.file(name)!.async('string');
    zip.file(name, xml.replace(re, (_m, tag: string, latin: string, ea: string) => `<a:${tag} typeface="${tag === 'ea' ? ea : latin}"`));
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

type PSlide = ReturnType<PptxGenJS['addSlide']>;

function drawEl(pptx: PptxGenJS, s: PSlide, el: El, deck: Deck) {
  const theme = themeById(deck.meta.theme);
  switch (el.t) {
    case 'rect': {
      const transparency = el.alpha != null && el.alpha < 1 ? Math.round((1 - el.alpha) * 100) : undefined;
      s.addShape(el.ellipse ? pptx.ShapeType.ellipse : el.radius ? pptx.ShapeType.roundRect : pptx.ShapeType.rect, {
        x: el.x,
        y: el.y,
        w: el.w,
        h: el.h,
        fill: el.fill ? { color: el.fill, transparency } : { type: 'none' as never },
        line: el.line ? { color: el.line, width: el.lineW ?? 1, transparency } : { type: 'none' as never },
        rectRadius: el.radius && !el.ellipse ? Math.min(0.5, el.radius / Math.min(el.w, el.h)) : undefined,
      });
      return;
    }
    case 'arrow':
      s.addShape(pptx.ShapeType.line, {
        x: el.x1,
        y: el.y1,
        w: el.x2 - el.x1,
        h: Math.max(0, el.y2 - el.y1),
        line: { color: el.color, width: 2.25, endArrowType: 'triangle' },
      });
      return;
    case 'image':
      s.addImage({ data: el.src, x: el.x, y: el.y, w: el.w, h: el.h });
      return;
    case 'placeholder':
      s.addText(el.label, {
        x: el.x,
        y: el.y,
        w: el.w,
        h: el.h,
        fontFace: fontFor(deck, 'body'),
        fontSize: 14,
        color: theme.muted,
        align: 'center',
        valign: 'middle',
        fill: { color: theme.panel },
      });
      return;
    case 'table': {
      // Booktabs-style rules, as in the paper itself: heavy top/bottom, light rule under the header, no grid.
      const none = { type: 'none' as const };
      const heavy = { type: 'solid' as const, pt: 1.5, color: theme.text };
      const light = { type: 'solid' as const, pt: 0.75, color: theme.text };
      const last = el.rows.length - 1;
      const head = el.columns.map((c, j) => ({
        text: c,
        options: { bold: true, color: theme.text, align: (j === 0 ? 'left' : 'center') as 'left' | 'center', border: [heavy, none, light, none] },
      }));
      const body = el.rows.map((r, i) =>
        r.map((cell, j) => ({
          text: cell,
          options: {
            bold: el.highlight === i,
            color: theme.text,
            fill: el.highlight === i ? { color: theme.accentSoft } : undefined,
            align: (j === 0 ? 'left' : 'center') as 'left' | 'center',
            border: [none, none, i === last ? heavy : none, none],
          },
        })),
      );
      s.addTable([head, ...body] as never, {
        x: el.x,
        y: el.y,
        w: el.w,
        colW: Array(el.columns.length).fill(el.w / el.columns.length),
        rowH: el.rowH,
        fontFace: fontFor(deck, 'body'),
        fontSize: el.size,
        valign: 'middle',
        margin: [2, 8, 2, 8],
      });
      return;
    }
    case 'text': {
      const runs = el.paras.map((p, i) => {
        const size = Math.round(el.size * (p.scale ?? 1) * 10) / 10;
        const gap = i === 0 ? 0 : (p.gap ?? (p.bullet ? PARA_GAP : 0.15)) * size;
        return {
          text: p.text,
          options: {
            bullet: p.bullet ? { indent: Math.round(BULLET_INDENT_EM * size) } : false,
            bold: p.bold ?? el.bold,
            color: p.color ?? el.color,
            fontSize: size,
            paraSpaceBefore: gap,
            breakLine: i < el.paras.length - 1,
          },
        };
      });
      s.addText(runs as never, {
        x: el.x,
        y: el.y,
        w: el.w,
        h: el.h,
        fontFace: fontFor(deck, el.font),
        fontSize: el.size,
        color: el.color,
        bold: el.bold,
        italic: el.italic,
        charSpacing: el.spacing,
        align: el.align ?? 'left',
        valign: el.valign ?? 'top',
        margin: 0,
        lineSpacingMultiple: LINE_HEIGHT / 1.2,
        fit: 'none',
        isTextBox: true,
      });
      return;
    }
  }
}

export interface PptxOptions {
  /** Include speaker notes (with source quotes). Default true. */
  notes?: boolean;
}

export async function buildPptx(deck: Deck, opts: PptxOptions = {}): Promise<Uint8Array> {
  const withNotes = opts.notes !== false;
  const pptx = new PptxGenJS();
  pptx.defineLayout({ name: 'PD169', width: SLIDE_W, height: SLIDE_H });
  pptx.layout = 'PD169';
  pptx.title = deck.meta.title;
  pptx.subject = deck.meta.paperTitle;
  pptx.company = 'PaperDeck';
  const theme = themeById(deck.meta.theme);
  deck.slides.forEach((slide, i) => {
    const s = pptx.addSlide();
    s.background = { color: theme.bg };
    if (slide.status !== 'ready' || !slide.content) {
      s.addText(slide.title, { x: 0.6, y: 0.4, w: 12, h: 0.9, fontSize: 28, bold: true, fontFace: fontFor(deck, 'head'), color: theme.text });
      s.addText(deck.meta.language === 'zh' ? '（本页尚未生成）' : '(not generated yet)', { x: 0.6, y: 2, w: 12, h: 1, fontSize: 18, color: theme.muted });
    } else {
      for (const el of renderSlide(deck, slide, i + 1).els) drawEl(pptx, s, el, deck);
    }
    const notes = [slide.notes, slide.sources.map((r) => `p.${r.page}${r.section ? ' §' + r.section : ''}${r.quote ? ` “${r.quote}”` : ''}`).join('\n')]
      .filter(Boolean)
      .join('\n\n');
    if (withNotes && notes) s.addNotes(notes);
  });
  const out = await pptx.write({ outputType: 'uint8array' });
  return splitFaces(out as Uint8Array);
}

export function pptxFileName(deck: Deck, opts: PptxOptions = {}) {
  const base = deck.meta.paperTitle.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'PaperDeck';
  const tag = opts.notes === false ? (deck.meta.language === 'zh' ? ' - 无备注' : ' - no notes') : '';
  return `${base} - PaperDeck${tag}.pptx`;
}
