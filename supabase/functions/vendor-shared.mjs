// The Supabase CLI only mounts supabase/functions into the edge runtime container, so the
// workspace package `shared` (packages/shared) is not importable from there. This copies its
// sources into _vendor/shared, which deno.json maps `shared` to. Run before `functions serve`
// or `functions deploy`. _vendor/ is generated and git-ignored; Node/vitest still resolve
// `shared` through the pnpm workspace link.
import { cpSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const from = join(here, '..', '..', 'packages', 'shared', 'src');
const to = join(here, '_vendor', 'shared');
rmSync(to, { recursive: true, force: true });
mkdirSync(to, { recursive: true });
for (const f of readdirSync(from)) {
  if (f.endsWith('.ts') && !f.endsWith('.test.ts')) cpSync(join(from, f), join(to, f));
}
