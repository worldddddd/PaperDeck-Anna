import { useRef, useState } from 'preact/hooks';
import { getHost } from '../host/anna';
import { bodySlideCount } from '../pipeline/prompts';
import { cleanAuthors } from '../pipeline/run';
import { getConfig, maskKey } from '../host/key';
import { aboutCost, COST_UNIT, costNum, costText } from '../store/cost';
import { estimate } from '../store/persist';
import { deleteDeckById, go, loadPaper, loadSample, openDeck, openExample, openKeyDialog, startOutline, toast, updateSettings, useApp } from '../store/app';
import type { TalkType } from '../schema/deck';
import { DEFAULT_THEME } from '../layouts/model';
import { fontSummary, FontPicker, ThemePicker } from './Appearance';
import { Editor } from './Editor';
import { Icon } from './icons';
import { KeyDialog } from './KeyDialog';
import { Outline } from './Outline';

export function App() {
  const s = useApp();
  const mock = getHost().mode === 'mock';
  return (
    <div class="app">
      <header class="top">
        <button class="brand" onClick={() => go('home')} title="回到首页">
          <Logo />
          PaperDeck
        </button>
        <Steps />
        <div class="grow" />
        {mock && (
          <span class="badge" title="没有连接到 Anna：AI 结果是从论文原文拼出来的演示内容，不消耗额度">
            演示模式
          </span>
        )}
        {s.deck && (!__WEB__ || s.deck.usage.totalCu > 0) && (
          <span class="cu" title={__WEB__ ? '本份 deck 花掉的 OpenRouter 费用（每次调用返回的实际值累加，不含其他平台）' : '本份 deck 已消耗的额度（每次调用由平台返回的实际值累加）'}>
            本份已用 <span class="num">{costNum(s.deck.usage.totalCu, 2)}</span>
            {COST_UNIT}
          </span>
        )}
        {__WEB__ && (
          <button class="btn ghost small" onClick={() => openKeyDialog()}>
            API：<ApiState />
          </button>
        )}
      </header>
      <main>
        {s.screen === 'home' && <Home />}
        {s.screen === 'setup' && <Setup />}
        {s.screen === 'outline' && <Outline />}
        {s.screen === 'editor' && <Editor />}
      </main>
      {__WEB__ && s.keyDialog && <KeyDialog />}
      <div class="toasts" role="status">
        {s.toasts.map((t) => (
          <div class={`toast ${t.kind}`}>{t.text}</div>
        ))}
      </div>
    </div>
  );
}

function Steps() {
  const s = useApp();
  const steps: [string, string][] = [
    ['setup', '设置'],
    ['outline', '大纲'],
    ['editor', '编辑与导出'],
  ];
  if (s.screen === 'home') return null;
  const at = steps.findIndex(([k]) => k === s.screen);
  return (
    <ol class="steps">
      {steps.map(([k, label], i) => (
        <li class={i === at ? 'on' : i < at ? 'done' : ''}>
          <button disabled={i > at || (k === 'setup' && !s.digest)} onClick={() => go(k as never)}>
            <span class="num">{i + 1}</span>
            {label}
          </button>
        </li>
      ))}
    </ol>
  );
}

/* -------------------------------- Home ------------------------------- */

function Home() {
  const s = useApp();
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const take = async (f: File | undefined) => {
    if (!f) return;
    if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') return toast('请上传 PDF 格式的论文', 'error');
    if (f.size > 40 * 1024 * 1024) return toast('PDF 超过 40 MB，请换一个版本', 'error');
    await loadPaper(new Uint8Array(await f.arrayBuffer()), f.name);
  };
  return (
    <div class="home">
      <section class="intro">
        <p class="kicker">论文 PDF → 可编辑的 PowerPoint</p>
        <h1>
          把论文变成
          <br />
          <em>能讲</em>的组会 PPT
        </h1>
        <p class="lead">上传论文 PDF，按汇报时长生成大纲和逐页内容。图表直接截自论文，每页标出处页码，导出可编辑的 .pptx。</p>
        <ul class="facts">
          {__WEB__ ? <li>用你自己的 API 和模型，费用取决于所选模型</li> : <li>先出大纲，确认后再逐页生成；一份 8 分钟的 deck 实测约 5.5 CU</li>}
          <li>幻灯片上的数字会与原文核对，对不上的标出来</li>
          <li>PDF 在浏览器里解析，只把每页引用的章节发给模型</li>
        </ul>
        {__WEB__ ? (
          <>
            <div class="row gap wrap">
              <button class="btn primary" disabled={s.openingExample} onClick={() => openExample()}>
                {s.openingExample ? '正在打开' : '查看生成好的案例'}
              </button>
              <button class="btn" disabled={s.openingExample} onClick={() => loadSample()}>
                用示例论文自己生成
              </button>
            </div>
            <p class="muted small">案例不用 API Key，可以编辑和导出。示例论文：LLaMA，arXiv 2302.13971，CC BY 4.0</p>
          </>
        ) : (
          <>
            <button class="btn" onClick={() => loadSample()}>
              用示例论文试试
            </button>
            <p class="muted small">LLaMA，arXiv 2302.13971，CC BY 4.0</p>
          </>
        )}
      </section>
      <section class="upload">
        <div
          class={`drop ${drag ? 'over' : ''}`}
          role="button"
          tabIndex={0}
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            take(e.dataTransfer?.files?.[0]);
          }}
          onClick={() => input.current?.click()}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
        >
          <Icon name="upload" size={18} />
          <b>拖入论文 PDF，或点击选择</b>
          <span class="muted small">文字版 PDF，40 MB 以内</span>
          <input ref={input} type="file" accept="application/pdf,.pdf" hidden onChange={(e) => take((e.target as HTMLInputElement).files?.[0])} />
        </div>
        {__WEB__ ? (
          <p class="muted small">
            本站没有后端：论文段落和 Key 只从浏览器发给你设置的 API（默认 OpenRouter）。deck 存在本机浏览器里，清除网站数据会一起删掉。没有 Key 也可以{' '}
            <a href="https://staging.anna.partners" target="_blank" rel="noopener noreferrer">
              在 Anna 里使用
            </a>
            。
          </p>
        ) : (
          <p class="muted small">做商业路演或通用主题演讲，平台自带的 AnnaDeck 更合适。</p>
        )}
      </section>
      <section class="showcase">
        <div class="showcase-head">
          <h2>五套主题，导出后仍是可编辑的 PowerPoint</h2>
          <span class="muted small">封面、章节页、字体和装饰随主题变化；内容不变，随时可换</span>
        </div>
        <ThemePicker value={s.settings.theme ?? DEFAULT_THEME} onPick={(theme) => updateSettings({ theme })} fonts={s.settings.fonts} lang="zh" width={188} />
      </section>
      {s.decks.length > 0 && (
        <section class="recent">
          <h2>我的 deck</h2>
          <ul class="deck-list">
            {s.decks.map((d) => (
              <li class="deck-row">
                <button class="deck-open" onClick={() => openDeck(d.id)}>
                  <span class="deck-title">{d.paperTitle}</span>
                  <span class="muted small num">
                    {d.minutes} 分钟 · {d.ready}/{d.slides} 页 · {(!__WEB__ || d.cu > 0) && `${costText(d.cu, 2)} · `} {new Date(d.updatedAt).toLocaleDateString()}
                  </span>
                </button>
                <button
                  class="icon-btn"
                  title="删除这份 deck"
                  aria-label="删除这份 deck"
                  onClick={() => {
                    if (confirm('删除这份 deck？')) deleteDeckById(d.id);
                  }}
                >
                  <Icon name="trash" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/* -------------------------------- Setup ------------------------------ */

const TALKS: { id: TalkType; name: string; desc: string }[] = [
  { id: 'group_meeting', name: '组会论文分享', desc: '讲别人的论文：一页概览、问题、方法、证据、局限' },
  { id: 'own_work', name: '自己的工作汇报', desc: '开题、进展或答辩：问题、贡献、方法、实验、下一步' },
  { id: 'course', name: '课程展示', desc: '5–10 分钟：问题、核心想法、一两个关键结果' },
];

function ApiState() {
  const c = getConfig();
  if (!c) return <>未设置</>;
  if (c.split) return <>大纲、正文分开</>;
  return <span class="num">{c.body.key ? maskKey(c.body.key) : '已设置'}</span>;
}

function Setup() {
  const s = useApp();
  const st = s.settings;
  const d = s.digest;
  const n = bodySlideCount(st.minutes);
  const estOutline = estimate('outline');
  const estAll = estOutline + estimate('slide', n) + estimate('wrapup');
  return (
    <div class="setup">
      <section class="paper">
        <h2 class="label">论文</h2>
        {s.parsing && (
          <p class="muted">
            正在解析 PDF {s.parsing.of ? <span class="num">{`${s.parsing.page}/${s.parsing.of}`}</span> : ''}
          </p>
        )}
        {s.parseError && (
          <div class="alert error">
            {s.parseError}
            <div>
              <button class="btn small" onClick={() => go('home')}>
                换一个文件
              </button>
            </div>
          </div>
        )}
        {d && (
          <>
            <div class="paper-title">{d.title}</div>
            {d.authors && <div class="muted small">{cleanAuthors(d.authors, 'en')}</div>}
            <dl class="stats">
              <div>
                <dt>页</dt>
                <dd class="num">{d.pageCount}</dd>
              </div>
              <div>
                <dt>章节</dt>
                <dd class="num">{d.sections.length}</dd>
              </div>
              <div>
                <dt>图</dt>
                <dd class="num">{d.figures.filter((f) => f.kind === 'figure').length}</dd>
              </div>
              <div>
                <dt>表</dt>
                <dd class="num">{d.figures.filter((f) => f.kind === 'table').length}</dd>
              </div>
            </dl>
            {d.truncatedNote && <p class="muted small">{d.truncatedNote}</p>}
            {s.cropping && (
              <p class="muted small">
                正在截取论文原图 <span class="num">{`${s.cropping.done}/${s.cropping.of}`}</span>
              </p>
            )}
            <div class="fig-strip">
              {d.figures.slice(0, 24).map((f) => (
                <figure class="fig-thumb" title={f.caption}>
                  {f.image ? <img src={f.image} alt={f.label} /> : <div class="ph small">{f.label}</div>}
                  <figcaption>
                    {f.label} <span class="ref">p.{f.page}</span>
                  </figcaption>
                </figure>
              ))}
            </div>
            <details class="small">
              <summary>识别到的章节</summary>
              <ol class="sec-list">
                {d.sections.map((x) => (
                  <li>
                    <span class="ref">{x.number ? '§' + x.number : '·'}</span> {x.title} <span class="ref">p.{x.page}</span>
                  </li>
                ))}
              </ol>
            </details>
          </>
        )}
      </section>
      <section class="form">
        <h2 class="label">汇报设置</h2>
        <fieldset>
          <legend>汇报类型</legend>
          <div class="talks">
            {TALKS.map((t) => (
              <button class={`talk ${st.talkType === t.id ? 'on' : ''}`} aria-pressed={st.talkType === t.id} onClick={() => updateSettings({ talkType: t.id, ...(t.id === 'course' && st.minutes > 10 ? { minutes: 8 } : {}) })}>
                <span class="talk-name">{t.name}</span>
                <span class="talk-desc">{t.desc}</span>
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend>时长（分钟）</legend>
          <div class="seg">
            {[5, 8, 10, 15, 20, 30].map((m) => (
              <button class={st.minutes === m ? 'on' : ''} aria-pressed={st.minutes === m} onClick={() => updateSettings({ minutes: m })}>
                {m}
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend>PPT 语言</legend>
          <div class="seg">
            <button class={st.language === 'zh' ? 'on' : ''} aria-pressed={st.language === 'zh'} onClick={() => updateSettings({ language: 'zh' })}>
              中文，术语保留英文
            </button>
            <button class={st.language === 'en' ? 'on' : ''} aria-pressed={st.language === 'en'} onClick={() => updateSettings({ language: 'en' })}>
              English
            </button>
          </div>
        </fieldset>
        <fieldset>
          <legend>幻灯片外观</legend>
          <ThemePicker value={st.theme ?? DEFAULT_THEME} onPick={(theme) => updateSettings({ theme })} fonts={st.fonts} lang={st.language} title={d?.title} authors={d ? cleanAuthors(d.authors, st.language) : undefined} width={120} />
          <details class="font-details">
            <summary>
              字体 <span class="muted small">{fontSummary(st.fonts)}</span>
            </summary>
            <FontPicker theme={st.theme ?? DEFAULT_THEME} fonts={st.fonts} onChange={(fonts) => updateSettings({ fonts })} />
          </details>
          <p class="muted small">生成后也能在编辑页随时换，不花额度。</p>
        </fieldset>
        <label class="check">
          <input type="checkbox" checked={st.withQa} onChange={(e) => updateSettings({ withQa: (e.target as HTMLInputElement).checked })} />
          结尾附一页可能被追问的问题（备用）
        </label>
        <div class="plan-box">
          <div>
            约 <span class="num">{n + 2 + (st.withQa ? 1 : 0)}</span> 页：正文 <span class="num">{n}</span> 页，加封面、总结{st.withQa ? '、追问备用页' : ''}
          </div>
          <div class="muted small">
            {Number.isNaN(estAll) ? (
              aboutCost(estAll)
            ) : (
              <>
                大纲<span class="num">{aboutCost(estOutline)}</span>，全部生成<span class="num">{aboutCost(estAll)}</span>
              </>
            )}
          </div>
        </div>
        {s.outlineError && (
          <div class="alert error" role="alert">
            {s.outlineError}
          </div>
        )}
        <button class="btn primary big" disabled={!d || !!s.parsing} onClick={() => startOutline()}>
          生成大纲
        </button>
        <p class="muted small">先看大纲：改标题、调顺序、换配图都不花额度，确认后再逐页生成。</p>
      </section>
    </div>
  );
}

/** Two offset sheets: a paper behind a slide. */
function Logo() {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
      <rect x="2.5" y="2.5" width="12" height="15" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4" />
      <rect x="7" y="7.5" width="12.5" height="9" rx="1.5" fill="var(--accent)" />
      <rect x="9.5" y="10.5" width="5" height="1.4" rx="0.7" fill="#fff" />
      <rect x="9.5" y="13" width="7.5" height="1.4" rx="0.7" fill="rgba(255,255,255,.6)" />
    </svg>
  );
}
