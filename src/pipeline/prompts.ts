import type { Deck, Figure, Language, LayoutId, PaperDigest, Section, Slide, TalkType } from '../schema/deck';

/**
 * Prompt builders. Kept deliberately compact: the system prompt is resent with
 * every per-slide call, so its length is multiplied by the slide count.
 *
 * How the deck is organised (the part that makes slides read like a researcher
 * made them rather than a template):
 *  - assertion titles: every body slide title is the sentence the audience
 *    should remember, and the slide body is the evidence for it;
 *  - one claim per slide, with the paper's own figure/table/numbers as evidence;
 *  - a talk arc per talk type, opening with "the paper on one slide";
 *  - plain wording: no hype or filler, no "Topic: subtitle" labels.
 */

export const SYSTEM =
  'You turn academic papers into presentation slides. Use ONLY the provided paper text: never invent facts, numbers, datasets or results; if something is not in the text, leave it out. Copy numbers exactly as written. Write like a careful researcher making their own slides: plain and specific, with concrete names, numbers and conditions from the text. No hype or filler words (e.g. 显著/有效/强大/全面/创新性/赋能/助力/进一步, significantly/powerful/novel/comprehensive/leverage/seamless/cutting-edge) unless quoting the paper; no exclamation marks, no emoji, no rhetorical questions. Reply with JSON only, no code fences, no commentary.';

export const TALK_LABEL: Record<TalkType, string> = {
  group_meeting: 'lab group-meeting paper presentation',
  own_work: 'presentation of the speaker’s own work (thesis/defense/progress report)',
  course: 'short course presentation',
};

const TALK_ARC: Record<TalkType, string> = {
  group_meeting:
    'Audience: labmates who have not read the paper. Order: (1) the paper on one slide — problem, key idea, headline result, one line each; (2) the problem and what earlier work misses; (3) the method, figure-first, 1–3 slides; (4) main evidence, one claim per slide, each backed by the paper’s figure, table or numbers; (5) analysis/ablations that explain why it works; (6) limitations.',
  own_work:
    'Audience: advisor/committee; the speaker is an author. Order: (1) the problem and why it matters; (2) research question and concrete, checkable contributions; (3) method; (4) experiments, one claim per slide with its evidence; (5) limitations and next steps.',
  course: 'Audience: classmates new to the area; keep it simple. Order: the problem → the core idea in one picture → one or two key results.',
};

export function langLine(lang: Language) {
  return lang === 'zh'
    ? 'Write all slide text in Simplified Chinese (简体中文); keep technical terms, model and dataset names in English.'
    : 'Write all slide text in English.';
}

export function bulletMax(lang: Language) {
  return lang === 'zh' ? '36 Chinese characters' : '14 words';
}

/** The title rule, shared by outline and slide prompts. */
export function titleRule(lang: Language) {
  const max = lang === 'zh' ? '26 characters' : '12 words';
  const eg =
    lang === 'zh'
      ? '"LLaMA-13B 在多数基准上超过 GPT-3", not "实验结果" or "主要结果：性能对比"'
      : '"LLaMA-13B beats GPT-3 on most benchmarks", not "Results" or "Main results: comparison"';
  return `Title = the slide’s takeaway as one plain sentence a listener could repeat (≤ ${max}), e.g. ${eg}. Never a bare topic label (background/method/results/summary) and never "Topic: subtitle".`;
}

/** Body slide count from talk length: ~0.8 slide per minute, plus title/closing/QA added by code. */
export function bodySlideCount(minutes: number): number {
  return Math.max(4, Math.min(24, Math.round(minutes * 0.8)));
}

function clip(s: string, n: number) {
  s = s.replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n) + '…' : s;
}

/* ------------------------------ outline ----------------------------- */

/**
 * The planner sees only the first ~220 characters of each section (that is what keeps this call
 * cheap), so it must plan rather than report: asked for "evidence", it fills in numbers from
 * memory, and the per-slide calls then copy them. Results are written by the per-slide calls,
 * which get the full section and table text.
 */
export function outlinePrompt(d: PaperDigest, talk: TalkType, minutes: number, lang: Language, n: number): string {
  const totalSec = Math.round(minutes * 60 * 0.88);
  const secs = d.sections.map((s) => `[${s.id}] ${s.title} (p.${s.page}): ${clip(s.text, 220)}`).join('\n');
  const figs = d.figures.map((f) => `[${f.id}] p.${f.page} ${clip(f.caption, 140)}`).join('\n') || '(none detected)';
  const dividers = minutes >= 20 ? 'section (divider before a major part; at most 2), ' : '';
  return `Plan a ${minutes}-minute ${TALK_LABEL[talk]} about the paper below as exactly ${n} body slides (a title slide and a closing slide are added automatically, do not include them).
${TALK_ARC[talk]}
${langLine(lang)}
${titleRule(lang)}

Output NDJSON: exactly ${n} lines, one JSON object per line, nothing else:
{"t":"slide title","l":"layout","p":["what this slide covers and where it is","…"],"s":["section id"],"f":"figure id or empty","sec":seconds}
Layouts: ${dividers}bullets, figure (one figure/table image + ≤2 takeaways), figure_bullets (image left, bullets right), two_column (a real comparison, e.g. prior work vs. this paper), table (re-typeset the key rows of a results table; f = that table id), metrics (2–4 headline numbers), pipeline (method steps), quote (one key definition or claim).
Rules: one claim per slide; every slide cites 1–2 section ids from the list; back claims with the paper’s figures/tables (each id at most once) — prefer figure/table/metrics for results and figure/pipeline for the method; bullets-only slides at most ${Math.max(1, Math.round(n / 4))}; p has 2–3 short phrases naming what to cover and where to find it${dividers ? ' ([] for section dividers)' : ''}; seconds add up to about ${totalSec}.
You see only the opening of each section plus the captions; whoever writes a slide gets the full text and tables. So plan, do not report:
- No number, ranking, comparison outcome or mechanism in t or p unless it is stated below. Never fill one in from memory, even if you know this paper.
- If the result is not visible below, p names what to look up, ${lang === 'zh' ? 'e.g. "所提方法与最强基线的差距（tab2）", not "所提方法准确率达 X%，超过基线"' : 'e.g. "gap to the strongest baseline (tab2)", not "the method reaches X%, beating the baseline"'}; and t claims only what the abstract, section openings or captions support.

PAPER: ${d.title}
ABSTRACT: ${clip(d.abstract, 1400)}
SECTIONS:
${secs}
FIGURES & TABLES:
${figs}`;
}

/* ------------------------------ slides ------------------------------ */

const BULLET_STYLE = 'each bullet a complete short statement with a concrete detail; no "Label: text" prefixes';

const LAYOUT_SPEC: Partial<Record<LayoutId, (lang: Language, fid: string) => string>> = {
  bullets: (l) => `{"bullets":["…"]} — 3–4 bullets, each ≤ ${bulletMax(l)}; ${BULLET_STYLE}`,
  figure: (l, fid) => `{"figureId":"${fid}","takeaways":["…"]} — 1–2 takeaways saying what to see in the figure, each ≤ ${bulletMax(l)}`,
  figure_bullets: (l, fid) => `{"figureId":"${fid}","bullets":["…"]} — 2–3 bullets that read the figure for the audience (which curve/column, what it shows), each ≤ ${bulletMax(l)}; ${BULLET_STYLE}`,
  two_column: (l) => `{"left":{"heading":"…","bullets":["…"]},"right":{"heading":"…","bullets":["…"]}} — headings name the two things compared (≤ ${l === 'zh' ? '12 characters' : '5 words'}); 2–3 bullets per side, parallel to each other, each ≤ ${bulletMax(l)}`,
  table: () =>
    `{"columns":["…"],"rows":[["…"]],"highlightRow":0,"caption":"…"} — at most 6 rows × 6 columns chosen from the table text; copy every cell value exactly; highlightRow = index of the paper’s own method row or null; caption = one sentence saying what to compare`,
  metrics: (l) => `{"items":[{"value":"…","label":"…"}]} — 2–4 headline numbers copied exactly from the text (value ≤ 10 chars); each label says exactly what the number measures (model + metric/dataset), label ≤ ${l === 'zh' ? '16 characters' : '6 words'}`,
  pipeline: (l) => `{"steps":[{"name":"…","desc":"…"}]} — 3–5 method steps in order; name ≤ ${l === 'zh' ? '8 characters' : '3 words'}, desc ≤ ${l === 'zh' ? '24 characters' : '10 words'} saying what the step does to its input`,
  quote: (l) => `{"text":"…","attribution":"…"} — one key definition or claim from the paper, ≤ ${l === 'zh' ? '80 characters' : '35 words'}; attribution like "§3.2"`,
};

export function notesBudget(lang: Language, seconds: number) {
  return lang === 'zh' ? `${Math.round(seconds * 4)} Chinese characters` : `${Math.round(seconds * 2.3)} words`;
}

export interface SlideJob {
  deck: Deck;
  digest: PaperDigest;
  slide: Slide;
  index: number; // 1-based position in deck
  instruction?: string; // single-slide ops: rewrite / simplify / switch layout
}

export function sourceText(digest: PaperDigest, ids: string[], budget = 5200): { text: string; used: Section[] } {
  const want = ids.length ? ids : [digest.sections[0]?.id].filter(Boolean) as string[];
  const used = want.map((id) => digest.sections.find((s) => s.id === id)).filter(Boolean) as Section[];
  if (!used.length && digest.sections.length) used.push(digest.sections[0]);
  const per = Math.floor(budget / Math.max(1, used.length));
  const text = used.map((s) => `[${s.id}] ${s.title}\n${clip(s.text || digest.abstract, per)}`).join('\n\n');
  return { text, used };
}

export function slidePrompt(job: SlideJob, fig: Figure | undefined): string {
  const { deck, digest, slide, index } = job;
  const lang = deck.meta.language;
  const layout = slide.layout;
  const spec = LAYOUT_SPEC[layout]?.(lang, fig?.id ?? '') ?? LAYOUT_SPEC.bullets!(lang, '');
  const { text } = sourceText(digest, slide.plan?.sectionIds ?? []);
  const figLines = fig
    ? `Figure: [${fig.id}] ${clip(fig.caption, 300)}${fig.rawText ? `\nText inside this ${fig.kind} (extracted from the PDF; rows are "cell | cell", chart labels may be scrambled):\n${clip(fig.rawText, layout === 'table' || layout === 'metrics' ? 1800 : 500)}\nOnly use a number from this ${fig.kind} text if it is unambiguous which row/column/series it belongs to; otherwise take numbers and their meaning from the SOURCE TEXT.` : ''}\n`
    : '';
  const others = deck.slides
    .filter((s) => s.id !== slide.id && s.layout !== 'title' && s.layout !== 'closing' && s.layout !== 'qa')
    .map((s) => s.title)
    .join(' / ');
  return `Write slide ${index} of ${deck.slides.length} for a ${deck.meta.minutes}-minute ${TALK_LABEL[deck.meta.talkType]} on "${digest.title}".
Planned title: ${slide.title}
Layout: ${layout}
Planned points: ${(slide.plan?.points ?? []).join(' | ') || '(none)'}
Other slides (do not repeat their content): ${others || '(none)'}
${figLines}${job.instruction ? `Instruction for this version: ${job.instruction}\n` : ''}${langLine(lang)}
Return exactly: {"title":"…","content":${spec.split(' — ')[0]},"notes":"…","sources":[{"s":"section id","q":"exact quote"}]}
title: keep the planned title unless it is not supported by the text. ${titleRule(lang)}
content rules: ${spec.split(' — ')[1] ?? ''}
notes: what the speaker says on this slide, natural spoken style, about ${notesBudget(lang, slide.seconds)}, same language as the slide; ${fig ? 'tell the audience where to look in the figure/table; ' : ''}add what the slide does not say rather than reading it out. ${deck.meta.talkType === 'own_work' ? 'The speaker is an author ("we").' : 'The speaker presents someone else’s paper: say "the authors" (作者), not "we".'} Never overstate: every comparison or "best/outperforms" claim must hold for the exact numbers in the text.
sources: 1–2 items; q = an exact phrase of ≤ 15 words copied verbatim from the source text that supports the slide.
Before you answer, check the title, every bullet, the caption and the notes against the source text and the numbers on this slide. The planned title and points were written without seeing the results: where they contradict the source, rewrite them. A claim such as "outperforms larger models" must hold for every row shown, or name the exception.

SOURCE TEXT:
${text}`;
}

/* ------------------------------ wrap-up ----------------------------- */

const DISCUSSION: Record<TalkType, string> = {
  group_meeting: '1–2 open questions for the group to discuss (a limitation, an untested assumption, or how the idea could apply elsewhere), each ≤ LEN',
  own_work: '1–2 concrete next steps, each ≤ LEN',
  course: 'nothing — return []',
};

export function wrapupPrompt(deck: Deck, digest: PaperDigest, qaCount: number): string {
  const lang = deck.meta.language;
  const pick = (re: RegExp, n: number) =>
    digest.sections
      .filter((s) => re.test(s.title))
      .map((s) => `[${s.id}] ${s.title}\n${clip(s.text, n)}`)
      .join('\n\n');
  const ctx = [
    `ABSTRACT\n${clip(digest.abstract, 1200)}`,
    pick(/conclu|summary/i, 1200),
    pick(/limitation|discussion|future|broader/i, 1000),
    pick(/method|approach|model|architecture/i, 600),
    pick(/experiment|result|evaluation/i, 600),
  ]
    .filter(Boolean)
    .join('\n\n');
  const titles = deck.slides.filter((s) => s.layout !== 'title' && s.layout !== 'closing' && s.layout !== 'qa').map((s) => s.title).join(' / ');
  const len = bulletMax(lang);
  return `Paper: "${digest.title}". Talk: ${deck.meta.minutes}-minute ${TALK_LABEL[deck.meta.talkType]}. Slide titles so far: ${titles}
${langLine(lang)}
Write:
1. closing: 2–3 takeaways for the final slide — the claims the audience should leave with, specific to this paper (not a recap of the slide titles), each ≤ ${len}.
2. discussion: ${DISCUSSION[deck.meta.talkType].replace('LEN', len)}.
${qaCount ? `3. qa: ${qaCount} questions an advisor or audience is likely to ask after this talk (limitations, assumptions, comparisons, cost, generalization), each with 2–3 short answer points grounded in the text. Question ≤ ${lang === 'zh' ? '40 characters' : '18 words'}.\n` : ''}Return exactly: {"closing":["…"],"discussion":["…"]${qaCount ? ',"qa":[{"question":"…","answerPoints":["…"]}]' : ''},"notes":"2–3 sentence spoken wrap-up"}

TEXT:
${ctx}`;
}

export function repairPrompt(bad: string, error: string, layoutSpec: string): string {
  return `This JSON is invalid: ${error}
Fix it so it matches ${layoutSpec}. Return only the corrected JSON.
${bad.slice(0, 3000)}`;
}

export function layoutSpecFor(layout: LayoutId, lang: Language, fid: string) {
  return LAYOUT_SPEC[layout]?.(lang, fid) ?? '';
}
