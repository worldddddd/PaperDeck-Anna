import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import JSZip from 'jszip';
import { firstObject, looseObjects, NdjsonReader, parseJsonLoose } from '../src/pipeline/json';
import { extractNumbers, missingNumbers } from '../src/checks/numbers';
import { findQuote, formatRefs, resolveSources } from '../src/checks/sources';
import { cleanAuthors, normalizeContent, normalizeTiming } from '../src/pipeline/run';
import { bodySlideCount } from '../src/pipeline/prompts';
import { fitSize, wrapLines } from '../src/layouts/fit';
import { renderSlide } from '../src/layouts';
import { buildPptx } from '../src/export/pptx';
import { buildScriptDocx, scriptFileName, slidePoints } from '../src/export/script';
import { fontFace, resolveFont, SLIDE_W, THEMES, themeById } from '../src/layouts/model';
import type { Deck, Figure, PaperDigest, Slide } from '../src/schema/deck';

describe('json extraction', () => {
  it('finds the first balanced object through fences and chatter', () => {
    expect(firstObject('Sure! ```json\n{"a":{"b":"}"}}\n``` done')).toBe('{"a":{"b":"}"}}');
    expect(parseJsonLoose('```json\n{"x":[1,2,],}\n```').value).toEqual({ x: [1, 2] });
    expect(parseJsonLoose('no json here').error).toBeTruthy();
  });
  it('finds outline objects however the model lays them out', () => {
    const want = [{ t: 'a' }, { t: 'b', p: ['{x'] }];
    for (const s of ['{"t":"a"}\n{"t":"b","p":["{x"]}', JSON.stringify(want), '```json\n' + JSON.stringify(want, null, 2) + '\n```', JSON.stringify({ slides: want }), '<think>{"t":"no"}</think>\n' + JSON.stringify(want)]) expect(looseObjects(s)).toEqual(want);
    expect(looseObjects('sorry')).toEqual([]);
  });
  it('reads streamed NDJSON incrementally', () => {
    const r = new NdjsonReader<{ t: string }>();
    expect(r.push('{"t":"a"}\n{"t":')).toEqual([{ t: 'a' }]);
    expect(r.push('{"t":"a"}\n{"t":"b"}\n')).toEqual([{ t: 'b' }]);
    expect(r.push('{"t":"a"}\n{"t":"b"}\n{"t":"c"}', true)).toEqual([{ t: 'c' }]);
  });
});

describe('number check', () => {
  const corpus = 'LLaMA-13B outperforms GPT-3 (175B) on most benchmarks; 63.4% on MMLU, trained on 1,400B tokens with 2048 A100.';
  it('extracts meaningful numbers', () => {
    expect(extractNumbers('从 7B 到 65B，MMLU 63.4%，共 3 步')).toEqual(expect.arrayContaining(['7', '65', '63.4']));
  });
  it('flags numbers that are not in the paper', () => {
    expect(missingNumbers('MMLU 达到 63.4%，GPT-3 有 175B 参数', corpus)).toEqual([]);
    expect(missingNumbers('MMLU 达到 68.9%', corpus)).toEqual(['68.9']);
    expect(missingNumbers('1400B tokens', corpus)).toEqual([]);
  });
});

const digest: PaperDigest = {
  title: 'T',
  authors: '',
  abstract: 'abs',
  pageCount: 5,
  totalChars: 0,
  figures: [],
  sections: [
    {
      id: 's2.1',
      number: '2.1',
      title: 'Data',
      page: 2,
      text: 'Our training dataset is a mixture of several sources. CommonCrawl is preprocessed with the CCNet pipeline and deduplicated at the line level.',
      breaks: [{ at: 60, page: 3 }],
    },
  ],
};

describe('sources', () => {
  it('locates quotes and derives the page from where they are found', () => {
    expect(findQuote(digest.sections[0].text, 'mixture of several sources')).toBeGreaterThan(0);
    const { refs, unverified } = resolveSources([{ s: 's2.1', q: 'preprocessed with the CCNet pipeline' }], digest, ['s2.1']);
    expect(unverified).toBe(0);
    expect(refs[0]).toMatchObject({ page: 3, section: '2.1' });
  });
  it('falls back to the section page when a quote cannot be found', () => {
    const { refs, unverified } = resolveSources([{ s: 's2.1', q: 'this sentence is not in the paper at all' }], digest, ['s2.1']);
    expect(unverified).toBe(1);
    expect(refs[0]).toEqual({ page: 2, section: '2.1' });
    expect(formatRefs(refs)).toBe('p.2 §2.1');
  });
});

describe('content normalisation', () => {
  const figs: Figure[] = [{ id: 'fig1', kind: 'figure', label: 'Figure 1', page: 3, caption: 'c' }];
  it('falls back to bullets when the figure does not exist', () => {
    const r = normalizeContent('figure_bullets', { figureId: 'fig9', bullets: ['a', 'b'] }, figs, undefined);
    expect(r.layout).toBe('bullets');
    expect(r.content).toEqual({ bullets: ['a', 'b'] });
  });
  it('pads ragged tables and truncates large ones with a warning', () => {
    const rows = Array.from({ length: 9 }, (_, i) => [`m${i}`, i]);
    const r = normalizeContent('table', { columns: ['Model', 'Acc', 'F1'], rows, highlightRow: 20 }, figs, undefined);
    expect(r.content!.rows).toHaveLength(6);
    expect(r.content!.rows[0]).toEqual(['m0', '0', '']);
    expect(r.content!.highlightRow).toBeNull();
    expect(r.warnings.length).toBe(1);
  });
  it('reports schema errors for unusable output', () => {
    expect(normalizeContent('metrics', { items: [] }, figs, undefined).error).toBeTruthy();
  });
  it('scales planned seconds to the talk length', () => {
    const slides = [{ seconds: 120 }, { seconds: 120 }, { seconds: 60 }] as Slide[];
    normalizeTiming(slides, 150);
    expect(slides.reduce((n, s) => n + s.seconds, 0)).toBeGreaterThanOrEqual(145);
    expect(slides.reduce((n, s) => n + s.seconds, 0)).toBeLessThanOrEqual(155);
    expect(bodySlideCount(15)).toBe(12);
    expect(bodySlideCount(3)).toBe(4);
  });
});

describe('text fitting', () => {
  it('wraps CJK by character and latin by word', () => {
    expect(wrapLines('一二三四五六', 3)).toBe(2);
    expect(wrapLines('hello world hello world', 6)).toBe(2);
    expect(wrapLines('hello world hello world', 4)).toBe(4);
  });
  it('shrinks the font for long text and flags overflow', () => {
    const short = fitSize([{ text: '短' }], 5, 1, 28, 12);
    const long = fitSize([{ text: '很长的文字'.repeat(40) }], 5, 1, 28, 12);
    expect(short.size).toBe(28);
    expect(long.overflow).toBe(true);
  });
});

describe('recorded decks (real staging output)', () => {
  for (const file of ['fixtures/deck-llama-zh.json', 'fixtures/deck-cot-en.json']) {
    const deck = JSON.parse(readFileSync(file, 'utf8')) as Deck;
    it(`${file}: every slide is ready, sourced and fits`, () => {
      deck.slides.forEach((s, i) => {
        expect(s.status).toBe('ready');
        const r = renderSlide(deck, s, i + 1);
        expect(r.els.length).toBeGreaterThan(0);
        expect(r.overflow, `slide ${i + 1} overflows`).toBe(false);
      });
      expect(deck.slides.filter((s) => s.sources.length).length).toBeGreaterThan(deck.slides.length * 0.7);
    });
    it(`${file}: exports a valid pptx with notes`, async () => {
      const bytes = await buildPptx(deck);
      const zip = await JSZip.loadAsync(bytes);
      const slides = Object.keys(zip.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f));
      const notes = Object.keys(zip.files).filter((f) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(f));
      expect(slides).toHaveLength(deck.slides.length);
      expect(notes.length).toBe(deck.slides.length);
      const tableSlide = deck.slides.findIndex((s) => s.layout === 'table');
      if (tableSlide >= 0) expect(await zip.file(`ppt/slides/slide${tableSlide + 1}.xml`)!.async('string')).toContain('<a:tbl>');
    });
  }
});

describe('cleanAuthors', () => {
  it('drops affiliation marks and restores separators', () => {
    expect(cleanAuthors('Hugo Touvron∗, Thibaut Lavril∗ Edouard Grave∗', 'zh')).toBe('Hugo Touvron, Thibaut Lavril, Edouard Grave');
  });
  it('shortens long author lists', () => {
    expect(cleanAuthors('A One1, B Two2, C Three, D Four and E Five', 'en')).toBe('A One, B Two, C Three et al.');
  });
});

describe('themes', () => {
  const deck = JSON.parse(readFileSync('fixtures/deck-llama-zh.json', 'utf8')) as Deck;
  for (const t of THEMES) {
    it(`${t.id}: every recorded slide fits and stays on the canvas`, async () => {
      const d = { ...deck, meta: { ...deck.meta, theme: t.id } };
      d.slides.forEach((s, i) => {
        const r = renderSlide(d, s, i + 1);
        expect(r.overflow, `slide ${i + 1} overflows`).toBe(false);
        for (const e of r.els) if (e.t === 'text' && e.role) expect(e.x + e.w, `slide ${i + 1} ${e.role}`).toBeLessThanOrEqual(SLIDE_W + 0.01);
      });
      expect((await buildPptx(d)).length).toBeGreaterThan(1000);
    });
  }
  it('maps retired theme ids to the quiet theme', () => {
    expect(themeById('violet').id).toBe('ink');
    expect(themeById('forest').id).toBe('ink');
  });
});

describe('font choice', () => {
  const deck = JSON.parse(readFileSync('fixtures/deck-llama-zh.json', 'utf8')) as Deck;
  it('writes the chosen Latin and East Asian faces into the pptx', async () => {
    const d = { ...deck, meta: { ...deck.meta, theme: 'night', fonts: { head: 'kaiti', body: 'custom:LXGW "WenKai"' } } };
    const zip = await JSZip.loadAsync(await buildPptx(d));
    const xml = await zip.file('ppt/slides/slide3.xml')!.async('string');
    expect(xml).toContain('<a:latin typeface="Palatino Linotype"');
    expect(xml).toContain('<a:ea typeface="KaiTi"');
    expect(xml).toContain('<a:ea typeface="LXGW WenKai"');
    expect(xml).not.toContain('::');
  });
  it('falls back to the theme when a choice is unknown', () => {
    const t = themeById('night');
    expect(fontFace(t, 'head', { head: 'nope' }).latin).toBe('Bahnschrift');
    expect(resolveFont('custom:  ')).toBeUndefined();
  });
});

describe('exports', () => {
  const deck = JSON.parse(readFileSync('fixtures/deck-llama-zh.json', 'utf8')) as Deck;
  it('can leave speaker notes out of the pptx', async () => {
    const zip = await JSZip.loadAsync(await buildPptx(deck, { notes: false }));
    const notes = Object.keys(zip.files).filter((f) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(f));
    const texts = await Promise.all(notes.map((n) => zip.file(n)!.async('string')));
    // pptxgenjs may still write empty notes parts; none may carry the deck's notes.
    const sample = deck.slides.find((s) => s.notes)!.notes.slice(0, 12);
    expect(texts.some((t) => t.includes(sample))).toBe(false);
  });
  it('writes a speaker script docx with every slide, its notes and running time', async () => {
    const zip = await JSZip.loadAsync(await buildScriptDocx(deck));
    const xml = await zip.file('word/document.xml')!.async('string');
    for (const i of deck.slides.keys()) expect(xml).toContain(`第 ${i + 1} 页`);
    const withNotes = deck.slides.find((s) => s.notes)!;
    expect(xml).toContain(withNotes.notes.split('\n')[0].slice(0, 10).replace(/&/g, '&amp;'));
    expect(xml).toContain('讲到这页时约 0:00');
    expect(zip.file('word/styles.xml')).toBeTruthy();
    expect(scriptFileName(deck)).toMatch(/演讲稿\.docx$/);
  });
  it('lists slide points when a slide has no notes', () => {
    const s = deck.slides.find((x) => x.layout === 'metrics')!;
    expect(slidePoints({ ...s, notes: '' }).length).toBeGreaterThan(1);
  });
});

describe('table layout', () => {
  const table = (columns: string[]) => {
    const deck = JSON.parse(readFileSync('src/example/llama-zh.json', 'utf8')) as Deck;
    const s = deck.slides.find((x) => x.layout === 'table')!;
    const slide = { ...s, content: { columns, rows: [['a', '1', '2', '3']], highlightRow: 0, caption: '表注' } } as Slide;
    return renderSlide(deck, slide, 1).els.find((e) => e.t === 'table') as { rowH: number; size: number };
  };
  it('leaves room for a header that wraps, so the caption stays below the table', () => {
    const one = table(['Model', 'A', 'B', 'C']);
    const two = table(['Model', 'Params', 'HumanEval pass@1', 'MBPP pass@1']);
    expect(two.size).toBe(one.size);
    expect(two.rowH).toBeGreaterThan(one.rowH * 1.4);
  });
});
