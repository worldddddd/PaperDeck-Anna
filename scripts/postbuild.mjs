// Sanity checks on the built bundle before it is pushed to Anna.
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
const ALLOWED = /\.(html|css|js|json|txt|png|jpe?g|gif|webp|svg|woff2?|ttf|otf|wasm)$/i;
let total = 0;
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
for (const f of walk('bundle')) {
  const size = statSync(f).size;
  total += size;
  if (!ALLOWED.test(f)) throw new Error(`file type not allowed in an Anna bundle: ${f}`);
  if (size > 10 * 1024 * 1024) throw new Error(`file over 10 MB: ${f}`);
}
console.log(`bundle OK: ${(total / 1024 / 1024).toFixed(2)} MB`);
