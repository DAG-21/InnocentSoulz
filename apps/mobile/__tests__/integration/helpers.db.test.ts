// Real DB-backed test of the helper data layer against the LOCAL Supabase stack.
// Run:  npx supabase start   (repo root)   then   pnpm --filter mobile test:integration
// Override with SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY for another stack.
import { afterAll, describe, expect, it } from 'vitest';
import { execSync } from 'node:child_process';
import { resolve } from 'node:path';
import postgres from 'postgres';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  createHelperRow,
  fetchAlertRadiusM,
  fetchMyHelper,
  signUpHelper,
  updateMyHelper,
} from '../../lib/helpers';
import type { SignupInput } from '../../lib/validation';

const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:55321';
// Standard public local-dev keys (identical on every `supabase start`).
const ANON =
  process.env.SUPABASE_ANON_KEY ??
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
// The service_role key must never be committed. Take it from SUPABASE_SERVICE_ROLE_KEY, or ask the
// running local stack (`npx supabase status -o env`).
function serviceRoleKey(): string {
  if (process.env.SUPABASE_SERVICE_ROLE_KEY) return process.env.SUPABASE_SERVICE_ROLE_KEY;
  try {
    const out = execSync('npx --yes supabase status -o env', { cwd: resolve(__dirname, '../../../..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const m = /^SERVICE_ROLE_KEY="([^"]+)"/m.exec(out);
    if (m) return m[1];
  } catch {
    // fall through to the error below
  }
  throw new Error(
    'SUPABASE_SERVICE_ROLE_KEY is not set and `npx supabase status -o env` could not provide it. ' +
      'Start the local stack (`npx supabase start`) or export SUPABASE_SERVICE_ROLE_KEY.',
  );
}
const SERVICE = serviceRoleKey();

const newClient = (key = ANON) => createClient(URL, key, { auth: { persistSession: false, autoRefreshToken: false } });
const admin = newClient(SERVICE);
const run = Math.random().toString(36).slice(2, 8);
const created: string[] = [];

function input(tag: string, over: Partial<SignupInput> = {}): SignupInput {
  return {
    type: 'clinic',
    name: `Test Clinic ${tag}`,
    phone: '+91 98765 43210',
    services: ['first aid', 'vaccination'],
    hours: '9am-5pm',
    email: `helper-${tag}-${run}@example.test`,
    password: 'correct-horse-battery',
    location: { lat: 12.971599, lng: 77.594566 },
    ...over,
  };
}

async function signUp(tag: string, over: Partial<SignupInput> = {}) {
  const client = newClient();
  const id = await signUpHelper(client, input(tag, over));
  created.push(id);
  return { client, id };
}

afterAll(async () => {
  for (const id of created) await admin.auth.admin.deleteUser(id);
});

describe('helper data layer against the local stack', () => {
  it('signs up, writes the geography point, and reads it back', async () => {
    const { client, id } = await signUp('a');
    const me = await fetchMyHelper(client, id);
    expect(me).toMatchObject({
      id,
      type: 'clinic',
      name: 'Test Clinic a',
      services: ['first aid', 'vaccination'],
      hours: '9am-5pm',
    });
    expect(me!.location!.lat).toBeCloseTo(12.971599, 6);
    expect(me!.location!.lng).toBeCloseTo(77.594566, 6);

    // The same point as PostGIS sees it: the stored value is a real geography, longitude first.
    const row = await admin.from('helpers').select('status, base_location').eq('id', id).single();
    expect(row.data!.status).toBe('verified');
    const sql = postgres(process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:55322/postgres');
    try {
      const [pt] = await sql`
        select extensions.st_y(base_location::extensions.geometry) as lat,
               extensions.st_x(base_location::extensions.geometry) as lng,
               extensions.st_srid(base_location::extensions.geometry) as srid
        from public.helpers where id = ${id}`;
      expect(pt.lat).toBeCloseTo(12.971599, 6);
      expect(pt.lng).toBeCloseTo(77.594566, 6);
      expect(pt.srid).toBe(4326);
    } finally {
      await sql.end();
    }
  });

  it('lets a helper edit their profile and re-capture their location', async () => {
    const { client, id } = await signUp('b');
    await updateMyHelper(
      client,
      id,
      { name: 'Renamed', phone: '+91 91234 56789', services: ['surgery'], hours: '' },
      { lat: -33.8688, lng: 151.2093 },
    );
    const me = await fetchMyHelper(client, id);
    expect(me).toMatchObject({ name: 'Renamed', phone: '+91 91234 56789', services: ['surgery'], hours: '' });
    expect(me!.location!.lat).toBeCloseTo(-33.8688, 6);
    expect(me!.location!.lng).toBeCloseTo(151.2093, 6);
  });

  it('keeps helpers apart and forbids status changes', async () => {
    const a = await signUp('c');
    const b = await signUp('d');

    // B cannot see or change A's row (RLS filters it to zero rows rather than erroring).
    expect(await fetchMyHelper(b.client, a.id)).toBeNull();
    await expect(
      updateMyHelper(b.client, a.id, { name: 'Hijacked', phone: '+1 555 0100', services: [], hours: '' }),
    ).rejects.toThrow();
    const check = await admin.from('helpers').select('name').eq('id', a.id).single();
    expect(check.data!.name).toBe('Test Clinic c');

    // A cannot change their own status (trigger) ...
    const upd = await a.client.from('helpers').update({ status: 'rejected' }).eq('id', a.id);
    expect(upd.error?.code).toBe('42501');
    // ... nor insert a row for someone else or with a non-verified status.
    const other = await a.client.from('helpers').insert({ id: b.id, type: 'ngo', name: 'x', phone: '1234567' });
    expect(other.error).not.toBeNull();
    const eve = await newClient().auth.signUp({ email: `eve-${run}@example.test`, password: 'correct-horse-battery' });
    created.push(eve.data.user!.id);
    const eveClient = newClient();
    await eveClient.auth.signInWithPassword({ email: `eve-${run}@example.test`, password: 'correct-horse-battery' });
    const pending = await eveClient
      .from('helpers')
      .insert({ id: eve.data.user!.id, type: 'ngo', name: 'x', phone: '1234567', status: 'pending' });
    expect(pending.error).not.toBeNull();
  });

  it('recovers an account whose helpers row was never written, and rejects true duplicates', async () => {
    const tag = 'e';
    const orphan = newClient();
    const su = await orphan.auth.signUp({ email: input(tag).email, password: input(tag).password });
    created.push(su.data.user!.id);
    await orphan.auth.signOut();

    const client = newClient();
    const id = await signUpHelper(client, input(tag));
    expect(id).toBe(su.data.user!.id);
    expect((await fetchMyHelper(client, id))!.name).toBe('Test Clinic e');

    await expect(signUpHelper(newClient(), input(tag))).rejects.toThrow(/already exists/);
  });

  it('lets an account with no helpers row sign in and create the row through the data layer', async () => {
    const tag = 'g';
    const { email, password } = input(tag);
    const su = await newClient().auth.signUp({ email, password });
    created.push(su.data.user!.id);

    const client = newClient();
    const login = await client.auth.signInWithPassword({ email, password });
    expect(login.error).toBeNull();
    const id = login.data.user!.id;
    expect(await fetchMyHelper(client, id)).toBeNull();

    await createHelperRow(client, id, input(tag));
    const me = await fetchMyHelper(client, id);
    expect(me).toMatchObject({ id, type: 'clinic', name: 'Test Clinic g' });
    expect(me!.location!.lat).toBeCloseTo(12.971599, 6);
    expect(me!.location!.lng).toBeCloseTo(77.594566, 6);
  });

  it('createHelperRow is rejected for an unauthenticated client', async () => {
    await expect(
      createHelperRow(newClient(), '00000000-0000-0000-0000-000000000001', input('f')),
    ).rejects.toThrow();
  });

  it('reads the alert radius setting as anon', async () => {
    const anon: SupabaseClient = newClient();
    const radius = await fetchAlertRadiusM(anon);
    expect(typeof radius).toBe('number');
    expect(radius).toBeGreaterThan(0);
  });
});
