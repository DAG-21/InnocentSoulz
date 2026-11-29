// Real edge-runtime smoke test for notify-helpers (Deno, not Node). The unit tests in
// ../notify-helpers run the handler under Node; this proves the deployed entrypoint boots and
// behaves under `supabase functions serve`.
//
//   npx supabase start                       (repo root)
//   pnpm functions:serve                     (second terminal, repo root)
//   pnpm --filter functions smoke
//
// Needs the service role key: SUPABASE_SERVICE_ROLE_KEY, or it is read from `npx supabase status -o env`.
import { afterAll, describe, expect, it } from 'vitest';
import { execSync } from 'node:child_process';
import { resolve } from 'node:path';
import { createClient } from '@supabase/supabase-js';

const API = process.env.SUPABASE_URL ?? 'http://127.0.0.1:55321';
const FN = `${API}/functions/v1/notify-helpers`;

function serviceRoleKey(): string {
  if (process.env.SUPABASE_SERVICE_ROLE_KEY) return process.env.SUPABASE_SERVICE_ROLE_KEY;
  const out = execSync('npx --yes supabase status -o env', {
    cwd: resolve(__dirname, '../../..'),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const m = /^SERVICE_ROLE_KEY="([^"]+)"/m.exec(out);
  if (!m) throw new Error('SUPABASE_SERVICE_ROLE_KEY not set and `supabase status` did not provide it');
  return m[1];
}

const KEY = serviceRoleKey();
const admin = createClient(API, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const post = (blipId: string, auth?: string) =>
  fetch(FN, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) },
    body: JSON.stringify({ blipId }),
  });

const blips: string[] = [];
afterAll(async () => {
  if (blips.length) await admin.from('blips').delete().in('id', blips); // admin_alerts cascade
});

describe('notify-helpers under the real edge runtime', () => {
  it('rejects a call without the service role key', async () => {
    const res = await post('00000000-0000-4000-8000-000000000000');
    expect([401, 403]).toContain(res.status);
    const wrong = await post('00000000-0000-4000-8000-000000000000', 'Bearer not-the-key');
    expect([401, 403]).toContain(wrong.status);
  });

  it('with no helper in range returns 200 and records exactly one no_helper_in_range alert', async () => {
    // Middle of the South Pacific: no helper's base location is anywhere near.
    const { data, error } = await admin
      .from('blips')
      .insert({ location: 'SRID=4326;POINT(-140.0 -45.0)', animal_type: 'dog', need: 'injured' })
      .select('id')
      .single();
    if (error) throw new Error(error.message);
    blips.push(data.id);

    const first = await post(data.id, `Bearer ${KEY}`);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ matched: 0, sent: 0, failed: 0 });
    const count = async () =>
      (await admin.from('admin_alerts').select('id', { count: 'exact', head: true }).eq('blip_id', data.id).eq('kind', 'no_helper_in_range')).count;
    expect(await count()).toBe(1);

    const again = await post(data.id, `Bearer ${KEY}`);
    expect(again.status).toBe(200);
    expect(await count()).toBe(1);
  });
});
