import { pageAt } from '../pdf/digest';
import type { PaperDigest, SourceRef } from '../schema/deck';

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9一-鿿]+/g, ' ').trim();

/** Locate a model-provided quote inside a section; returns the character offset or -1. */
export function findQuote(haystack: string, quote: string): number {
  if (!quote) return -1;
  const direct = haystack.indexOf(quote);
  if (direct >= 0) return direct;
  // Normalised search, mapped back to an approximate original offset.
  const H = norm(haystack);
  const words = norm(quote).split(' ').filter(Boolean);
  if (words.length < 3) return -1;
  for (const len of [words.length, 8, 6, 5]) {
    if (len > words.length) continue;
    for (let i = 0; i + len <= words.length; i += Math.max(1, Math.floor(len / 2))) {
      const probe = words.slice(i, i + len).join(' ');
      const at = H.indexOf(probe);
      if (at >= 0) return Math.round((at / Math.max(1, H.length)) * haystack.length);
    }
  }
  return -1;
}

/**
 * Turn model sources [{s, q}] into verified SourceRefs: page numbers come from where
 * the quote is actually found, never from the model.
 */
export function resolveSources(raw: unknown, digest: PaperDigest, fallbackIds: string[]): { refs: SourceRef[]; unverified: number } {
  const list = Array.isArray(raw) ? raw : [];
  const refs: SourceRef[] = [];
  let unverified = 0;
  for (const r of list.slice(0, 3)) {
    const sid = String((r as { s?: string; section?: string })?.s ?? (r as { section?: string })?.section ?? '');
    const q = String((r as { q?: string; quote?: string })?.q ?? (r as { quote?: string })?.quote ?? '').trim();
    const sec = digest.sections.find((s) => s.id === sid) ?? digest.sections.find((s) => fallbackIds.includes(s.id));
    if (!sec) continue;
    const at = findQuote(sec.text, q);
    if (at >= 0) refs.push({ page: pageAt(sec, at), section: sec.number ?? sec.title, quote: q });
    else {
      unverified++;
      if (!refs.some((x) => x.section === (sec.number ?? sec.title))) refs.push({ page: sec.page, section: sec.number ?? sec.title });
    }
  }
  if (!refs.length) {
    for (const id of fallbackIds.slice(0, 2)) {
      const sec = digest.sections.find((s) => s.id === id);
      if (sec) refs.push({ page: sec.page, section: sec.number ?? sec.title });
    }
  }
  return { refs, unverified };
}

export function formatRefs(refs: SourceRef[]): string {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const r of refs) {
    const label = `p.${r.page}${r.section ? (/^[\dA-H.]+$/.test(r.section) ? ` §${r.section}` : ` ${r.section}`) : ''}`;
    if (!seen.has(label)) {
      seen.add(label);
      parts.push(label);
    }
  }
  return parts.join(' · ');
}
