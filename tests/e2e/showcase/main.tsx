// Showcase images for the README: the recorded LLaMA deck with real figures cropped from the sample PDF.
// ?view=hero | grid&theme=<id> | fonts
import '../../../src/ui/styles.css';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import pdfUrl from '../../../samples/llama-2302.13971.pdf?url';
import fixture from '../../../fixtures/deck-llama-zh.json';
import { render } from 'preact';
import { SlideView } from '../../../src/ui/SlideView';
import { cropFigure } from '../../../src/pdf/browser';
import { FONT_CHOICES } from '../../../src/layouts/model';
import { cleanAuthors } from '../../../src/pipeline/run';
import type { Deck } from '../../../src/schema/deck';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
const q = new URLSearchParams(location.search);
const view = q.get('view') ?? 'grid';

async function load(): Promise<Deck> {
  const deck = structuredClone(fixture) as unknown as Deck;
  const cover = deck.slides[0].content as { authors: string };
  cover.authors = cleanAuthors(cover.authors, 'zh');
  const bytes = new Uint8Array(await (await fetch(pdfUrl)).arrayBuffer());
  const doc = await pdfjs.getDocument({ data: bytes, isEvalSupported: false }).promise;
  const used = new Set(deck.slides.map((s) => (s.content as { figureId?: string } | null)?.figureId).filter(Boolean));
  for (const f of deck.figures) if (used.has(f.id)) Object.assign(f, await cropFigure(doc, f));
  return deck;
}

const withTheme = (d: Deck, theme: string, fonts?: Deck['meta']['fonts']): Deck => ({ ...d, meta: { ...d.meta, theme, fonts } });
const S = ({ d, i, w }: { d: Deck; i: number; w: number }) => (
  <div class="shot" style={{ width: w }}>
    <SlideView deck={d} slide={d.slides[i - 1]} index={i} width={w} />
  </div>
);
const BG: Record<string, string> = {
  night: 'radial-gradient(1200px 700px at 30% 20%, #1d3338 0%, #0b1518 70%)',
  journal: 'linear-gradient(160deg, #efe6d6, #e2d6c2)',
  swiss: 'linear-gradient(160deg, #f4f4f2, #e4e4e0)',
  mist: 'linear-gradient(160deg, #eef4f2, #f6ead9)',
  ink: 'linear-gradient(160deg, #f3f1ec, #e6e2da)',
};

function Page({ deck }: { deck: Deck }) {
  if (view === 'hero') {
    const n = withTheme(deck, 'journal');
    return (
      <div class="canvas hero" style={{ background: 'linear-gradient(135deg, #f1ece3 0%, #e7dfd2 55%, #dfe7e5 100%)' }}>
        <div class="hero-main">
          <S d={n} i={5} w={960} />
        </div>
        <div class="hero-side">
          <S d={withTheme(deck, 'journal')} i={1} w={450} />
          <S d={withTheme(deck, 'journal')} i={9} w={450} />
          <S d={withTheme(deck, 'journal')} i={7} w={450} />
        </div>
      </div>
    );
  }
  if (view === 'fonts') {
    const picks = ['', 'kaiti', 'heiti', 'gothic'];
    return (
      <div class="canvas fonts" style={{ background: BG.journal }}>
        {picks.map((id) => {
          const d = withTheme(deck, 'journal', id ? { head: id, body: id } : undefined);
          const name = id ? FONT_CHOICES.find((c) => c.id === id)!.name : '跟随主题 · 华文中宋 · Georgia';
          return (
            <figure>
              <S d={d} i={5} w={720} />
              <figcaption>{name}</figcaption>
            </figure>
          );
        })}
      </div>
    );
  }
  const t = q.get('theme') ?? 'journal';
  const d = withTheme(deck, t);
  return (
    <div class={`canvas grid ${t === 'night' ? 'dark' : ''}`} style={{ background: BG[t] }}>
      {[1, 2, 5, 7, 9, 14].map((i) => (
        <S d={d} i={i} w={496} />
      ))}
    </div>
  );
}

const css = document.createElement('style');
css.textContent = `
body{margin:0} .canvas{box-sizing:border-box;width:1600px}
.shot{border-radius:10px;overflow:hidden;box-shadow:0 1px 0 rgba(0,0,0,.04),0 18px 48px rgba(20,24,28,.22),0 4px 12px rgba(20,24,28,.12)}
.shot .slide-frame{display:block} .grid.dark .shot{box-shadow:0 0 0 1px rgba(255,255,255,.09),0 18px 48px rgba(0,0,0,.45)}
.grid{display:grid;grid-template-columns:repeat(3,496px);gap:28px;padding:40px 40px;justify-content:center}
.hero{display:flex;gap:40px;padding:48px 50px;align-items:center;height:900px}
.hero-side{display:flex;flex-direction:column;gap:22px}
.fonts{display:grid;grid-template-columns:repeat(2,720px);gap:28px 40px;padding:40px 60px;justify-content:center}
.fonts figure{margin:0}.fonts figcaption{margin-top:12px;font:500 18px "Microsoft YaHei",sans-serif;color:#3b352d;text-align:center}
`;
document.head.append(css);
load().then((deck) => {
  render(<Page deck={deck} />, document.getElementById('app')!);
  setTimeout(() => document.body.setAttribute('data-ready', '1'), 600);
});
