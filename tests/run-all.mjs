/* Runs every test suite sequentially; exits non-zero on the first failure. */
import { readdirSync } from 'fs';
import { spawnSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const suites = readdirSync(here)
  .filter(f => f.endsWith('.mjs') && !['run-all.mjs', 'get-libs.mjs'].includes(f))
  .sort();

let failed = 0;
for (const s of suites) {
  process.stdout.write(`\n=== ${s} ===\n`);
  const r = spawnSync(process.execPath, [path.join(here, s)], { stdio: 'inherit', timeout: 120000 });
  if (r.status !== 0) { failed++; console.error(`*** ${s} FAILED`); }
}
console.log(failed ? `\n${failed} suite(s) failed` : `\nAll ${suites.length} suites pass`);
process.exit(failed ? 1 : 0);
