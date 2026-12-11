import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Figure, PaperDigest } from '../schema/deck';
import { buildDigest } from './digest';
import { extractPages } from './extract';

/**
 * Browser-side PDF handling: parsing (text → digest) and figure cropping.
 * The worker is shipped inside the bundle (same origin, allowed by worker-src 'self').
 */

pdfjs.GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.min.js', document.baseURI).href;

export async function openPdf(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  try {
    return await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, disableFontFace: false, verbosity: 0 }).promise;
  } catch (e) {
    // Worker blocked by the sandbox → parse on the main thread.
    console.warn('[paperdeck] pdf worker failed, retrying without worker', e);
    const opts = { data: bytes.slice(), isEvalSupported: false, verbosity: 0, disableWorker: true } as Parameters<typeof pdfjs.getDocument>[0];
    return await pdfjs.getDocument(opts).promise;
  }
}

export async function parsePdf(doc: PDFDocumentProxy, onProgress?: (p: number, n: number) => void): Promise<PaperDigest> {
  const pages = await extractPages(doc as never, 40, onProgress);
  const chars = pages.reduce((n, p) => n + p.items.reduce((m, i) => m + i.str.length, 0), 0);
  if (chars < 500) throw new Error('SCANNED');
  return buildDigest(pages);
}

export async function renderPage(doc: PDFDocumentProxy, pageNo: number, scale: number): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(pageNo);
  const vp = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(vp.width);
  canvas.height = Math.ceil(vp.height);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp } as never).promise;
  return canvas;
}

const MAX_EDGE = 2000;

/** Crop a figure's bbox (PDF points, top-left origin) into an image data URL. */
export async function cropFigure(doc: PDFDocumentProxy, fig: Figure, bbox = fig.bbox): Promise<Partial<Figure> | null> {
  if (!bbox) return null;
  const [x0, y0, x1, y1] = bbox;
  const wPt = x1 - x0;
  const hPt = y1 - y0;
  if (wPt < 10 || hPt < 10) return null;
  const scale = Math.min(3, MAX_EDGE / Math.max(wPt, hPt));
  const page = await renderPage(doc, fig.page, scale);
  const c = document.createElement('canvas');
  c.width = Math.round(wPt * scale);
  c.height = Math.round(hPt * scale);
  c.getContext('2d')!.drawImage(page, Math.round(x0 * scale), Math.round(y0 * scale), c.width, c.height, 0, 0, c.width, c.height);
  return { image: encodeForStorage(c), width: c.width, height: c.height, bbox };
}

/** Anna app storage caps one value at 256 KiB of JSON; figures are stored one per key. The web build has no such cap. */
export const MAX_IMAGE_CHARS = __WEB__ ? 1_500_000 : 240_000;

/** PNG when it fits (sharp line art), otherwise JPEG, shrinking until it fits the storage cap. */
export function encodeForStorage(src: HTMLCanvasElement): string {
  let image = src.toDataURL('image/png');
  if (image.length <= MAX_IMAGE_CHARS) return image;
  let c = src;
  for (let i = 0; i < 6; i++) {
    image = c.toDataURL('image/jpeg', 0.86);
    if (image.length <= MAX_IMAGE_CHARS) return image;
    const d = document.createElement('canvas');
    d.width = Math.round(c.width * 0.8);
    d.height = Math.round(c.height * 0.8);
    d.getContext('2d')!.drawImage(c, 0, 0, d.width, d.height);
    c = d;
  }
  return image;
}
