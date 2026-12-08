// Usage: npx vite-node tests/tools/build-pptx.ts <deck.json> <out.pptx>
import { readFileSync, writeFileSync } from 'node:fs';
import { buildPptx } from '../../src/export/pptx';
const deck = JSON.parse(readFileSync(process.argv[2], 'utf8'));
writeFileSync(process.argv[3], await buildPptx(deck));
console.log('wrote', process.argv[3]);
