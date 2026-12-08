import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractPages } from '../src/pdf/extract';
import { buildDigest, pageAt } from '../src/pdf/digest';

describe('PDF digest on the bundled sample paper (LLaMA, two-column)', async () => {
  const data = new Uint8Array(readFileSync('samples/llama-2302.13971.pdf'));
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false, verbosity: 0 }).promise;
  const d = buildDigest(await extractPages(doc as never));

  it('finds title, abstract and stops at the references', () => {
    expect(d.title).toBe('LLaMA: Open and Efficient Foundation Language Models');
    expect(d.abstract).toMatch(/^We introduce LLaMA/);
    expect(d.truncatedNote).toContain('p.12');
  });
  it('recovers the numbered section tree in reading order', () => {
    const ids = d.sections.map((s) => s.id);
    expect(ids.slice(0, 6)).toEqual(['s1', 's2', 's2.1', 's2.2', 's2.3', 's2.4']);
    expect(ids).toContain('s3.6');
    expect(ids).toContain('s8');
    const s21 = d.sections.find((s) => s.id === 's2.1')!;
    expect(pageAt(s21, s21.text.length - 1)).toBe(3); // section continues onto page 3
  });
  it('detects every figure/table caption with a crop box and table text', () => {
    expect(d.figures.filter((f) => f.kind === 'figure').map((f) => f.id)).toEqual(['fig1', 'fig2']);
    expect(d.figures.filter((f) => f.kind === 'table')).toHaveLength(15);
    const tab3 = d.figures.find((f) => f.id === 'tab3')!;
    expect(tab3.bbox![2] - tab3.bbox![0]).toBeGreaterThan(400); // full-width table
    expect(tab3.rawText).toContain('85.3');
    expect(d.figures.find((f) => f.id === 'tab2')!.caption).toContain('Model sizes');
  });
});
