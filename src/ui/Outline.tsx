import { useState } from 'preact/hooks';
import { LAYOUT_NAMES } from '../layouts';
import { BODY_LAYOUTS, type LayoutId } from '../schema/deck';
import { aboutCost } from '../store/cost';
import { estimate } from '../store/persist';
import { Icon } from './icons';
import { addSlide, deleteSlide, editOutline, generateAll, go, moveSlide, startOutline, useApp } from '../store/app';

const FIG_LAYOUTS: LayoutId[] = ['figure', 'figure_bullets', 'table'];

export function Outline() {
  const s = useApp();
  const deck = s.deck;
  const [dragId, setDragId] = useState<string | null>(null);
  if (!deck) return null;
  const figures = deck.figures;
  const sections = s.digest?.sections ?? [];
  const body = deck.slides.filter((x) => x.status !== 'ready' && x.layout !== 'section' && x.layout !== 'closing' && x.layout !== 'qa');
  const est = estimate('slide', body.length) + (deck.slides.some((x) => (x.layout === 'closing' || x.layout === 'qa') && x.status !== 'ready') ? estimate('wrapup') : 0);
  const totalSec = deck.slides.reduce((n, x) => n + (x.layout === 'qa' ? 0 : x.seconds), 0);
  return (
    <div class="outline">
      <div class="outline-head">
        <div>
          <h2>大纲</h2>
          <p class="muted small">
            {s.outlineStreaming ? '正在生成，每生成一页出现一行' : `共 ${deck.slides.length} 页，预计 ${Math.round(totalSec / 60)} 分钟（目标 ${deck.meta.minutes} 分钟）。改标题、要点、配图和顺序都不花额度`}
          </p>
        </div>
        <div class="row gap">
          <button class="btn ghost" disabled={s.outlineStreaming} onClick={() => startOutline()} title="用同样的设置重新生成大纲">
            重新生成大纲 · {aboutCost(estimate('outline'))}
          </button>
        </div>
      </div>
      <div class="ol-list">
        {deck.slides.map((sl, i) => {
          const fixed = sl.layout === 'title' || sl.layout === 'closing' || sl.layout === 'qa';
          const fig = sl.plan?.figureId;
          return (
            <div
              class={`ol-row ${dragId === sl.id ? 'dragging' : ''} ${fixed ? 'fixed' : ''}`}
              draggable={!fixed}
              onDragStart={() => setDragId(sl.id)}
              onDragEnd={() => setDragId(null)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => {
                if (dragId && dragId !== sl.id) moveSlide(dragId, i);
                setDragId(null);
              }}
            >
              <div class="ol-idx">
                <span class="grip" title={fixed ? undefined : '拖动排序'}>{!fixed && <Icon name="grip" />}</span>
                <span class="num">{i + 1}</span>
              </div>
              <div class="ol-main">
                <div class="row gap">
                  <input class="ol-title" value={sl.title} onInput={(e) => editOutline(sl.id, { title: (e.target as HTMLInputElement).value })} />
                  {fixed ? (
                    <span class="badge">{LAYOUT_NAMES[sl.layout]}</span>
                  ) : (
                    <select
                      value={sl.layout}
                      onChange={(e) => {
                        const layout = (e.target as HTMLSelectElement).value as LayoutId;
                        editOutline(sl.id, { layout, ...(FIG_LAYOUTS.includes(layout) && !fig && figures[0] ? { figureId: figures[0].id } : {}) });
                      }}
                    >
                      {BODY_LAYOUTS.map((l) => (
                        <option value={l}>{LAYOUT_NAMES[l]}</option>
                      ))}
                    </select>
                  )}
                </div>
                {!fixed && (
                  <textarea
                    class="ol-points"
                    rows={Math.max(2, sl.plan?.points.length ?? 2)}
                    placeholder="这一页要讲的要点，一行一条"
                    value={(sl.plan?.points ?? []).join('\n')}
                    onInput={(e) => editOutline(sl.id, { points: (e.target as HTMLTextAreaElement).value.split('\n') })}
                  />
                )}
                {!fixed && (
                  <div class="ol-meta">
                    <span class="muted">出处</span>
                    {(sl.plan?.sectionIds ?? []).map((id) => {
                      const sec = sections.find((x) => x.id === id);
                      return (
                        <span class="tag ref" title={sec?.title}>
                          {sec ? `${sec.number ? '§' + sec.number : sec.title.slice(0, 16)} p.${sec.page}` : id}
                          <button aria-label="移除这个出处" onClick={() => editOutline(sl.id, { plan: { ...sl.plan!, sectionIds: sl.plan!.sectionIds.filter((x) => x !== id) } })}>
                            <Icon name="x" size={12} />
                          </button>
                        </span>
                      );
                    })}
                    {sections.length > 0 && (
                      <select
                        class="mini"
                        value=""
                        onChange={(e) => {
                          const v = (e.target as HTMLSelectElement).value;
                          if (v) editOutline(sl.id, { plan: { points: sl.plan?.points ?? [], figureId: sl.plan?.figureId, sectionIds: [...(sl.plan?.sectionIds ?? []), v].slice(-3) } });
                        }}
                      >
                        <option value="">添加出处章节</option>
                        {sections.map((x) => (
                          <option value={x.id}>
                            {x.number ?? ''} {x.title.slice(0, 40)}
                          </option>
                        ))}
                      </select>
                    )}
                    <span class="muted">配图</span>
                    <select class="mini" value={fig ?? ''} onChange={(e) => editOutline(sl.id, { figureId: (e.target as HTMLSelectElement).value || null })}>
                      <option value="">无</option>
                      {figures.map((f) => (
                        <option value={f.id}>{f.label}</option>
                      ))}
                    </select>
                    <span class="muted">时长</span>
                    <input class="mini num" type="number" min={10} max={300} step={10} value={sl.seconds} onInput={(e) => editOutline(sl.id, { seconds: Number((e.target as HTMLInputElement).value) || 60 })} />
                    <span class="muted">秒</span>
                  </div>
                )}
              </div>
              {fig && !fixed && (
                <div class="ol-fig" title={figures.find((f) => f.id === fig)?.caption}>
                  {figures.find((f) => f.id === fig)?.image ? <img src={figures.find((f) => f.id === fig)!.image} /> : <div class="ph small">{fig}</div>}
                </div>
              )}
              <div class="ol-actions">
                {!fixed && (
                  <>
                    <button class="icon-btn" title="上移" aria-label="上移" disabled={i <= 1} onClick={() => moveSlide(sl.id, i - 1)}>
                      <Icon name="up" />
                    </button>
                    <button class="icon-btn" title="下移" aria-label="下移" onClick={() => moveSlide(sl.id, i + 1)}>
                      <Icon name="down" />
                    </button>
                    <button class="icon-btn" title="删除这一页" aria-label="删除这一页" onClick={() => deleteSlide(sl.id)}>
                      <Icon name="x" />
                    </button>
                  </>
                )}
                {sl.layout !== 'qa' && sl.layout !== 'closing' && (
                  <button class="icon-btn" title="在下面插入一页" aria-label="在下面插入一页" onClick={() => addSlide(i)}>
                    <Icon name="plus" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {s.outlineStreaming && <div class="ol-row skeleton">生成中</div>}
      </div>
      <div class="sticky-bar">
        <button class="btn ghost" onClick={() => go('setup')} disabled={!s.digest}>
          返回设置
        </button>
        <div class="grow" />
        <span class="muted small">每页只把它引用的章节发给模型</span>
        <button class="btn primary big" disabled={s.outlineStreaming || !deck.slides.length} onClick={() => generateAll()}>
          生成 {body.length} 页 · <span class="num">{aboutCost(est)}</span>
        </button>
      </div>
    </div>
  );
}
