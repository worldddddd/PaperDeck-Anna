import type { PageText, TextItem } from './digest';

/** Minimal structural types so this file works with both the browser and the Node legacy build of pdf.js. */
export interface PdfDocLike {
  numPages: number;
  getPage(n: number): Promise<PdfPageLike>;
}
export interface PdfPageLike {
  getViewport(o: { scale: number }): { width: number; height: number; convertToViewportPoint(x: number, y: number): number[] };
  getTextContent(): Promise<{ items: unknown[] }>;
}

interface RawItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
  fontName: string;
}

export async function extractPages(doc: PdfDocLike, maxPages = 40, onProgress?: (p: number, n: number) => void): Promise<PageText[]> {
  const n = Math.min(doc.numPages, maxPages);
  const pages: PageText[] = [];
  for (let p = 1; p <= n; p++) {
    const page = await doc.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const items: TextItem[] = [];
    for (const raw of tc.items as RawItem[]) {
      if (typeof raw.str !== 'string' || !raw.transform) continue;
      const [a, b, c, d, e, f] = raw.transform;
      const size = Math.hypot(c, d) || Math.hypot(a, b) || raw.height;
      if (Math.abs(b) > 0.01 * Math.abs(a) + 0.01) continue; // skip rotated text (axis labels, watermarks)
      if (/\S{60,}/.test(raw.str)) continue; // embedded LaTeX source / base64 blobs
      const [vx, vy] = vp.convertToViewportPoint(e, f);
      items.push({ str: raw.str, x: vx, y: vy - size * 0.8, w: raw.width, h: size, font: raw.fontName });
    }
    pages.push({ page: p, width: vp.width, height: vp.height, items });
    onProgress?.(p, n);
  }
  return pages;
}
