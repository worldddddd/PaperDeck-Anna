import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { findQuote } from '../checks/sources';
import { LAYOUT_NAMES } from '../layouts';
import { themeById } from '../layouts/model';
import type { ContentOf, Deck, LayoutId, PaperDigest, Slide } from '../schema/deck';
import { BODY_LAYOUTS } from '../schema/deck';
import { aboutCost } from '../store/cost';
import { estimate } from '../store/persist';
import { EXAMPLE_ID, openExample, editSlide, exportDeck, generateAll, go, hasPdf, select, setFonts, setSlideFigure, setTheme, slideOp, stopGeneration, useApp } from '../store/app';
import { fontSummary, FontPicker, ThemePicker } from './Appearance';
import { CropModal } from './CropModal';
import { Icon } from './icons';
import { overflowOf, SlideView } from './SlideView';

const FIG_LAYOUTS: LayoutId[] = ['figure', 'figure_bullets'];

function useWidth<T extends HTMLElement>(): [preact.RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [w, setW] = useState(800);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

export function Editor() {
  const s = useApp();
  const deck = s.deck;
  const [stageRef, stageW] = useWidth<HTMLDivElement>();
  const [cropFor, setCropFor] = useState<string | null>(null);
  const [look, setLook] = useState<null | 'theme' | 'font'>(null);
  const [exp, setExp] = useState(false);
  const idx = deck ? Math.max(0, deck.slides.findIndex((x) => x.id === s.selected)) : 0;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === 'Escape') {
        setLook(null);
        setExp(false);
      }
      if (!deck || /INPUT|TEXTAREA|SELECT/.test(t.tagName)) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') select(deck.slides[Math.min(deck.slides.length - 1, idx + 1)].id);
      if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') select(deck.slides[Math.max(0, idx - 1)].id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [deck, idx]);
  if (!deck) return null;
  const slide = deck.slides[idx];
  const pending = deck.slides.filter((x) => x.status !== 'ready').length;
  const ready = deck.slides.length - pending;
  const maxW = Math.min(stageW - 32, 1100);
  return (
    <div class="editor">
      <div class="ed-bar">
        <div class="ed-title">
          <b>{deck.meta.paperTitle}</b>
          <span class="muted small">
            {ready}/{deck.slides.length} 页 · {deck.meta.minutes} 分钟
          </span>
        </div>
        <div class="grow" />
        {s.generating ? (
          <>
            <span class="spinner" /> <span class="small">正在生成</span>
            <button class="btn ghost small" onClick={stopGeneration}>
              暂停
            </button>
          </>
        ) : (
          pending > 0 && (
            <button class="btn ghost" onClick={() => generateAll()}>
              继续生成剩余 {pending} 页 · {aboutCost(estimate('slide', pending))}
            </button>
          )
        )}
        <button class="btn ghost" onClick={() => go('outline')} disabled={s.generating}>
          大纲
        </button>
        <button class={`btn ghost look-btn ${look ? 'on' : ''}`} onClick={() => setLook(look ? null : 'theme')} aria-expanded={!!look} title="主题与字体：内容与版式不变，不花额度">
          <span class="swatch" style={{ background: '#' + themeById(deck.meta.theme).bg, borderColor: '#' + themeById(deck.meta.theme).accent }} />
          外观：{themeById(deck.meta.theme).name.split(' · ')[0]}
        </button>
        <div class="export">
          <button class="btn primary" disabled={s.exporting || ready === 0} onClick={() => setExp(!exp)} aria-expanded={exp} aria-haspopup="menu">
            {s.exporting ? '正在导出' : '导出'}
            <Icon name="down" />
          </button>
          {exp && (
            <>
              <div class="menu-scrim" onClick={() => setExp(false)} />
              <div class="export-menu" role="menu">
                {(
                  [
                    ['pptx', 'PowerPoint', '含演讲者备注和出处引文，讲的时候在演示者视图里看'],
                    ['pptx-clean', 'PowerPoint（不含备注）', '发给别人或上传共享时用，只有幻灯片'],
                    ['script', '演讲稿 Word', '每页讲稿、时长与累计时间、出处，方便打印和排练'],
                  ] as const
                ).map(([kind, name, desc]) => (
                  <button
                    role="menuitem"
                    class="export-item"
                    onClick={() => {
                      setExp(false);
                      exportDeck(kind);
                    }}
                  >
                    <Icon name={kind === 'script' ? 'file' : 'slides'} size={18} />
                    <span>
                      <b>{name}</b>
                      <span class="muted small">{desc}</span>
                    </span>
                    <span class="ext">{kind === 'script' ? '.docx' : '.pptx'}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
      {__WEB__ && deck.id === EXAMPLE_ID && (
        <div class="example-note small">
          <span>
            这是案例：内容提前由系统生成。
          </span>
          <button class="link" disabled={s.generating || s.openingExample} onClick={() => confirm('放弃你在案例里做的修改，恢复原样？') && openExample(true)}>
            恢复原样
          </button>
          <button class="link" onClick={() => go('home')}>
            换成我的论文
          </button>
        </div>
      )}
      {look && (
        <div class="look-panel" role="dialog" aria-label="外观">
          <div class="look-head">
            <div class="seg">
              <button class={look === 'theme' ? 'on' : ''} onClick={() => setLook('theme')}>
                主题
              </button>
              <button class={look === 'font' ? 'on' : ''} onClick={() => setLook('font')}>
                字体 <span class="muted small">{fontSummary(deck.meta.fonts)}</span>
              </button>
            </div>
            <span class="muted small">只换外观：内容、版式不变，不花额度</span>
            <div class="grow" />
            <button class="icon-btn" aria-label="关闭" onClick={() => setLook(null)}>
              <Icon name="x" />
            </button>
          </div>
          {look === 'theme' ? (
            <ThemePicker value={deck.meta.theme} onPick={setTheme} fonts={deck.meta.fonts} lang={deck.meta.language} title={deck.slides[0]?.layout === 'title' ? deck.slides[0].title : deck.meta.paperTitle} authors={deck.meta.authors} width={188} />
          ) : (
            <FontPicker theme={deck.meta.theme} fonts={deck.meta.fonts} onChange={setFonts} />
          )}
        </div>
      )}
      <div class="ed-body">
        <aside class="thumbs">
          {deck.slides.map((sl, i) => (
            <button class={`thumb ${sl.id === slide.id ? 'on' : ''} ${sl.status}`} onClick={() => select(sl.id)}>
              <span class="tn num">{i + 1}</span>
              <SlideView deck={deck} slide={sl} index={i + 1} width={168} />
              {(sl.warnings?.length || sl.status === 'error') && <span class="tw" title={sl.error ?? sl.warnings?.join('\n')} aria-label="这一页有提示" />}
            </button>
          ))}
        </aside>
        <section class="stage" ref={stageRef}>
          {slide && <SlideView deck={deck} slide={slide} index={idx + 1} width={maxW} />}
          <div class="stage-nav">
            <button class="icon-btn" aria-label="上一页" disabled={idx === 0} onClick={() => select(deck.slides[idx - 1].id)}>
              <Icon name="left" />
            </button>
            <span class="small muted">
              <span class="num">{idx + 1} / {deck.slides.length}</span> · {LAYOUT_NAMES[slide.layout]}
            </span>
            <button class="icon-btn" aria-label="下一页" disabled={idx === deck.slides.length - 1} onClick={() => select(deck.slides[idx + 1].id)}>
              <Icon name="right" />
            </button>
          </div>
          {slide.notes && (
            <div class="notes-preview" style={{ width: maxW }}>
              <span class="muted small">演讲者备注，约 {slide.seconds} 秒</span>
              <p>{slide.notes}</p>
            </div>
          )}
        </section>
        <aside class="panel">{slide && <SlidePanel deck={deck} slide={slide} index={idx + 1} digest={s.digest} onCrop={setCropFor} />}</aside>
      </div>
      {cropFor && <CropModal figId={cropFor} onClose={() => setCropFor(null)} />}
    </div>
  );
}

/* ------------------------------ right panel ------------------------------ */

function SlidePanel({ deck, slide, index, digest, onCrop }: { deck: Deck; slide: Slide; index: number; digest?: PaperDigest; onCrop: (id: string) => void }) {
  const [layout, setLayout] = useState<LayoutId>(slide.layout);
  useEffect(() => setLayout(slide.layout), [slide.id, slide.layout]);
  const busy = slide.status === 'generating';
  const fixed = slide.layout === 'title' || slide.layout === 'section';
  const overflow = overflowOf(deck, slide, index);
  const one = aboutCost(estimate('slide'));
  const figId = (slide.content as { figureId?: string } | null)?.figureId ?? slide.plan?.figureId;
  return (
    <div class="panel-inner">
      {!fixed && (
        <div class="pgroup">
          <div class="row gap wrap">
            {slide.status === 'error' || !slide.content ? (
              <button class="btn small primary" disabled={busy} onClick={() => slideOp(slide.id, 'retry')}>
                {slide.status === 'error' ? '重试' : '生成本页'} · {one}
              </button>
            ) : (
              <>
                <button class="btn small" disabled={busy} onClick={() => slideOp(slide.id, 'rewrite')} title="同样的内容换一种写法">
                  重写
                </button>
                <button class="btn small" disabled={busy} onClick={() => slideOp(slide.id, 'shorten')} title="减少文字，只留最重要的">
                  精简
                </button>
              </>
            )}
            {busy && <span class="spinner" />}
          </div>
          {slide.layout !== 'closing' && slide.layout !== 'qa' && (
            <div class="row gap" style={{ marginTop: 8 }}>
              <select value={layout} onChange={(e) => setLayout((e.target as HTMLSelectElement).value as LayoutId)}>
                {BODY_LAYOUTS.filter((l) => l !== 'section').map((l) => (
                  <option value={l}>{LAYOUT_NAMES[l]}</option>
                ))}
              </select>
              <button class="btn small" disabled={busy || layout === slide.layout} onClick={() => slideOp(slide.id, { layout })}>
                换版式
              </button>
            </div>
          )}
          <p class="muted tiny">只重新生成这一页，{one}</p>
        </div>
      )}
      {(slide.error || overflow || slide.warnings?.length) && (
        <div class="pgroup">
          {slide.error && <div class="alert error small">{slide.error}</div>}
          {overflow && <div class="alert warn small">缩到最小字号仍放不下，可以点「精简」或手动删减</div>}
          {slide.warnings?.map((w) => (
            <div class="alert warn small">{w}</div>
          ))}
        </div>
      )}
      <div class="pgroup">
        <h4>标题</h4>
        <input class="full" value={slide.title} onInput={(e) => editSlide(slide.id, { title: (e.target as HTMLInputElement).value })} />
      </div>
      {slide.content && (
        <div class="pgroup">
          <h4>内容</h4>
          <ContentForm slide={slide} />
        </div>
      )}
      {(FIG_LAYOUTS.includes(slide.layout) || slide.layout === 'table') && (
        <div class="pgroup">
          <h4>{slide.layout === 'table' ? '对应原表' : '配图'}</h4>
          <div class="row gap">
            <select value={figId ?? ''} onChange={(e) => setSlideFigure(slide.id, (e.target as HTMLSelectElement).value)}>
              {deck.figures.map((f) => (
                <option value={f.id}>
                  {f.label} · p.{f.page}
                </option>
              ))}
            </select>
            {FIG_LAYOUTS.includes(slide.layout) && (
              <button class="btn small" disabled={!hasPdf() || !figId} onClick={() => figId && onCrop(figId)} title={hasPdf() ? '在论文页面上重新框选这张图' : '重新上传这篇 PDF 后才能框选'}>
                框选原图
              </button>
            )}
          </div>
          {figId && <p class="muted tiny">{deck.figures.find((f) => f.id === figId)?.caption}</p>}
        </div>
      )}
      <div class="pgroup">
        <h4>
          演讲者备注 <span class="muted tiny">约 {slide.seconds} 秒，导出后在演示者视图里显示</span>
        </h4>
        <textarea class="full" rows={6} value={slide.notes} onInput={(e) => editSlide(slide.id, { notes: (e.target as HTMLTextAreaElement).value })} />
      </div>
      <div class="pgroup">
        <h4>出处</h4>
        {slide.sources.length === 0 && <p class="muted tiny">无</p>}
        {slide.sources.map((r) => (
          <SourceItem r={r} digest={digest} />
        ))}
      </div>
    </div>
  );
}

function SourceItem({ r, digest }: { r: Slide['sources'][number]; digest?: PaperDigest }) {
  const [open, setOpen] = useState(false);
  const sec = digest?.sections.find((s) => s.number === r.section || s.title === r.section);
  let snippet: preact.ComponentChildren = null;
  if (open && sec) {
    const at = r.quote ? findQuote(sec.text, r.quote) : -1;
    if (at >= 0) {
      const a = Math.max(0, at - 260);
      const end = Math.min(sec.text.length, at + (r.quote?.length ?? 0) + 260);
      snippet = (
        <>
          {a > 0 && '…'}
          {sec.text.slice(a, at)}
          <mark>{sec.text.slice(at, at + (r.quote?.length ?? 0))}</mark>
          {sec.text.slice(at + (r.quote?.length ?? 0), end)}
          {end < sec.text.length && '…'}
        </>
      );
    } else snippet = sec.text.slice(0, 500) + (sec.text.length > 500 ? '…' : '');
  }
  return (
    <div class="src">
      <button class="src-head" onClick={() => setOpen(!open)} disabled={!sec}>
        <span class="ref">p.{r.page}</span> {r.section && (/^[\dA-H.]+$/.test(r.section) ? `§${r.section}` : r.section)} {sec && !/^[\dA-H.]+$/.test(r.section ?? '') ? '' : sec ? sec.title : ''}
        {sec && <span class="muted tiny">{open ? '收起原文' : '查看原文'}</span>}
      </button>
      {r.quote && !open && <div class="quote">“{r.quote}”</div>}
      {open && <div class="src-text">{snippet}</div>}
    </div>
  );
}

/* ------------------------------ content form ------------------------------ */

const lines = (v: string) => v.split('\n').map((x) => x.trim()).filter(Boolean);
const pairs = (v: string) => lines(v).map((l) => l.split('|').map((x) => x.trim()));

function Area({ value, onChange, rows = 4, hint }: { value: string; onChange: (v: string) => void; rows?: number; hint?: string }) {
  return (
    <>
      <textarea class="full" rows={rows} value={value} onInput={(e) => onChange((e.target as HTMLTextAreaElement).value)} />
      {hint && <p class="muted tiny">{hint}</p>}
    </>
  );
}

function ContentForm({ slide }: { slide: Slide }) {
  const c = slide.content as never;
  const put = (content: unknown) => editSlide(slide.id, { content: content as Slide['content'] });
  switch (slide.layout) {
    case 'title': {
      const v = c as ContentOf<'title'>;
      return (
        <>
          <label class="tiny muted">副标题</label>
          <input class="full" value={v.subtitle} onInput={(e) => put({ ...v, subtitle: (e.target as HTMLInputElement).value })} />
          <label class="tiny muted">作者</label>
          <input class="full" value={v.authors} onInput={(e) => put({ ...v, authors: (e.target as HTMLInputElement).value })} />
          <label class="tiny muted">汇报人 / 日期 / 会议</label>
          <input class="full" value={v.venue} onInput={(e) => put({ ...v, venue: (e.target as HTMLInputElement).value })} />
        </>
      );
    }
    case 'section': {
      const v = c as ContentOf<'section'>;
      return <input class="full" value={v.subtitle} onInput={(e) => put({ ...v, subtitle: (e.target as HTMLInputElement).value })} />;
    }
    case 'bullets': {
      const v = c as ContentOf<'bullets'>;
      return <Area value={v.bullets.join('\n')} onChange={(t) => put({ bullets: lines(t) })} rows={6} hint="一行一条要点" />;
    }
    case 'figure': {
      const v = c as ContentOf<'figure'>;
      return <Area value={v.takeaways.join('\n')} onChange={(t) => put({ ...v, takeaways: lines(t) })} hint="图下方的结论，一行一条，可留空" />;
    }
    case 'figure_bullets': {
      const v = c as ContentOf<'figure_bullets'>;
      return <Area value={v.bullets.join('\n')} onChange={(t) => put({ ...v, bullets: lines(t) })} rows={5} hint="一行一条要点" />;
    }
    case 'closing': {
      const v = c as ContentOf<'closing'>;
      return <Area value={v.takeaways.join('\n')} onChange={(t) => put({ takeaways: lines(t) })} rows={5} hint="一行一条结论" />;
    }
    case 'two_column': {
      const v = c as ContentOf<'two_column'>;
      return (
        <>
          {(['left', 'right'] as const).map((k) => (
            <div class="sub">
              <input class="full" value={v[k].heading} onInput={(e) => put({ ...v, [k]: { ...v[k], heading: (e.target as HTMLInputElement).value } })} />
              <Area value={v[k].bullets.join('\n')} onChange={(t) => put({ ...v, [k]: { ...v[k], bullets: lines(t) } })} rows={3} />
            </div>
          ))}
        </>
      );
    }
    case 'table': {
      const v = c as ContentOf<'table'>;
      return (
        <>
          <label class="tiny muted">列名（用 | 分隔）</label>
          <input class="full" value={v.columns.join(' | ')} onInput={(e) => put({ ...v, columns: (e.target as HTMLInputElement).value.split('|').map((x) => x.trim()) })} />
          <label class="tiny muted">数据行（每行一条，单元格用 | 分隔）</label>
          <Area value={v.rows.map((r) => r.join(' | ')).join('\n')} onChange={(t) => put({ ...v, rows: pairs(t) })} rows={6} />
          <label class="tiny muted">高亮第几行（从 1 开始，0 为不高亮）</label>
          <input class="full" type="number" min={0} max={v.rows.length} value={v.highlightRow == null ? 0 : v.highlightRow + 1} onInput={(e) => {
            const n = Number((e.target as HTMLInputElement).value);
            put({ ...v, highlightRow: n > 0 ? n - 1 : null });
          }} />
          <label class="tiny muted">表注</label>
          <input class="full" value={v.caption} onInput={(e) => put({ ...v, caption: (e.target as HTMLInputElement).value })} />
        </>
      );
    }
    case 'metrics': {
      const v = c as ContentOf<'metrics'>;
      return <Area value={v.items.map((i) => `${i.value} | ${i.label}`).join('\n')} onChange={(t) => put({ items: pairs(t).map(([value, label]) => ({ value: value ?? '', label: label ?? '' })) })} hint="每行：数值 | 说明" />;
    }
    case 'pipeline': {
      const v = c as ContentOf<'pipeline'>;
      return <Area value={v.steps.map((s) => `${s.name} | ${s.desc}`).join('\n')} onChange={(t) => put({ steps: pairs(t).map(([name, desc]) => ({ name: name ?? '', desc: desc ?? '' })) })} rows={5} hint="每行一步：名称 | 说明" />;
    }
    case 'quote': {
      const v = c as ContentOf<'quote'>;
      return (
        <>
          <Area value={v.text} onChange={(t) => put({ ...v, text: t })} rows={3} />
          <input class="full" value={v.attribution} onInput={(e) => put({ ...v, attribution: (e.target as HTMLInputElement).value })} />
        </>
      );
    }
    case 'qa': {
      const v = c as ContentOf<'qa'>;
      const text = v.items.map((i) => `Q: ${i.question}\n${i.answerPoints.map((a) => `- ${a}`).join('\n')}`).join('\n');
      return (
        <Area
          value={text}
          rows={10}
          hint="Q: 开头是问题，- 开头是回答要点"
          onChange={(t) => {
            const items: { question: string; answerPoints: string[] }[] = [];
            for (const l of lines(t)) {
              if (/^Q[:：]/i.test(l)) items.push({ question: l.replace(/^Q[:：]\s*/i, ''), answerPoints: [] });
              else if (items.length) items[items.length - 1].answerPoints.push(l.replace(/^[-•]\s*/, ''));
            }
            put({ items });
          }}
        />
      );
    }
  }
  return null;
}
