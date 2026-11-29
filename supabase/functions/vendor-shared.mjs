// The Supabase CLI only mounts supabase/functions into the edge runtime container, so the
// workspace package `shared` (packages/shared) is not importable from there. This copies its
// sources into _vendor/shared, which deno.json maps `shared` to.
//
//   node vendor-shared.mjs          copy (run by `pnpm functions:serve` / `functions:deploy`)
//   node vendor-shared.mjs --check  fail (exit 1) if _vendor is missing or differs from packages/shared
//
// _vendor/ is generated and git-ignored; Node/vitest resolve `shared` via the pnpm workspace link,
// so a stale copy would silently diverge. CI calls `pnpm functions:vendor:check` (or `functions:vendor`).
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const from = join(here, '..', '..', 'packages', 'shared', 'src');
const to = join(here, '_vendor', 'shared');
const sources = () => readdirSync(from).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts')).sort();

if (process.argv.includes('--check')) {
  const fail = (why) => {
    console.error(`supabase/functions/_vendor is ${why}.\nRun \`pnpm functions:vendor\` (it is run automatically by \`pnpm functions:serve\` and \`pnpm functions:deploy\`).`);
    process.exit(1);
  };
  if (!existsSync(to)) fail('missing');
  const have = readdirSync(to).sort();
  const want = sources();
  if (have.join() !== want.join()) fail('out of date (file list differs from packages/shared/src)');
  for (const f of want) {
    if (!readFileSync(join(from, f)).equals(readFileSync(join(to, f)))) fail(`out of date (${f} differs from packages/shared/src)`);
  }
  console.log('functions _vendor/shared is up to date');
} else {
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  for (const f of sources()) cpSync(join(from, f), join(to, f));
}
