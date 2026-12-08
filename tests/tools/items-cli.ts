import { readFileSync } from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractPages } from '../../src/pdf/extract';
const [file, pg, y0, y1] = process.argv.slice(2);
const doc = await pdfjs.getDocument({ data: new Uint8Array(readFileSync(file)), isEvalSupported: false, verbosity: 0 }).promise;
const pages = await extractPages(doc as never);
for (const i of pages[+pg - 1].items) if (i.y > +y0 && i.y < +y1) console.log(Math.round(i.x), Math.round(i.x + i.w), Math.round(i.y), i.h.toFixed(1), JSON.stringify(i.str));
