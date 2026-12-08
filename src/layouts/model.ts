/**
 * Slide element model shared by the HTML preview and the .pptx exporter.
 * Units: inches on a 13.333 × 7.5 (16:9) canvas; font sizes in points.
 */

export const SLIDE_W = 13.333;
export const SLIDE_H = 7.5;

export type ThemeStyle = 'night' | 'journal' | 'swiss' | 'mist' | 'quiet';

export interface Theme {
  id: string;
  name: string;
  /** Decides decorations, title treatment, cover and section pages. */
  style: ThemeStyle;
  dark: boolean;
  bg: string;
  text: string;
  muted: string;
  accent: string;
  accentSoft: string;
  panel: string;
  line: string;
  /** Text drawn on an accent fill. */
  onAccent: string;
  /** Second, quieter decoration colour. */
  accent2: string;
  /** Headline face: serif (Georgia) or sans. */
  serif: boolean;
}

/**
 * Deck themes. Each is a complete visual system, not a palette swap: the
 * style id picks the cover, section page, title treatment and decorations
 * in layouts/index.ts. All decoration is native shapes, so the .pptx stays editable.
 */
export const THEMES: Theme[] = [
  {
    id: 'journal', name: '期刊 · 衬线赭红', style: 'journal', dark: false, serif: true,
    bg: 'F4EFE5', text: '1E1A16', muted: '6F6658', accent: 'B4462B', accentSoft: 'EEDDD2', panel: 'EBE4D6', line: 'D3C9B6', onAccent: 'FBF7F0', accent2: '2E4A43',
  },
  {
    id: 'night', name: '夜读 · 深色琥珀', style: 'night', dark: true, serif: false,
    bg: '0F1C20', text: 'F1ECE2', muted: '8EA1A3', accent: 'E9A23B', accentSoft: '33301F', panel: '172A2F', line: '2A4046', onAccent: '0F1C20', accent2: '3E6A6B',
  },
  {
    id: 'swiss', name: '瑞士 · 黑白红', style: 'swiss', dark: false, serif: false,
    bg: 'FFFFFF', text: '111111', muted: '6B6B6B', accent: 'E2381F', accentSoft: 'FCE6E1', panel: 'F2F2F0', line: 'D9D9D6', onAccent: 'FFFFFF', accent2: 'EDEDEA',
  },
  {
    id: 'mist', name: '晨雾 · 浅色青', style: 'mist', dark: false, serif: false,
    bg: 'F3F5F4', text: '14232A', muted: '5D6E73', accent: '0E7069', accentSoft: 'D7EBE7', panel: 'FFFFFF', line: 'D5DEDC', onAccent: 'FFFFFF', accent2: 'F4D3A8',
  },
  {
    id: 'ink', name: '素白 · 墨蓝', style: 'quiet', dark: false, serif: false,
    bg: 'FFFFFF', text: '1F1B16', muted: '6E665B', accent: '2B4C8C', accentSoft: 'EAEEF5', panel: 'F6F4EF', line: 'DDD7CC', onAccent: 'FFFFFF', accent2: 'DDD7CC',
  },
];

export const DEFAULT_THEME = 'journal';

export function themeById(id: string | undefined): Theme {
  return THEMES.find((t) => t.id === id) ?? THEMES.find((t) => t.id === 'ink')!;
}

export type FontKind = 'head' | 'body' | 'mono' | 'display' | 'serif' | 'kai';

export interface Face {
  /** Latin face written to the .pptx. */
  latin: string;
  /** East Asian face written to the .pptx (PowerPoint uses it for CJK characters). */
  ea: string;
  /** CSS stack for the preview: Latin first, then CJK, so the browser picks per glyph. */
  css: string;
  /** Latin glyph width relative to Arial, used when fitting text. */
  widthK: number;
}

/**
 * Fonts that ship with Windows and/or Office (so the .pptx looks the same on
 * the presenter's machine); CSS stacks add macOS equivalents for the preview.
 */
const EA = {
  yahei: { pptx: 'Microsoft YaHei', css: '"Microsoft YaHei","微软雅黑","PingFang SC","Hiragino Sans GB","Noto Sans SC","Noto Sans CJK SC"' },
  dengxian: { pptx: 'DengXian', css: '"DengXian","等线","PingFang SC","Microsoft YaHei","微软雅黑","Noto Sans SC"' },
  heiti: { pptx: 'SimHei', css: '"SimHei","黑体","Heiti SC","STHeiti","Microsoft YaHei"' },
  zhongsong: { pptx: 'STZhongsong', css: '"STZhongsong","华文中宋","Songti SC","Noto Serif SC","Source Han Serif SC","思源宋体 CN","SimSun","宋体"' },
  songti: { pptx: 'SimSun', css: '"SimSun","宋体","Songti SC","STSong","Noto Serif SC"' },
  kai: { pptx: 'KaiTi', css: '"KaiTi","楷体","STKaiti","华文楷体","Kaiti SC"' },
  fangsong: { pptx: 'FangSong', css: '"FangSong","仿宋","STFangsong","华文仿宋","FangSong SC"' },
  notoserif: { pptx: 'Noto Serif SC', css: '"Noto Serif SC","Source Han Serif SC","思源宋体 CN","思源宋体","Songti SC","SimSun"' },
  notosans: { pptx: 'Noto Sans SC', css: '"Noto Sans SC","Source Han Sans SC","思源黑体","PingFang SC","Microsoft YaHei"' },
  wenkai: { pptx: 'LXGW WenKai', css: '"LXGW WenKai","霞鹜文楷","KaiTi","楷体","Kaiti SC"' },
} as const;

const LATIN = {
  segoe: { pptx: 'Segoe UI', css: '"Segoe UI","Helvetica Neue",-apple-system', k: 1.0 },
  bahn: { pptx: 'Bahnschrift', css: '"Bahnschrift","DIN Alternate","DIN Condensed","Segoe UI"', k: 0.92 },
  georgia: { pptx: 'Georgia', css: 'Georgia,"Iowan Old Style","Times New Roman"', k: 1.08 },
  palatino: { pptx: 'Palatino Linotype', css: '"Palatino Linotype",Palatino,"Book Antiqua","Iowan Old Style"', k: 1.05 },
  garamond: { pptx: 'Garamond', css: 'Garamond,"EB Garamond","Adobe Garamond Pro","Times New Roman"', k: 0.95 },
  arial: { pptx: 'Arial', css: '"Helvetica Neue",Helvetica,Arial', k: 1.0 },
  franklin: { pptx: 'Franklin Gothic Medium', css: '"Franklin Gothic Medium","Franklin Gothic","Helvetica Neue",Arial', k: 0.98 },
  black: { pptx: 'Arial Black', css: '"Arial Black","Helvetica Neue",Helvetica', k: 1.2 },
  gothic: { pptx: 'Century Gothic', css: '"Century Gothic","Avenir Next",Futura,"Segoe UI"', k: 1.12 },
  mono: { pptx: 'Consolas', css: 'Consolas,"SF Mono",Menlo', k: 1.0 },
} as const;

type L = keyof typeof LATIN;
type E = keyof typeof EA;
const face = (l: L, e: E, generic = 'sans-serif'): Face => ({ latin: LATIN[l].pptx, ea: EA[e].pptx, css: `${LATIN[l].css},${EA[e].css},${generic}`, widthK: LATIN[l].k });

const FONTS: Record<ThemeStyle, Record<'head' | 'body' | 'display', Face>> = {
  night: { head: face('bahn', 'yahei'), body: face('segoe', 'yahei'), display: face('bahn', 'yahei') },
  journal: { head: face('georgia', 'zhongsong', 'serif'), body: face('georgia', 'zhongsong', 'serif'), display: face('georgia', 'zhongsong', 'serif') },
  swiss: { head: face('arial', 'yahei'), body: face('arial', 'yahei'), display: face('black', 'yahei') },
  mist: { head: face('gothic', 'dengxian'), body: face('segoe', 'dengxian'), display: face('gothic', 'dengxian') },
  quiet: { head: face('segoe', 'yahei'), body: face('segoe', 'yahei'), display: face('segoe', 'yahei') },
};

/** A font pair the user can pick for titles or body text, overriding the theme's. */
export interface FontChoice {
  id: string;
  name: string;
  /** Short description of the character of the pair. */
  note: string;
  /** Ships with Windows / Office: the .pptx looks the same on the presenter's machine. */
  builtin: boolean;
  face: Face;
}

export const FONT_CHOICES: FontChoice[] = [
  { id: 'yahei', name: '微软雅黑 · Segoe UI', note: '清晰稳妥', builtin: true, face: face('segoe', 'yahei') },
  { id: 'dengxian', name: '等线 · Segoe UI', note: '轻盈现代', builtin: true, face: face('segoe', 'dengxian') },
  { id: 'bahn', name: '微软雅黑 · Bahnschrift', note: '工业感、窄体数字', builtin: true, face: face('bahn', 'yahei') },
  { id: 'gothic', name: '等线 · Century Gothic', note: '几何、圆润', builtin: true, face: face('gothic', 'dengxian') },
  { id: 'helvetica', name: '微软雅黑 · Helvetica', note: '中性、国际主义', builtin: true, face: face('arial', 'yahei') },
  { id: 'heiti', name: '黑体 · Franklin Gothic', note: '粗壮、海报感', builtin: true, face: face('franklin', 'heiti') },
  { id: 'zhongsong', name: '华文中宋 · Georgia', note: '期刊标题', builtin: true, face: face('georgia', 'zhongsong', 'serif') },
  { id: 'songti', name: '宋体 · Palatino', note: '书卷气', builtin: true, face: face('palatino', 'songti', 'serif') },
  { id: 'kaiti', name: '楷体 · Palatino', note: '人文、手写感', builtin: true, face: face('palatino', 'kai', 'serif') },
  { id: 'fangsong', name: '仿宋 · Garamond', note: '古典、典雅', builtin: true, face: face('garamond', 'fangsong', 'serif') },
  { id: 'notoserif', name: '思源宋体 · Georgia', note: '精致宋体，需本机安装', builtin: false, face: face('georgia', 'notoserif', 'serif') },
  { id: 'notosans', name: '思源黑体 · Segoe UI', note: '精致黑体，需本机安装', builtin: false, face: face('segoe', 'notosans') },
  { id: 'wenkai', name: '霞鹜文楷 · Palatino', note: '开源楷体，需本机安装', builtin: false, face: face('palatino', 'wenkai', 'serif') },
];

/** Deck-level font overrides: a FONT_CHOICES id, or "custom:<font name>". */
export interface DeckFonts {
  head?: string;
  body?: string;
}

/** Strip characters that would break the CSS stack or the pptx XML. */
export const cleanFontName = (s: string) => s.replace(/["'<>&;{}\\]/g, '').trim().slice(0, 60);

export function resolveFont(v: string | undefined): Face | undefined {
  if (!v) return undefined;
  if (v.startsWith('custom:')) {
    const n = cleanFontName(v.slice(7));
    return n ? { latin: n, ea: n, css: `"${n}",${EA.yahei.css},sans-serif`, widthK: 1.06 } : undefined;
  }
  return FONT_CHOICES.find((c) => c.id === v)?.face;
}

/** Faces per kind. 'kai' is the Chinese counterpart of italics (楷体), used for captions and asides. */
export function fontFace(theme: Theme, kind: FontKind, fonts?: DeckFonts): Face {
  if (kind === 'mono') return face('mono', theme.style === 'mist' ? 'dengxian' : 'yahei', 'monospace');
  if (kind === 'serif') return face('georgia', 'zhongsong', 'serif');
  if (kind === 'kai') return face('georgia', 'kai', 'serif');
  const custom = resolveFont(kind === 'body' ? fonts?.body : fonts?.head);
  return custom ?? FONTS[theme.style][kind];
}

export interface Para {
  text: string;
  bullet?: boolean;
  bold?: boolean;
  color?: string;
  /** Multiplier of the box font size. */
  scale?: number;
  /** Extra space before the paragraph, in multiples of the font size. */
  gap?: number;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TextEl extends Box {
  t: 'text';
  paras: Para[];
  size: number;
  color: string;
  font: FontKind;
  bold?: boolean;
  italic?: boolean;
  /** Letter spacing in points. */
  spacing?: number;
  align?: 'left' | 'center' | 'right';
  valign?: 'top' | 'middle' | 'bottom';
  /** Role used by the editor (not rendered). */
  role?: string;
}

export interface RectEl extends Box {
  t: 'rect';
  fill?: string;
  line?: string;
  /** Outline width in points (default 1). */
  lineW?: number;
  radius?: number; // inches
  ellipse?: boolean;
  /** Opacity 0–1 (default 1). */
  alpha?: number;
}

export interface ArrowEl {
  t: 'arrow';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
}

export interface ImageEl extends Box {
  t: 'image';
  src: string;
}

export interface PlaceholderEl extends Box {
  t: 'placeholder';
  label: string;
}

export interface TableEl extends Box {
  t: 'table';
  columns: string[];
  rows: string[][];
  highlight?: number | null;
  size: number;
  rowH: number;
}

export type El = TextEl | RectEl | ArrowEl | ImageEl | PlaceholderEl | TableEl;

export interface Rendered {
  els: El[];
  overflow: boolean;
}
