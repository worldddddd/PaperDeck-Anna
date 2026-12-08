import type { Para } from './model';

/**
 * Deterministic text measurement (Arial / Microsoft YaHei metrics, in em).
 * We do not rely on PowerPoint's autofit (it only applies after editing in
 * PowerPoint), so the font size chosen here is written into the .pptx.
 */

function charWidth(ch: string): number {
  const c = ch.codePointAt(0)!;
  if (c >= 0x2e80 && c <= 0x9fff) return 1; // CJK
  if (c >= 0xff00 && c <= 0xffef) return 1; // full-width forms
  if (c >= 0x3000 && c <= 0x303f) return 1; // CJK punctuation
  if (c >= 0xac00 && c <= 0xd7af) return 1; // Hangul
  if (ch === ' ') return 0.278;
  if ('iljtfrI.,;:!|\'"()[]'.includes(ch)) return 0.3;
  if ('mwMW'.includes(ch)) return 0.86;
  if (ch >= 'A' && ch <= 'Z') return 0.68;
  if (ch >= '0' && ch <= '9') return 0.556;
  if (ch >= 'a' && ch <= 'z') return 0.53;
  if (c > 0x2000) return 0.9; // symbols, arrows, math
  return 0.56;
}

export function textWidthEm(s: string): number {
  let w = 0;
  for (const ch of s) w += charWidth(ch);
  return w;
}

/** Number of wrapped lines for `text` in a box `widthEm` wide (em units at the font size). */
export function wrapLines(text: string, widthEm: number): number {
  if (!text) return 1;
  let lines = 1;
  let cur = 0;
  // Tokens: runs of latin word chars stay together; CJK chars are individual tokens.
  const tokens = text.match(/[⺀-鿿＀-￯　-〿]|[^\s⺀-鿿＀-￯　-〿]+|\s+/g) ?? [];
  for (const tok of tokens) {
    const w = textWidthEm(tok);
    if (/^\s+$/.test(tok)) {
      if (cur > 0) cur += w;
      continue;
    }
    if (cur + w <= widthEm) cur += w;
    else if (w > widthEm) {
      // hard-break very long tokens
      let rem = w - (widthEm - cur);
      lines += Math.ceil(rem / widthEm);
      rem = rem % widthEm;
      cur = rem;
    } else {
      lines++;
      cur = w;
    }
  }
  return lines;
}

export const LINE_HEIGHT = 1.2;
export const BULLET_INDENT_EM = 1.1;
export const PARA_GAP = 0.4; // em before bullet paragraphs

/** Height (in points) of a set of paragraphs at `size` pt in a box `wIn` inches wide. */
export function measure(paras: Para[], size: number, wIn: number, bold = false): number {
  const wPt = wIn * 72;
  let h = 0;
  paras.forEach((p, i) => {
    const s = size * (p.scale ?? 1);
    const indent = p.bullet ? BULLET_INDENT_EM * s : 0;
    const boldK = p.bold ?? bold ? 1.08 : 1;
    const widthEm = (wPt - indent) / s / 1.04 / boldK; // 4% safety, bold glyphs are wider
    const n = wrapLines(p.text, widthEm);
    const gap = i === 0 ? 0 : (p.gap ?? (p.bullet ? PARA_GAP : 0.15)) * s;
    h += gap + n * s * LINE_HEIGHT;
  });
  return h;
}

/** Largest size in [min, max] such that the paragraphs fit in w × h inches. */
export function fitSize(paras: Para[], wIn: number, hIn: number, max: number, min: number, bold = false): { size: number; overflow: boolean } {
  const hPt = hIn * 72;
  for (let s = max; s >= min; s -= 1) if (measure(paras, s, wIn, bold) <= hPt) return { size: s, overflow: false };
  return { size: min, overflow: true };
}
