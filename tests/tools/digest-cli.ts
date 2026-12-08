// Usage: npx vite-node tests/tools/digest-cli.ts <pdf> [--json out.json]
import { readFileSync, writeFileSync } from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractPages } from '../../src/pdf/extract';
import { buildDigest } from '../../src/pdf/digest';

const file = process.argv[2];
const data = new Uint8Array(readFileSync(file));
const doc = await pdfjs.getDocument({ data, isEvalSupported: false, verbosity: 0 }).promise;
const pages = await extractPages(doc as never);
const d = buildDigest(pages);
const out = process.argv.indexOf('--json');
if (out > 0) writeFileSync(process.argv[out + 1], JSON.stringify(d, null, 1));
console.log('TITLE:', d.title);
console.log('AUTHORS:', d.authors.slice(0, 120));
console.log('ABSTRACT:', d.abstract.slice(0, 200), '…', d.abstract.length);
console.log('PAGES:', d.pageCount, '| chars', d.totalChars, '|', d.truncatedNote);
for (const s of d.sections) console.log(`  [${s.id}] p${s.page} ${s.title} (${s.text.length}) breaks=${JSON.stringify(s.breaks ?? [])} :: ${s.text.slice(0, 70)}`);
for (const f of d.figures) {
  console.log(`  ${f.id} p${f.page} bbox=${f.bbox?.map(Math.round).join(',')} :: ${f.caption.slice(0, 80)}`);
  console.log(`     RAW: ${(f.rawText ?? '').slice(0, 160).split('\n').join(' / ')}`);
}
