import { memo } from 'preact/compat';
import { renderSlide } from '../layouts';
import { BULLET_INDENT_EM, LINE_HEIGHT, PARA_GAP } from '../layouts/fit';
import { fontFace, SLIDE_H, SLIDE_W, themeById, type El, type FontKind } from '../layouts/model';
import type { Deck, Slide } from '../schema/deck';

const PX = 96; // px per inch on the 1280×720 reference canvas
const pt = (n: number) => `${(n * 96) / 72}px`;
const box = (e: { x: number; y: number; w: number; h: number }) => ({ left: e.x * PX, top: e.y * PX, width: e.w * PX, height: e.h * PX });

function ElView({ el, fonts }: { el: El; fonts: (k: FontKind) => string }) {
  const font = fonts('body');
  switch (el.t) {
    case 'rect':
      return (
        <div
          class="el"
          style={{
            ...box(el),
            background: el.fill ? '#' + el.fill : 'transparent',
            border: el.line ? `${((el.lineW ?? 1) * 96) / 72}px solid #${el.line}` : 'none',
            borderRadius: el.ellipse ? '50%' : (el.radius ?? 0) * PX,
            opacity: el.alpha ?? 1,
          }}
        />
      );
    case 'arrow': {
      const x = Math.min(el.x1, el.x2) * PX;
      const y = Math.min(el.y1, el.y2) * PX - 10;
      const w = Math.abs(el.x2 - el.x1) * PX;
      return (
        <svg class="el" style={{ left: x, top: y, width: w, height: 20 }} viewBox={`0 0 ${w} 20`}>
          <line x1={0} y1={10} x2={w - 9} y2={10} stroke={'#' + el.color} stroke-width={3} />
          <polygon points={`${w - 11},3 ${w},10 ${w - 11},17`} fill={'#' + el.color} />
        </svg>
      );
    }
    case 'image':
      return <img class="el" style={box(el)} src={el.src} alt="" draggable={false} />;
    case 'placeholder':
      return (
        <div class="el ph" style={box(el)}>
          <span>{el.label}</span>
        </div>
      );
    case 'table':
      return (
        <table class="el tbl" style={{ ...box(el), fontSize: pt(el.size), fontFamily: font }}>
          <thead>
            <tr style={{ height: el.rowH * PX }}>
              {el.columns.map((c) => (
                <th>{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {el.rows.map((r, i) => (
              <tr class={el.highlight === i ? 'hl' : i % 2 ? 'alt' : ''} style={{ height: el.rowH * PX }}>
                {r.map((c, j) => (
                  <td style={{ textAlign: j === 0 ? 'left' : 'center' }}>{c}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
    case 'text':
      return (
        <div
          class="el txt"
          style={{
            ...box(el),
            justifyContent: el.valign === 'middle' ? 'center' : el.valign === 'bottom' ? 'flex-end' : 'flex-start',
            textAlign: el.align ?? 'left',
            color: '#' + el.color,
            fontWeight: el.bold ? 700 : 400,
            fontStyle: el.italic ? 'italic' : 'normal',
            letterSpacing: el.spacing ? pt(el.spacing) : undefined,
            fontFamily: fonts(el.font),
          }}
        >
          {el.paras.map((p, i) => {
            const size = el.size * (p.scale ?? 1);
            const gap = i === 0 ? 0 : (p.gap ?? (p.bullet ? PARA_GAP : 0.15)) * size;
            return (
              <p
                class={p.bullet ? 'b' : ''}
                style={{
                  fontSize: pt(size),
                  lineHeight: LINE_HEIGHT,
                  marginTop: pt(gap),
                  paddingLeft: p.bullet ? pt(BULLET_INDENT_EM * size) : 0,
                  fontWeight: p.bold ?? el.bold ? 700 : 400,
                  color: p.color ? '#' + p.color : undefined,
                }}
              >
                {p.bullet && <span class="dot" style={{ width: pt(BULLET_INDENT_EM * size) }}>•</span>}
                {p.text}
              </p>
            );
          })}
        </div>
      );
  }
}

/** Placeholder rendering for slides that only have an outline so far. */
function planSlide(slide: Slide): Slide {
  return { ...slide, layout: 'bullets', content: { bullets: slide.plan?.points?.length ? slide.plan.points : ['…'] } };
}

export const SlideView = memo(function SlideView({ deck, slide, index, width }: { deck: Deck; slide: Slide; index: number; width: number }) {
  const ready = slide.content != null;
  const r = renderSlide(deck, ready ? slide : planSlide(slide), index);
  const scale = width / (SLIDE_W * PX);
  const theme = themeById(deck.meta.theme);
  const fonts = (k: FontKind) => fontFace(theme, k, deck.meta.fonts).css;
  return (
    <div class="slide-frame" style={{ width, height: (width * SLIDE_H) / SLIDE_W }}>
      <div class="slide" style={{ transform: `scale(${scale})`, background: '#' + theme.bg, ['--accent' as string]: '#' + theme.accent, ['--soft' as string]: '#' + theme.accentSoft, ['--panel' as string]: '#' + theme.panel, ['--line' as string]: '#' + theme.line, ['--ink' as string]: '#' + theme.text }}>
        {r.els.map((el) => (
          <ElView el={el} fonts={fonts} />
        ))}
        {!ready && <div class="slide-pending">{slide.status === 'generating' ? '生成中…' : slide.status === 'error' ? '生成失败' : '待生成'}</div>}
      </div>
    </div>
  );
});

export function overflowOf(deck: Deck, slide: Slide, index: number) {
  return slide.content ? renderSlide(deck, slide, index).overflow : false;
}
