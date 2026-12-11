import { useEffect, useState } from 'preact/hooks';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { chooseModels, describeError, getHost, onUsage, saveFile, setWindowTitle } from '../host/anna';
import { getConfig } from '../host/key';
import { buildPptx, pptxFileName, type PptxOptions } from '../export/pptx';
import { buildScriptDocx, scriptFileName } from '../export/script';
import { cropFigure, openPdf, parsePdf } from '../pdf/browser';
import { generateOutline, generateSlide, generateWrapup, newDeck, pool, uid, type Settings } from '../pipeline/run';
import type { Deck, Figure, LayoutId, PaperDigest, Slide } from '../schema/deck';
import { deleteDeck as removeDeck, listDecks, loadDeck, loadStats, recordStat, saveDeck, saveDigest, type DeckSummary } from './persist';

import { costText } from './cost';

/** The ready-made deck shown on the web build. */
export const EXAMPLE_ID = 'example-llama';

export type Screen = 'home' | 'setup' | 'outline' | 'editor';

export interface Toast {
  id: number;
  kind: 'info' | 'error' | 'ok';
  text: string;
}

export interface AppState {
  screen: Screen;
  decks: DeckSummary[];
  // current paper (session only — the PDF itself is never uploaded or stored)
  fileName?: string;
  parsing?: { page: number; of: number } | null;
  parseError?: string;
  outlineError?: string; // stays on the setup page; a toast is gone before it is read
  digest?: PaperDigest;
  cropping?: { done: number; of: number } | null;
  settings: Settings;
  // current deck
  deck?: Deck;
  outlineStreaming?: boolean;
  generating?: boolean;
  selected?: string; // slide id
  exporting?: boolean;
  // web build only
  keyDialog?: boolean;
  openingExample?: boolean;
  toasts: Toast[];
}

let state: AppState = {
  screen: 'home',
  decks: [],
  settings: { talkType: 'group_meeting', minutes: 15, language: 'zh', withQa: true },
  toasts: [],
};
const listeners = new Set<() => void>();
let pdf: PDFDocumentProxy | null = null;
const cancel = { cancelled: false };

function set(patch: Partial<AppState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
export const getState = () => state;

export function useApp(): AppState {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  return state;
}

/* ----------------------------- toasts ------------------------------ */

let toastId = 0;
export function toast(text: string, kind: Toast['kind'] = 'info', ms = 4500) {
  const t = { id: ++toastId, kind, text };
  set({ toasts: [...state.toasts, t] });
  setTimeout(() => set({ toasts: state.toasts.filter((x) => x.id !== t.id) }), ms);
}

/* ----------------------------- deck I/O ---------------------------- */

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function persistSoon() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const d = state.deck;
    if (!d) return;
    try {
      const { imageErrors } = await saveDeck(d);
      if (imageErrors) console.warn(`${imageErrors} figure images were not persisted`);
      set({ decks: await listDecks() });
    } catch (e) {
      console.warn('[paperdeck] save failed', e);
    }
  }, 700);
}

function setDeck(deck: Deck, extra: Partial<AppState> = {}) {
  deck.updatedAt = new Date().toISOString();
  set({ deck, ...extra });
  persistSoon();
}

function patchSlide(id: string, fn: (s: Slide) => Slide) {
  const d = state.deck;
  if (!d) return;
  setDeck({ ...d, slides: d.slides.map((s) => (s.id === id ? fn(s) : s)) });
}

/* ------------------------- API key (web build) --------------------- */

let keyWaiter: ((ok: boolean) => void) | null = null;

/** Opens the key dialog; resolves once the user saved a key (true) or dismissed it (false). */
export function openKeyDialog(): Promise<boolean> {
  keyWaiter?.(false);
  set({ keyDialog: true });
  return new Promise((r) => (keyWaiter = r));
}
export function closeKeyDialog(ok: boolean) {
  set({ keyDialog: false });
  keyWaiter?.(ok);
  keyWaiter = null;
}
const ensureKey = async () => !!getConfig() || openKeyDialog();

export async function init() {
  onUsage((step, r) => {
    recordStat(step === 'slide_edit' ? 'slide' : step, r.cu);
    const d = state.deck;
    if (!d) return;
    const call = { step, cu: r.cu, at: new Date().toISOString(), model: r.model, inTok: r.inTok, outTok: r.outTok };
    setDeck({ ...d, usage: { totalCu: d.usage.totalCu + r.cu, calls: [...d.usage.calls, call].slice(-200) } });
  });
  const h = getHost();
  const p = h.entryPayload || {};
  applyPayload(p);
  h.rt.on?.('entry_payload', (x: Record<string, unknown>) => applyPayload(x || {}));
  await Promise.all([loadStats().catch(() => {}), chooseModels()]);
  set({ decks: await listDecks().catch(() => []) });
}

function applyPayload(p: Record<string, unknown>) {
  const s = { ...state.settings };
  if (p.talkType === 'group_meeting' || p.talkType === 'own_work' || p.talkType === 'course') s.talkType = p.talkType;
  const m = Number(p.minutes);
  if (m >= 3 && m <= 60) s.minutes = Math.round(m);
  if (p.language === 'zh' || p.language === 'en') s.language = p.language;
  set({ settings: s });
}

/* ------------------------------ paper ------------------------------ */

export async function loadPaper(bytes: Uint8Array, fileName: string) {
  cancel.cancelled = true;
  paperSession++;
  set({ screen: 'setup', fileName, digest: undefined, parseError: undefined, outlineError: undefined, parsing: { page: 0, of: 0 }, cropping: null, deck: undefined });
  try {
    pdf?.destroy();
    pdf = await openPdf(bytes);
    const digest = await parsePdf(pdf, (page, of) => set({ parsing: { page, of } }));
    set({ digest, parsing: null });
    setWindowTitle(`PaperDeck · ${digest.title.slice(0, 40)}`);
    void cropAll(digest);
  } catch (e) {
    const msg = (e as Error).message === 'SCANNED' ? '这个 PDF 几乎没有可提取的文字（可能是扫描版）。PaperDeck 暂不支持 OCR，建议换成 arXiv 上的版本。' : `PDF 解析失败：${(e as Error).message}`;
    set({ parsing: null, parseError: msg });
  }
}

async function sampleBytes(): Promise<Uint8Array> {
  // Shipped as base64 text: application/pdf is not an allowed bundle content type.
  const res = await fetch(new URL('./sample-paper.txt', document.baseURI).href);
  const bin = atob((await res.text()).trim());
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return buf;
}
const SAMPLE_NAME = 'LLaMA (arXiv 2302.13971, CC BY 4.0).pdf';

export async function loadSample() {
  await loadPaper(await sampleBytes(), SAMPLE_NAME);
}

/**
 * Web build: open the ready-made deck without any model call. The bundled PDF is parsed too,
 * so "view source", re-cropping and (with a key) regenerating a slide all work on it.
 */
export async function openExample(reset = false) {
  if (state.openingExample) return;
  cancel.cancelled = true;
  const session = ++paperSession;
  set({ openingExample: true });
  try {
    if (reset) await deleteDeckById(EXAMPLE_ID);
    const [{ default: template }, bytes, saved] = await Promise.all([import('../example/llama-zh.json'), sampleBytes(), loadDeck(EXAMPLE_ID).catch(() => null)]);
    const doc = await openPdf(bytes);
    const parsed = await parsePdf(doc);
    if (session !== paperSession) return void doc.destroy();
    pdf?.destroy();
    pdf = doc;
    // Keep crops the user adjusted last time.
    const digest = { ...parsed, figures: parsed.figures.map((f) => saved?.deck.figures.find((x) => x.id === f.id && x.image) ?? f) };
    const deck: Deck = { ...(saved?.deck ?? structuredClone(template as unknown as Deck)), figures: digest.figures.map((f) => ({ ...f })) };
    set({ deck, digest, fileName: SAMPLE_NAME, parseError: undefined, parsing: null, screen: 'editor', selected: deck.slides[0]?.id });
    setWindowTitle(`PaperDeck · ${deck.meta.paperTitle.slice(0, 40)}`);
    saveDigest(deck.id, digest).catch((e) => console.warn('digest not saved', e));
    void cropAll(digest);
  } catch (e) {
    toast(`案例打开失败：${(e as Error).message}`, 'error');
  } finally {
    set({ openingExample: false });
  }
}

let paperSession = 0;

async function cropAll(digest: PaperDigest) {
  const session = paperSession;
  const figs = digest.figures.filter((f) => f.bbox && !f.image);
  set({ cropping: { done: 0, of: figs.length } });
  for (let i = 0; i < figs.length; i++) {
    if (session !== paperSession || !pdf) return;
    try {
      const r = await cropFigure(pdf, figs[i]);
      if (r) applyFigure(figs[i].id, r);
    } catch (e) {
      console.warn('crop failed', figs[i].id, e);
    }
    set({ cropping: { done: i + 1, of: figs.length } });
  }
  set({ cropping: null });
}

function applyFigure(figId: string, patch: Partial<Figure>) {
  const dg = state.digest;
  if (dg) {
    const figures = dg.figures.map((f) => (f.id === figId ? { ...f, ...patch } : f));
    set({ digest: { ...dg, figures } });
  }
  const d = state.deck;
  if (d) setDeck({ ...d, figures: d.figures.map((f) => (f.id === figId ? { ...f, ...patch } : f)) });
}

export function hasPdf() {
  return !!pdf;
}
export function getPdf() {
  return pdf;
}

export async function recrop(figId: string, page: number, bbox: [number, number, number, number]) {
  const fig = state.deck?.figures.find((f) => f.id === figId) ?? state.digest?.figures.find((f) => f.id === figId);
  if (!pdf || !fig) return;
  const r = await cropFigure(pdf, { ...fig, page }, bbox);
  if (r) applyFigure(figId, { ...r, page });
}

export function updateSettings(p: Partial<Settings>) {
  set({ settings: { ...state.settings, ...p } });
}

/* ------------------------------ outline ---------------------------- */

export async function startOutline() {
  const digest = state.digest;
  if (!digest) return;
  if (__WEB__ && !(await ensureKey())) return;
  cancel.cancelled = false;
  const deck = newDeck(digest, state.settings, state.fileName ?? 'paper.pdf');
  set({ deck, screen: 'outline', outlineStreaming: true, outlineError: undefined });
  saveDigest(deck.id, digest).catch((e) => console.warn('digest not saved', e));
  try {
    const { slides } = await generateOutline(deck, digest, (slides) => {
      if (state.deck?.id === deck.id) set({ deck: { ...state.deck!, slides } });
    });
    setDeck({ ...state.deck!, slides }, { outlineStreaming: false });
  } catch (e) {
    const msg = describeError(e);
    set({ outlineStreaming: false });
    toast(msg, 'error', 8000);
    if (!state.deck?.slides.length) set({ screen: 'setup', outlineError: msg });
  }
}

export function editOutline(id: string, patch: Partial<Slide> & { points?: string[]; figureId?: string | null }) {
  patchSlide(id, (s) => {
    const plan = { points: s.plan?.points ?? [], sectionIds: s.plan?.sectionIds ?? [], figureId: s.plan?.figureId };
    if (patch.points) plan.points = patch.points;
    if (patch.figureId !== undefined) plan.figureId = patch.figureId ?? undefined;
    const { points: _p, figureId: _f, ...rest } = patch;
    return { ...s, ...rest, plan };
  });
}

export function moveSlide(id: string, to: number) {
  const d = state.deck;
  if (!d) return;
  const from = d.slides.findIndex((s) => s.id === id);
  if (from < 0) return;
  const slides = [...d.slides];
  const [s] = slides.splice(from, 1);
  slides.splice(Math.max(1, Math.min(to, slides.length)), 0, s); // title stays first
  setDeck({ ...d, slides });
}

export function deleteSlide(id: string) {
  const d = state.deck;
  if (!d) return;
  setDeck({ ...d, slides: d.slides.filter((s) => s.id !== id) });
}

export function addSlide(after: number) {
  const d = state.deck;
  if (!d) return;
  const s: Slide = {
    id: uid(),
    layout: 'bullets',
    title: d.meta.language === 'zh' ? '新页面' : 'New slide',
    content: null,
    notes: '',
    seconds: 60,
    sources: [],
    status: 'outline',
    plan: { points: [], sectionIds: state.digest?.sections[0] ? [state.digest.sections[0].id] : [] },
  };
  const slides = [...d.slides];
  slides.splice(after + 1, 0, s);
  setDeck({ ...d, slides });
}

/* ---------------------------- generation --------------------------- */

async function digestFor(deck: Deck): Promise<PaperDigest | undefined> {
  if (state.digest) return state.digest;
  const loaded = await loadDeck(deck.id);
  if (loaded?.digest) set({ digest: loaded.digest });
  return loaded?.digest;
}

/** Generate every slide that is not ready yet (also used to resume after closing the window). */
export async function generateAll() {
  if (__WEB__ && !(await ensureKey())) return;
  const d0 = state.deck;
  if (!d0) return;
  const digest = await digestFor(d0);
  if (!digest) return toast('找不到这份 deck 对应的论文文本，请重新上传 PDF。', 'error');
  cancel.cancelled = false;
  const todo = d0.slides.filter((s) => s.status !== 'ready' && s.layout !== 'closing' && s.layout !== 'qa');
  const needWrap = d0.slides.some((s) => (s.layout === 'closing' || s.layout === 'qa') && s.status !== 'ready');
  set({ screen: 'editor', generating: true, selected: state.selected ?? d0.slides[0]?.id });
  for (const s of todo) patchSlide(s.id, (x) => ({ ...x, status: 'generating', error: undefined }));
  let failures = 0;
  let quotaHit = '';
  const runOne = async (s: Slide) => {
    if (quotaHit) return;
    const deck = state.deck!;
    const cur = deck.slides.find((x) => x.id === s.id);
    if (!cur) return;
    try {
      const next = await generateSlide({ deck, digest, slide: cur, index: deck.slides.indexOf(cur) + 1 });
      if (next.status === 'error') failures++;
      patchSlide(s.id, () => next);
    } catch (e) {
      failures++;
      const msg = describeError(e);
      if (/额度不足|API Key/.test(msg)) quotaHit = msg;
      patchSlide(s.id, (x) => ({ ...x, status: 'error', error: msg }));
    }
  };
  const wrap = needWrap
    ? (async () => {
        try {
          const slides = await generateWrapup(state.deck!, digest);
          const byId = new Map(slides.map((s) => [s.id, s]));
          const d = state.deck!;
          setDeck({ ...d, slides: d.slides.map((s) => ((s.layout === 'closing' || s.layout === 'qa') && byId.get(s.id)) || s) });
        } catch (e) {
          failures++;
          const msg = describeError(e);
          const d = state.deck!;
          setDeck({ ...d, slides: d.slides.map((s) => (s.layout === 'closing' || s.layout === 'qa' ? { ...s, status: 'error', error: msg } : s)) });
        }
      })()
    : Promise.resolve();
  await Promise.all([pool(todo, 3, runOne, cancel), wrap]);
  // Slides skipped because of cancel/quota go back to the outline state.
  const d = state.deck!;
  setDeck({ ...d, slides: d.slides.map((s) => (s.status === 'generating' ? { ...s, status: 'outline' } : s)) }, { generating: false });
  if (quotaHit && __WEB__) toast(`${quotaHit} 已完成的页面都已保存，处理后点「继续生成」。`, 'error', 10000);
  else if (quotaHit) toast('额度不足，已暂停生成。已完成的页面都已保存，补充额度后点「继续生成」。', 'error', 10000);
  else if (failures) toast(`${failures} 页生成失败，可以在该页点「重试」。`, 'error');
  else if (!cancel.cancelled) toast('全部页面已生成' + (__WEB__ && !d.usage.totalCu ? '' : `，本份共消耗 ${costText(d.usage.totalCu, 2)}`), 'ok');
}

export function stopGeneration() {
  cancel.cancelled = true;
}

export type SlideOp = 'retry' | 'rewrite' | 'shorten' | { layout: LayoutId };

export async function slideOp(id: string, op: SlideOp) {
  if (__WEB__ && !(await ensureKey())) return;
  const d = state.deck;
  if (!d) return;
  const digest = await digestFor(d);
  if (!digest) return toast('找不到论文文本，请重新上传 PDF 后再重新生成。', 'error');
  const s = d.slides.find((x) => x.id === id);
  if (!s) return;
  let slide: Slide = s;
  let instruction: string | undefined;
  if (op === 'rewrite') instruction = 'Write a fresh version with different wording and emphasis; keep it faithful to the source.';
  else if (op === 'shorten') instruction = 'Make it more concise: fewer and shorter bullets (about half the text), keep only the most important point(s).';
  else if (typeof op === 'object') {
    const figureId = s.plan?.figureId ?? ((s.content as { figureId?: string } | null)?.figureId || undefined);
    slide = { ...s, layout: op.layout, plan: { points: s.plan?.points ?? [], sectionIds: s.plan?.sectionIds ?? [], figureId } };
    instruction = `Re-express the same content using the "${op.layout}" layout.`;
  }
  if (s.layout === 'closing' || s.layout === 'qa') {
    patchSlide(id, (x) => ({ ...x, status: 'generating' }));
    try {
      const out = await generateWrapup({ ...d, slides: d.slides.filter((x) => x.id === id) }, digest);
      patchSlide(id, () => out[0]);
    } catch (e) {
      patchSlide(id, (x) => ({ ...x, status: 'error', error: describeError(e) }));
    }
    return;
  }
  patchSlide(id, (x) => ({ ...x, status: 'generating', error: undefined }));
  try {
    const deck = state.deck!;
    const next = await generateSlide({ deck, digest, slide, index: deck.slides.findIndex((x) => x.id === id) + 1, instruction: op === 'retry' ? undefined : instruction });
    if (next.status === 'error') {
      patchSlide(id, () => ({ ...s, status: s.content ? 'ready' : 'error', error: next.error }));
      toast(next.error ?? '生成失败', 'error');
    } else patchSlide(id, () => next);
  } catch (e) {
    patchSlide(id, () => ({ ...s, status: s.content ? 'ready' : 'error', error: describeError(e) }));
    toast(describeError(e), 'error', 8000);
  }
}

export function editSlide(id: string, patch: Partial<Slide>) {
  patchSlide(id, (s) => ({ ...s, ...patch }));
}

export function setSlideFigure(id: string, figureId: string) {
  patchSlide(id, (s) => ({
    ...s,
    plan: { points: s.plan?.points ?? [], sectionIds: s.plan?.sectionIds ?? [], figureId },
    content: s.content && 'figureId' in (s.content as object) ? ({ ...(s.content as object), figureId } as Slide['content']) : s.content,
  }));
}

export function setTheme(theme: string) {
  const d = state.deck;
  if (d) setDeck({ ...d, meta: { ...d.meta, theme } });
}

export function setFonts(fonts: { head?: string; body?: string }) {
  const d = state.deck;
  if (d) setDeck({ ...d, meta: { ...d.meta, fonts } });
}

export function select(id: string) {
  set({ selected: id });
}

/* ------------------------------ export ----------------------------- */

export type ExportKind = 'pptx' | 'pptx-clean' | 'script';

export const exportPptx = () => exportDeck('pptx');

export async function exportDeck(kind: ExportKind = 'pptx') {
  const d = state.deck;
  if (!d) return;
  set({ exporting: true });
  try {
    let bytes: Uint8Array;
    let name: string;
    let ext: string;
    let mime: string;
    if (kind === 'script') {
      bytes = await buildScriptDocx(d);
      name = scriptFileName(d);
      ext = 'docx';
      mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    } else {
      const opts: PptxOptions = { notes: kind === 'pptx' };
      bytes = await buildPptx(d, opts);
      name = pptxFileName(d, opts);
      ext = 'pptx';
      mime = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    }
    const how = await saveFile(`decks/${d.id}/${Date.now()}.${ext}`, name, bytes, mime);
    toast(how === 'link' ? `已生成下载链接：${name}` : `已导出 ${name}，在浏览器的下载列表里`, 'ok');
  } catch (e) {
    toast(`导出失败：${describeError(e)}`, 'error', 8000);
  } finally {
    set({ exporting: false });
  }
}

/* ------------------------------ navigation ------------------------- */

export async function openDeck(id: string) {
  const r = await loadDeck(id).catch(() => null);
  if (!r) return toast('这份 deck 读取失败', 'error');
  const keepPdf = state.digest && r.deck.meta.paperTitle === state.digest.title;
  if (!keepPdf) {
    pdf?.destroy();
    pdf = null;
  }
  set({
    deck: r.deck,
    digest: keepPdf ? state.digest : r.digest,
    screen: r.deck.slides.some((s) => s.status === 'ready') ? 'editor' : 'outline',
    selected: r.deck.slides[0]?.id,
  });
  setWindowTitle(`PaperDeck · ${r.deck.meta.paperTitle.slice(0, 40)}`);
}

export async function deleteDeckById(id: string) {
  const loaded = await loadDeck(id).catch(() => null);
  await removeDeck(id, loaded?.deck.figures.map((f) => f.id) ?? []);
  set({ decks: await listDecks() });
}

export function go(screen: Screen) {
  if (screen === 'home') cancel.cancelled = true;
  set({ screen });
}
