/**
 * Number check: every number that appears on a slide should appear somewhere in the
 * paper text we have (sections, captions, text inside tables). Missing ones become
 * warnings on the slide — the model is told to copy numbers, this verifies it did.
 */

const NUM_RE = /(?<![\w.])[-+−]?\d+(?:[.,]\d+)*(?:\s?%|×|x\b|[kKMBT]\b)?/g;

export function extractNumbers(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(NUM_RE)) {
    const raw = m[0].trim();
    const core = raw.replace(/^[-+−]/, '').replace(/\s?%|×|x$|[kKMBT]$/, '');
    // Ignore trivial integers (step counts, list numbers, years are checked too but 1–10 are noise).
    const hasUnit = core !== raw.replace(/^[-+−]/, '');
    if (!hasUnit && (/^\d$/.test(core) || /^10$/.test(core))) continue;
    out.add(core);
  }
  return [...out];
}

export function normalizeCorpus(text: string): string {
  return text.replace(/−/g, '-').replace(/(\d),(\d{3})/g, '$1$2');
}

export function missingNumbers(slideText: string, corpus: string): string[] {
  const c = normalizeCorpus(corpus);
  return extractNumbers(normalizeCorpus(slideText)).filter((n) => {
    const plain = n.replace(/,(\d{3})/g, '$1');
    if (c.includes(plain)) return false;
    // 0.5 vs .5, 87.30 vs 87.3
    if (plain.includes('.') && c.includes(plain.replace(/0+$/, '').replace(/\.$/, ''))) return false;
    if (plain.startsWith('0.') && c.includes(plain.slice(1))) return false;
    return true;
  });
}
