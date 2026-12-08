// Copies runtime assets into public/ (served by vite dev and copied into bundle/ on build).
// - pdf.js worker as .js (the Anna bundle only accepts known content types; .mjs is avoided),
//   prefixed with a Promise.withResolvers polyfill for older Chromium shells
// - the sample paper as base64 text (application/pdf is not an allowed bundle content type)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

mkdirSync('public', { recursive: true });
const polyfill =
  'if(typeof Promise.withResolvers!=="function"){Promise.withResolvers=function(){let a,b;const p=new Promise((x,y)=>{a=x;b=y});return{promise:p,resolve:a,reject:b}}}\n';
writeFileSync('public/pdf.worker.min.js', polyfill + readFileSync('node_modules/pdfjs-dist/build/pdf.worker.min.mjs', 'utf8'));
writeFileSync('public/sample-paper.txt', readFileSync('samples/llama-2302.13971.pdf').toString('base64'));
console.log('prepared public/ assets');
