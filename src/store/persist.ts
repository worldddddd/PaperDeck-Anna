import { storageDelete, storageGet, storageSet } from '../host/anna';
import type { Deck, PaperDigest } from '../schema/deck';

/**
 * Storage layout (app-scoped key/value):
 *   decks/index            → DeckSummary[]
 *   decks/<id>             → Deck without figure images
 *   digest/<id>            → PaperDigest text (needed to regenerate single slides later)
 *   figs/<id>/<figId>      → { image, width, height, bbox }
 *   stats/cu2              → running averages per step, for cost estimates (v2: outline on the planner model)
 */

export interface DeckSummary {
  id: string;
  title: string;
  paperTitle: string;
  slides: number;
  ready: number;
  cu: number;
  updatedAt: string;
  minutes: number;
}

const savedFigs = new Map<string, string>(); // key → image prefix+length signature

function summary(d: Deck): DeckSummary {
  return {
    id: d.id,
    title: d.meta.title,
    paperTitle: d.meta.paperTitle,
    slides: d.slides.length,
    ready: d.slides.filter((s) => s.status === 'ready').length,
    cu: Math.round(d.usage.totalCu * 100) / 100,
    updatedAt: d.updatedAt,
    minutes: d.meta.minutes,
  };
}

export async function listDecks(): Promise<DeckSummary[]> {
  const v = await storageGet<DeckSummary[]>('decks/index').catch(() => undefined);
  return Array.isArray(v) ? v.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) : [];
}

export async function saveDeck(d: Deck): Promise<{ imageErrors: number }> {
  const slim: Deck = { ...d, figures: d.figures.map(({ image: _i, ...f }) => f) };
  await storageSet(`decks/${d.id}`, slim);
  let imageErrors = 0;
  for (const f of d.figures) {
    if (!f.image) continue;
    const key = `figs/${d.id}/${f.id}`;
    const sig = `${f.image.length}:${f.image.slice(-32)}`;
    if (savedFigs.get(key) === sig) continue;
    try {
      await storageSet(key, { image: f.image, width: f.width, height: f.height, bbox: f.bbox });
      savedFigs.set(key, sig);
    } catch (e) {
      imageErrors++;
      console.warn('[paperdeck] figure not persisted', key, e);
    }
  }
  const list = (await listDecks()).filter((x) => x.id !== d.id);
  list.unshift(summary(d));
  await storageSet('decks/index', list.slice(0, 50));
  return { imageErrors };
}

export async function saveDigest(id: string, digest: PaperDigest) {
  const slim: PaperDigest = { ...digest, figures: digest.figures.map(({ image: _i, ...f }) => f) };
  await storageSet(`digest/${id}`, slim);
}

export async function loadDeck(id: string): Promise<{ deck: Deck; digest?: PaperDigest } | null> {
  const deck = await storageGet<Deck>(`decks/${id}`);
  if (!deck) return null;
  await Promise.all(
    deck.figures.map(async (f) => {
      const v = await storageGet<{ image: string; width: number; height: number }>(`figs/${id}/${f.id}`).catch(() => undefined);
      if (v?.image) {
        f.image = v.image;
        f.width = v.width;
        f.height = v.height;
        savedFigs.set(`figs/${id}/${f.id}`, `${v.image.length}:${v.image.slice(-32)}`);
      }
    }),
  );
  const digest = await storageGet<PaperDigest>(`digest/${id}`).catch(() => undefined);
  return { deck, digest };
}

export async function deleteDeck(id: string, figIds: string[]) {
  await storageDelete(`decks/${id}`);
  await storageDelete(`digest/${id}`);
  await Promise.all(figIds.map((f) => storageDelete(`figs/${id}/${f}`)));
  const list = (await listDecks()).filter((x) => x.id !== id);
  await storageSet('decks/index', list);
}

/* ----------------------- cost estimates (CU) ----------------------- */

export type CuStats = Record<string, { n: number; avg: number }>;

/** Defaults measured on staging (see docs/credit-ledger.md); replaced by this user's own averages as they accumulate. */
const STATS_KEY = 'stats/cu2';
export const DEFAULT_CU: Record<string, number> = { outline: 3.1, slide: 0.3, slide_edit: 0.3, wrapup: 0.35, repair: 0.1 };

let stats: CuStats = {};
export async function loadStats() {
  stats = (await storageGet<CuStats>(STATS_KEY).catch(() => undefined)) ?? {};
  return stats;
}
export function recordStat(step: string, cu: number) {
  if (!(cu > 0)) return;
  const s = stats[step] ?? { n: 0, avg: 0 };
  const n = Math.min(s.n + 1, 30);
  stats[step] = { n, avg: s.avg + (cu - s.avg) / n };
  storageSet(STATS_KEY, stats).catch(() => {});
}
export function estimate(step: string, count = 1): number {
  const per = stats[step]?.n ? stats[step].avg : DEFAULT_CU[step] ?? 0.5;
  return per * count;
}
