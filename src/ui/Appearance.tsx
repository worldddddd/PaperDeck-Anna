import { useMemo, useState } from 'preact/hooks';
import { cleanFontName, DEFAULT_THEME, FONT_CHOICES, fontFace, THEMES, themeById, type DeckFonts, type FontChoice } from '../layouts/model';
import type { Deck, Slide } from '../schema/deck';
import { SlideView } from './SlideView';

/**
 * Theme and font pickers, shared by the setup page (before generation) and
 * the editor (after). Theme thumbnails are live renders of the deck's own
 * cover, so what you pick is what you get.
 */

const DEMO_TITLE = { zh: '用公开数据训练的高效基础语言模型', en: 'Efficient foundation models from public data' };

/** A one-slide deck used for thumbnails. Uses the real paper when there is one. */
export function coverDeck(opts: { theme: string; fonts?: DeckFonts; lang: 'zh' | 'en'; title?: string; authors?: string; venue?: string; minutes?: number }): [Deck, Slide] {
  const slide: Slide = {
    id: 'cover',
    layout: 'title',
    title: opts.title || DEMO_TITLE[opts.lang],
    content: { subtitle: '', authors: opts.authors ?? 'Touvron, Lavril, Izacard et al.', venue: opts.venue ?? 'arXiv 2023' },
    notes: '',
    seconds: 0,
    sources: [],
    status: 'ready',
  };
  const deck: Deck = {
    id: 'demo',
    schemaVersion: 1,
    createdAt: '',
    updatedAt: '',
    meta: { title: slide.title, paperTitle: opts.title || 'LLaMA: Open and Efficient Foundation Language Models', talkType: 'group_meeting', minutes: opts.minutes ?? 15, language: opts.lang, withQa: false, theme: opts.theme, fonts: opts.fonts },
    source: { fileName: '', pageCount: 0 },
    figures: [],
    slides: [slide],
    usage: { totalCu: 0, calls: [] },
  };
  return [deck, slide];
}

export function ThemePicker({ value, onPick, fonts, lang, title, authors, venue, width = 200 }: { value: string; onPick: (id: string) => void; fonts?: DeckFonts; lang: 'zh' | 'en'; title?: string; authors?: string; venue?: string; width?: number }) {
  const current = themeById(value).id;
  return (
    <div class="theme-grid" role="radiogroup" aria-label="幻灯片主题">
      {THEMES.map((t) => {
        const [deck, slide] = coverDeck({ theme: t.id, fonts, lang, title, authors, venue });
        const [name, desc] = t.name.split(' · ');
        return (
          <button class={`theme-card ${current === t.id ? 'on' : ''}`} role="radio" aria-checked={current === t.id} onClick={() => onPick(t.id)}>
            <SlideView deck={deck} slide={slide} index={1} width={width} />
            <span class="theme-name">
              <b>
                {name}
                {t.id === DEFAULT_THEME && <span class="tag">默认</span>}
              </b>
              <span class="muted">{desc}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Whether a font is installed, by comparing glyph widths against generic fallbacks. */
function hasFont(name: string): boolean {
  if (typeof document === 'undefined') return true;
  const c = document.createElement('canvas').getContext('2d');
  if (!c) return true;
  const probe = 'mmmmmmmmmmlliWW 论文汇报样张';
  return ['monospace', 'serif', 'sans-serif'].some((g) => {
    c.font = `40px ${g}`;
    const base = c.measureText(probe).width;
    c.font = `40px "${name}", ${g}`;
    return Math.abs(c.measureText(probe).width - base) > 0.5;
  });
}

function FontColumn({ label, sample, bold, value, themeFace, onChange }: { label: string; sample: string; bold?: boolean; value?: string; themeFace: string; onChange: (v: string | undefined) => void }) {
  const isCustom = value?.startsWith('custom:') ?? false;
  const [custom, setCustom] = useState(isCustom ? value!.slice(7) : '');
  const installed = useMemo(() => Object.fromEntries(FONT_CHOICES.filter((c) => !c.builtin).map((c) => [c.id, hasFont(c.face.ea)])), []);
  const customOk = custom.trim() ? hasFont(cleanFontName(custom)) : null;
  const row = (id: string | undefined, name: string, note: string, css: string, extra?: preact.ComponentChildren) => {
    const on = id === undefined ? !value : value === id;
    return (
      <button class={`font-row ${on ? 'on' : ''}`} role="radio" aria-checked={on} onClick={() => onChange(id)}>
        <span class="font-sample" style={{ fontFamily: css, fontWeight: bold ? 700 : 400 }}>
          {sample}
        </span>
        <span class="font-meta">
          <span class="font-name">{name}</span>
          <span class="muted">{note}</span>
          {extra}
        </span>
      </button>
    );
  };
  return (
    <div class="font-col" role="radiogroup" aria-label={label}>
      <div class="font-col-head">{label}</div>
      {row(undefined, '跟随主题', '每套主题自带的搭配', themeFace)}
      {FONT_CHOICES.map((c: FontChoice) =>
        row(c.id, c.name, c.note, c.face.css, !c.builtin && installed[c.id] === false ? <span class="font-warn">本机未安装，预览为替代字体</span> : null),
      )}
      <div class={`font-row custom ${isCustom ? 'on' : ''}`}>
        <span class="font-sample" style={{ fontFamily: custom.trim() ? `"${cleanFontName(custom)}", sans-serif` : 'inherit' }}>
          {sample}
        </span>
        <span class="font-meta">
          <span class="font-name">自定义字体</span>
          <span class="custom-input">
            <input
              value={custom}
              placeholder="输入字体名，如 霞鹜文楷 或 Inter"
              aria-label={`${label}：自定义字体名`}
              onInput={(e) => setCustom((e.target as HTMLInputElement).value)}
              onKeyDown={(e) => e.key === 'Enter' && custom.trim() && onChange('custom:' + cleanFontName(custom))}
            />
            <button class="btn small" disabled={!custom.trim()} onClick={() => onChange('custom:' + cleanFontName(custom))}>
              使用
            </button>
          </span>
          {customOk === false && <span class="font-warn">本机没检测到这个字体；导出后在装有它的电脑上才会显示</span>}
        </span>
      </div>
    </div>
  );
}

export function FontPicker({ theme, fonts, onChange }: { theme: string; fonts?: DeckFonts; onChange: (f: DeckFonts) => void }) {
  const t = themeById(theme);
  const f = fonts ?? {};
  return (
    <div class="font-picker">
      <FontColumn label="标题字体" sample="论文标题 Aa" bold value={f.head} themeFace={fontFace(t, 'head').css} onChange={(v) => onChange({ ...f, head: v })} />
      <FontColumn label="正文字体" sample="正文 Aa 123" value={f.body} themeFace={fontFace(t, 'body').css} onChange={(v) => onChange({ ...f, body: v })} />
    </div>
  );
}

/** Human-readable summary of the current fonts, for buttons and labels. */
export function fontSummary(fonts?: DeckFonts) {
  const name = (v?: string) => (!v ? '' : v.startsWith('custom:') ? v.slice(7) : (FONT_CHOICES.find((c) => c.id === v)?.name.split(' · ')[0] ?? ''));
  const h = name(fonts?.head);
  const b = name(fonts?.body);
  if (!h && !b) return '跟随主题';
  return [h && `标题 ${h}`, b && `正文 ${b}`].filter(Boolean).join(' · ');
}
