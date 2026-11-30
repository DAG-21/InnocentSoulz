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
import {
  claimBlip,
  fetchBlip,
  fetchInbox,
  getBlipContact,
  markAttended,
  registerPushToken,
  sendLivePosition,
  stopSharingPosition,
  unregisterPushToken,
} from '../../lib/blips';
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

const createdBlips: string[] = [];
let originalRadius: unknown;

afterAll(async () => {
  if (originalRadius !== undefined) await admin.from('settings').update({ value: originalRadius }).eq('key', 'alert_radius_m');
  if (createdBlips.length) await admin.from('blips').delete().in('id', createdBlips);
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

describe('push token and inbox against the local stack', () => {
  // A remote spot of ocean-side land so only this run's blips fall inside the helper's radius.
  const base = { lat: -45.0, lng: 170.0 + Math.random() * 5 };
  const at = (dLat: number) => `SRID=4326;POINT(${base.lng} ${base.lat + dLat})`;

  async function blip(dLat: number, over: Record<string, unknown> = {}): Promise<string> {
    const { data, error } = await admin
      .from('blips')
      .insert({ location: at(dLat), animal_type: 'dog', need: 'injured', contact_phone: '+999 secret', ...over })
      .select('id')
      .single();
    if (error) throw new Error(error.message);
    createdBlips.push(data.id);
    return data.id;
  }
  const ids = (list: { id: string }[]) => list.map((b) => b.id);

  it('registers a token once and moves it to the next helper on the same device', async () => {
    const a = await signUp('push-a');
    const b = await signUp('push-b');
    const token = `ExponentPushToken[${run}-device]`;
    await registerPushToken(a.client, token);
    await registerPushToken(a.client, token);
    let rows = await admin.from('push_tokens').select('helper_id').eq('token', token);
    expect(rows.data).toEqual([{ helper_id: a.id }]);

    await registerPushToken(b.client, token);
    rows = await admin.from('push_tokens').select('helper_id').eq('token', token);
    expect(rows.data).toEqual([{ helper_id: b.id }]);
  });

  it('returns blips inside the alert radius, not outside, and follows settings.alert_radius_m', async () => {
    const h = await signUp('inbox-a', { location: base });
    const near = await blip(0.01); // about 1.1 km
    const far = await blip(0.05); // about 5.5 km

    const inbox = await fetchInbox(h.client);
    expect(ids(inbox)).toContain(near);
    expect(ids(inbox)).not.toContain(far);
    const row = inbox.find((x) => x.id === near)!;
    expect(row.distanceM).toBeGreaterThan(1000);
    expect(row.distanceM).toBeLessThan(1200);
    expect(row).toMatchObject({ animalType: 'dog', need: 'injured', status: 'open', reportCount: 1 });
    expect(JSON.stringify(inbox)).not.toMatch(/secret|contact_phone|token_hash/);

    const cur = await admin.from('settings').select('value').eq('key', 'alert_radius_m').single();
    originalRadius ??= cur.data!.value;
    await admin.from('settings').update({ value: 8000 }).eq('key', 'alert_radius_m');
    expect(ids(await fetchInbox(h.client))).toEqual(expect.arrayContaining([near, far]));
    await admin.from('settings').update({ value: 500 }).eq('key', 'alert_radius_m');
    expect(ids(await fetchInbox(h.client))).not.toContain(near);
    await admin.from('settings').update({ value: originalRadius }).eq('key', 'alert_radius_m');
  });

  it('claims, then attended removes the blip from the inbox', async () => {
    const h = await signUp('inbox-b', { location: base });
    const id = await blip(0.002);
    expect((await fetchInbox(h.client)).find((x) => x.id === id)!.status).toBe('open');

    await claimBlip(h.client, id);
    expect((await fetchInbox(h.client)).find((x) => x.id === id)!.status).toBe('responding');
    expect((await fetchBlip(h.client, id))!.status).toBe('responding');

    await markAttended(h.client, id, '  fed and taken to the clinic  ');
    expect(ids(await fetchInbox(h.client))).not.toContain(id);
    expect(await fetchBlip(h.client, id)).toBeNull();
    const row = await admin.from('blips').select('status, attended_by, attended_note').eq('id', id).single();
    expect(row.data).toEqual({ status: 'attended', attended_by: h.id, attended_note: 'fed and taken to the clinic' });
  });

  it('refuses anon and signed-in non-helpers', async () => {
    const id = await blip(0.003);
    const anon = newClient();
    await expect(fetchInbox(anon)).rejects.toThrow();
    await expect(claimBlip(anon, id)).rejects.toThrow();
    await expect(markAttended(anon, id)).rejects.toThrow();
    await expect(registerPushToken(anon, 'ExponentPushToken[anon]')).rejects.toThrow();

    const email = `nonhelper-${run}@example.test`;
    const su = await newClient().auth.signUp({ email, password: 'correct-horse-battery' });
    created.push(su.data.user!.id);
    const nh = newClient();
    await nh.auth.signInWithPassword({ email, password: 'correct-horse-battery' });
    await expect(fetchInbox(nh)).rejects.toThrow(/only helpers/);
    await expect(claimBlip(nh, id)).rejects.toThrow(/only helpers/);
    await expect(markAttended(nh, id)).rejects.toThrow(/only helpers/);
    await expect(registerPushToken(nh, 'ExponentPushToken[nh]')).rejects.toThrow(/only helpers/);
    const row = await admin.from('blips').select('status').eq('id', id).single();
    expect(row.data!.status).toBe('open');
  });
});

describe('push token lifecycle against the local stack', () => {
  it('unregister removes only the caller own token; bad token shapes are rejected', async () => {
    const a = await signUp('tok-a');
    const b = await signUp('tok-b');
    const ta = `ExponentPushToken[${run}-a]`;
    const tb = `ExpoPushToken[${run}-b]`;
    await registerPushToken(a.client, ta);
    await registerPushToken(b.client, tb);

    await unregisterPushToken(a.client, tb); // not a's token: silently nothing
    expect((await admin.from('push_tokens').select('token').eq('token', tb)).data).toHaveLength(1);
    await unregisterPushToken(a.client, ta);
    expect((await admin.from('push_tokens').select('token').eq('token', ta)).data).toHaveLength(0);

    await expect(registerPushToken(a.client, 'garbage')).rejects.toThrow(/invalid push token/);
    await expect(registerPushToken(a.client, `ExponentPushToken[${'x'.repeat(250)}]`)).rejects.toThrow(/invalid push token/);
    await expect(unregisterPushToken(newClient(), ta)).rejects.toThrow();
  });
});

describe('claim-gated contact and live sharing against the local stack', () => {
  const base = { lat: -46.0, lng: 168.0 + Math.random() * 5 };
  async function newBlip(over: Record<string, unknown> = {}): Promise<string> {
    const { data, error } = await admin
      .from('blips')
      .insert({
        location: `SRID=4326;POINT(${base.lng} ${base.lat})`,
        animal_type: 'dog',
        need: 'injured',
        contact_phone: '+91 90000 12345',
        reporter_name: 'Reporter R',
        ...over,
      })
      .select('id')
      .single();
    if (error) throw new Error(error.message);
    createdBlips.push(data.id);
    return data.id;
  }

  it('returns phone and name only to the helper who claimed', async () => {
    const a = await signUp('contact-a', { location: base });
    const b = await signUp('contact-b', { location: base });
    const id = await newBlip();

    expect(await getBlipContact(a.client, id)).toBeNull(); // not claimed yet
    await claimBlip(a.client, id);
    expect(await getBlipContact(a.client, id)).toEqual({ phone: '+91 90000 12345', name: 'Reporter R' });
    expect(await getBlipContact(b.client, id)).toBeNull();
    await expect(getBlipContact(newClient(), id)).rejects.toThrow(/permission denied/); // anon: no execute grant

    const inbox = await fetchInbox(a.client);
    expect(JSON.stringify(inbox)).not.toMatch(/90000 12345|Reporter R/);
  });

  it('a claimed helper far from the blip, or a blip attended over 24 h ago, gets no contact', async () => {
    const near = await signUp('contact-near', { location: base });
    const far = await signUp('contact-far', { location: { lat: base.lat + 5, lng: base.lng } });
    const id = await newBlip();
    await claimBlip(near.client, id);
    await claimBlip(far.client, id);
    expect(await getBlipContact(near.client, id)).toMatchObject({ phone: '+91 90000 12345' });
    expect(await getBlipContact(far.client, id)).toBeNull(); // claimed, but outside alert_radius_m

    const hourAgo = new Date(Date.now() - 3600_000).toISOString();
    await admin.from('blips').update({ status: 'attended', attended_at: hourAgo }).eq('id', id);
    expect(await getBlipContact(near.client, id)).toMatchObject({ phone: '+91 90000 12345' });
    const dayAgo = new Date(Date.now() - 25 * 3600_000).toISOString();
    await admin.from('blips').update({ attended_at: dayAgo }).eq('id', id);
    expect(await getBlipContact(near.client, id)).toBeNull();
  });

  it('returns still_there and can_stay to the claiming helper, omitting them when unanswered', async () => {
    const a = await signUp('contact-sc', { location: base });
    const answered = await newBlip({ still_there: true, can_stay: false });
    const blank = await newBlip();
    await claimBlip(a.client, answered);
    await claimBlip(a.client, blank);
    expect(await getBlipContact(a.client, answered)).toMatchObject({ stillThere: true, canStay: false });
    const none = await getBlipContact(a.client, blank);
    expect(none).not.toHaveProperty('stillThere');
    expect(none).not.toHaveProperty('canStay');
  });

  it('a claimed blip with no contact details yields an empty contact', async () => {
    const a = await signUp('contact-c', { location: base });
    const id = await newBlip({ contact_phone: null, reporter_name: null });
    await claimBlip(a.client, id);
    expect(await getBlipContact(a.client, id)).toEqual({});
  });

  it('sharing makes a public_live_helpers row and stopping removes it', async () => {
    const a = await signUp('live-a', { type: 'volunteer', location: base });
    const pt = { lat: base.lat + 0.001, lng: base.lng + 0.001 };
    const near = async () =>
      ((await newClient().from('public_live_helpers').select('type, lat, lng')).data ?? []).filter(
        (r: any) => Math.abs(r.lat - pt.lat) < 1e-4 && Math.abs(r.lng - pt.lng) < 1e-4,
      );

    expect(await near()).toHaveLength(0);
    await sendLivePosition(a.client, pt.lat, pt.lng);
    const rows = await near();
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0]).sort()).toEqual(['lat', 'lng', 'type']);
    expect(rows[0].type).toBe('volunteer');
    await stopSharingPosition(a.client);
    expect(await near()).toHaveLength(0);
    await expect(sendLivePosition(newClient(), pt.lat, pt.lng)).rejects.toThrow();
  });
});
