import { z } from 'zod';

/* ------------------------------------------------------------------ *
 * Deck JSON — the single contract between the AI pipeline, the
 * preview, storage and the .pptx exporter. The model only ever fills
 * `content` for a fixed set of layouts; it never touches styling.
 * ------------------------------------------------------------------ */

export const TALK_TYPES = ['group_meeting', 'own_work', 'course'] as const;
export type TalkType = (typeof TALK_TYPES)[number];
export const LANGUAGES = ['zh', 'en'] as const;
export type Language = (typeof LANGUAGES)[number];

export const LAYOUT_IDS = [
  'title',
  'section',
  'bullets',
  'figure',
  'figure_bullets',
  'two_column',
  'table',
  'metrics',
  'pipeline',
  'quote',
  'qa',
  'closing',
] as const;
export type LayoutId = (typeof LAYOUT_IDS)[number];

/** Layouts the model may choose for body slides (title/qa/closing are placed by code). */
export const BODY_LAYOUTS: LayoutId[] = [
  'section',
  'bullets',
  'figure',
  'figure_bullets',
  'two_column',
  'table',
  'metrics',
  'pipeline',
  'quote',
];

const str = (max: number) => z.string().trim().min(1).max(max * 3); // hard cap; soft caps live in LIMITS
const bullets = (min: number, max: number) => z.array(z.string().trim().min(1)).min(min).max(max + 2);

export const contentSchemas = {
  title: z.object({ subtitle: z.string().default(''), authors: z.string().default(''), venue: z.string().default('') }),
  section: z.object({ subtitle: z.string().default('') }),
  bullets: z.object({ bullets: bullets(1, 5) }),
  figure: z.object({ figureId: z.string(), takeaways: bullets(0, 3).default([]) }),
  figure_bullets: z.object({ figureId: z.string(), bullets: bullets(1, 4) }),
  two_column: z.object({
    left: z.object({ heading: str(20), bullets: bullets(1, 4) }),
    right: z.object({ heading: str(20), bullets: bullets(1, 4) }),
  }),
  table: z.object({
    columns: z.array(z.string()).min(2).max(8),
    rows: z.array(z.array(z.union([z.string(), z.number()]).transform(String))).min(1).max(10),
    highlightRow: z.number().int().min(0).nullish(),
    caption: z.string().default(''),
  }),
  metrics: z.object({
    items: z.array(z.object({ value: str(12), label: str(30) })).min(2).max(4),
  }),
  pipeline: z.object({
    steps: z.array(z.object({ name: str(16), desc: z.string().default('') })).min(2).max(6),
  }),
  quote: z.object({ text: str(120), attribution: z.string().default('') }),
  qa: z.object({
    items: z.array(z.object({ question: str(60), answerPoints: bullets(1, 3) })).min(1).max(5),
  }),
  closing: z.object({ takeaways: bullets(1, 4), discussion: z.array(z.string().trim().min(1)).max(3).default([]) }),
} satisfies Record<LayoutId, z.ZodTypeAny>;

export type ContentOf<L extends LayoutId> = z.infer<(typeof contentSchemas)[L]>;
export type LayoutContent = { [L in LayoutId]: ContentOf<L> }[LayoutId];

/** Soft limits — told to the model and enforced by the validator (truncate + warn). */
export const LIMITS = {
  bulletChars: { zh: 40, en: 90 },
  maxBullets: { bullets: 5, figure: 3, figure_bullets: 4, two_column: 4, closing: 4 },
  tableRows: 6,
  tableCols: 6,
  quoteChars: { zh: 80, en: 180 },
};

export const sourceRefSchema = z.object({
  page: z.coerce.number().int().min(1),
  section: z.string().nullish().transform((s) => s || undefined),
  quote: z.string().nullish().transform((s) => s || undefined),
});
export interface SourceRef {
  page: number;
  section?: string;
  quote?: string;
}

export type SlideStatus = 'outline' | 'generating' | 'ready' | 'error';

export interface Slide {
  id: string;
  layout: LayoutId;
  title: string;
  content: LayoutContent | null; // null until generated
  notes: string;
  seconds: number;
  sources: SourceRef[];
  status: SlideStatus;
  warnings?: string[];
  /** Outline-stage plan, kept so a single slide can be regenerated. */
  plan?: { points: string[]; sectionIds: string[]; figureId?: string };
  error?: string;
}

export interface Figure {
  id: string; // 'fig3' | 'tab2'
  kind: 'figure' | 'table';
  label: string; // 'Figure 3'
  page: number;
  caption: string;
  /** Crop box in PDF points (x0, y0 top-left, x1, y1), page coordinate system with y down. */
  bbox?: [number, number, number, number];
  /** JPEG/PNG data URL of the crop (kept in storage under its own key). */
  image?: string;
  width?: number;
  height?: number;
  /** Text found inside the crop box (table cells, axis labels) — lets the model copy real numbers. */
  rawText?: string;
}

export interface UsageCall {
  step: string;
  cu: number;
  at: string;
  model?: string;
  inTok?: number;
  outTok?: number;
}

export interface Deck {
  id: string;
  schemaVersion: 1;
  createdAt: string;
  updatedAt: string;
  meta: {
    title: string;
    paperTitle: string;
    authors?: string;
    talkType: TalkType;
    minutes: number;
    language: Language;
    withQa: boolean;
    theme: string;
    /** Font overrides: FONT_CHOICES ids or "custom:<name>"; empty = the theme's own. */
    fonts?: { head?: string; body?: string };
  };
  source: { fileName: string; pageCount: number };
  figures: Figure[];
  slides: Slide[];
  usage: { totalCu: number; calls: UsageCall[] };
}

/* ---------- Paper digest (output of the PDF parser, 0 CU) ---------- */

export interface Section {
  id: string; // 's1', 's3.2'
  number?: string; // '3.2'
  title: string;
  page: number; // first page
  text: string;
  /** Character offsets where a new PDF page starts inside `text`. */
  breaks?: { at: number; page: number }[];
}

export interface PaperDigest {
  title: string;
  authors: string;
  abstract: string;
  sections: Section[];
  figures: Figure[];
  pageCount: number;
  truncatedNote?: string; // e.g. "已截去参考文献与附录（p.11–27）"
  totalChars: number;
}
