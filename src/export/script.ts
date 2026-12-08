import JSZip from 'jszip';
import { formatRefs } from '../checks/sources';
import { LAYOUT_NAMES } from '../layouts';
import type { Deck, Slide } from '../schema/deck';

/**
 * Deck → speaker script as a Word document (.docx): one section per slide with
 * its speaker notes, timing (per slide and running), sources, and the slide's
 * own points for slides without notes. Built directly as WordprocessingML so no
 * extra dependency ships in the bundle.
 */

const TALK = {
  zh: { group_meeting: '组会论文分享', own_work: '自己的工作汇报', course: '课程展示' },
  en: { group_meeting: 'Paper reading', own_work: 'Research talk', course: 'Course presentation' },
} as const;

const L = {
  zh: { script: '演讲稿', slide: '第 {n} 页', sec: '约 {s} 秒', at: '讲到这页时约 {t}', total: '共 {n} 页，预计 {t}', src: '出处', layout: '版式', points: '页面要点（本页没有讲稿）', paper: '论文', note: '每页讲稿取自 PaperDeck 的演讲者备注；时间按每页设定的时长累计。' },
  en: { script: 'Speaker script', slide: 'Slide {n}', sec: '~{s} s', at: 'starts at ~{t}', total: '{n} slides, about {t}', src: 'Source', layout: 'Layout', points: 'Slide points (no notes for this slide)', paper: 'Paper', note: 'Notes come from PaperDeck speaker notes; times add up the duration set for each slide.' },
};

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fill = (t: string, v: Record<string, string | number>) => t.replace(/\{(\w+)\}/g, (_m, k: string) => String(v[k] ?? ''));
const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;

function run(text: string, rPr = ''): string {
  return `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
}
function para(runs: string, style?: string, pPr = ''): string {
  return `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${pPr}</w:pPr>${runs}</w:p>`;
}

/** Plain-text points of a slide, for slides that have no speaker notes. */
export function slidePoints(slide: Slide): string[] {
  const c = slide.content as Record<string, unknown> | null;
  if (!c) return slide.plan?.points ?? [];
  const out: string[] = [];
  const add = (v: unknown) => typeof v === 'string' && v.trim() && out.push(v.trim());
  for (const k of ['subtitle', 'text', 'caption']) add(c[k]);
  for (const k of ['bullets', 'takeaways', 'discussion']) (c[k] as string[] | undefined)?.forEach(add);
  for (const side of ['left', 'right'] as const) {
    const col = c[side] as { heading: string; bullets: string[] } | undefined;
    if (col) out.push(`${col.heading}：${col.bullets.join('；')}`);
  }
  (c.steps as { name: string; desc: string }[] | undefined)?.forEach((s) => out.push(s.desc ? `${s.name}：${s.desc}` : s.name));
  (c.items as { value?: string; label?: string; question?: string; answerPoints?: string[] }[] | undefined)?.forEach((it) =>
    out.push(it.question ? `${it.question} —— ${(it.answerPoints ?? []).join('；')}` : `${it.value} ${it.label}`),
  );
  return out;
}

export async function buildScriptDocx(deck: Deck): Promise<Uint8Array> {
  const lang = deck.meta.language;
  const t = L[lang];
  const total = deck.slides.reduce((a, s) => a + (s.seconds || 0), 0);
  const body: string[] = [];
  body.push(para(run(deck.meta.title || deck.meta.paperTitle), 'Title'));
  body.push(para(run(t.script), 'Subtitle'));
  const meta = [TALK[lang][deck.meta.talkType], fill(t.total, { n: deck.slides.length, t: mmss(total) })].join(' · ');
  body.push(para(run(meta), 'Meta'));
  if (deck.meta.paperTitle !== deck.meta.title) body.push(para(run(`${t.paper}：${deck.meta.paperTitle}`), 'Meta'));
  if (deck.meta.authors) body.push(para(run(deck.meta.authors), 'Meta'));
  body.push(para(run(t.note), 'Hint'));

  let at = 0;
  deck.slides.forEach((s, i) => {
    const head = `${fill(t.slide, { n: i + 1 })}  ${s.title}`;
    body.push(para(run(head), 'Heading1'));
    const info = [fill(t.sec, { s: s.seconds || 0 }), fill(t.at, { t: mmss(at) }), `${t.layout}：${LAYOUT_NAMES[s.layout]}`];
    const refs = formatRefs(s.sources);
    if (refs) info.push(`${t.src}：${refs}`);
    body.push(para(run(info.join(' · ')), 'Meta'));
    const notes = s.notes.trim();
    if (notes) {
      for (const line of notes.split(/\n+/)) if (line.trim()) body.push(para(run(line.trim()), 'Script'));
    } else {
      const pts = slidePoints(s);
      if (pts.length) {
        body.push(para(run(t.points), 'Hint'));
        for (const p of pts) body.push(para(run(p), 'Point'));
      }
    }
    at += s.seconds || 0;
  });

  const font = lang === 'zh' ? 'Microsoft YaHei' : 'Georgia';
  const headFont = lang === 'zh' ? 'STZhongsong' : 'Georgia';
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia" w:eastAsia="${font}" w:cs="Georgia"/><w:sz w:val="22"/><w:lang w:val="${lang === 'zh' ? 'en-US' : 'en-US'}" w:eastAsia="zh-CN"/></w:rPr></w:rPrDefault>
<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="360" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="80"/></w:pPr><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia" w:eastAsia="${headFont}"/><w:b/><w:sz w:val="40"/><w:color w:val="1E1A16"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:sz w:val="26"/><w:color w:val="B4462B"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Script"/><w:pPr><w:keepNext/><w:spacing w:before="360" w:after="60"/><w:pBdr><w:top w:val="single" w:sz="6" w:space="8" w:color="1E1A16"/></w:pBdr><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia" w:eastAsia="${headFont}"/><w:b/><w:sz w:val="28"/><w:color w:val="1E1A16"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Meta"><w:name w:val="Meta"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="60"/></w:pPr><w:rPr><w:sz w:val="18"/><w:color w:val="6F6658"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Hint"><w:name w:val="Hint"/><w:basedOn w:val="Meta"/><w:pPr><w:spacing w:before="120"/></w:pPr><w:rPr><w:i/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Script"><w:name w:val="Script"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="80" w:after="80" w:line="400" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="24"/><w:color w:val="1E1A16"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Point"><w:name w:val="Point"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="360" w:hanging="240"/></w:pPr><w:rPr><w:color w:val="3B352D"/></w:rPr></w:style>
</w:styles>`;
  // Bullet glyph for points without numbering definitions.
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body.join('').replace(/<w:pStyle w:val="Point"\/><\/w:pPr>(<w:r><w:t xml:space="preserve">)/g, '<w:pStyle w:val="Point"/></w:pPr>$1• ')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
  );
  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
  );
  zip.file(
    'docProps/core.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(deck.meta.title)} · ${t.script}</dc:title><dc:creator>PaperDeck</dc:creator></cp:coreProperties>`,
  );
  zip.file('word/document.xml', doc);
  zip.file('word/styles.xml', styles);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export function scriptFileName(deck: Deck) {
  const base = deck.meta.paperTitle.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'PaperDeck';
  return `${base} - ${deck.meta.language === 'zh' ? '演讲稿' : 'Speaker script'}.docx`;
}
