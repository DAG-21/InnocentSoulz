import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import postgres from 'postgres';
import { handleNotifyHelpers, type Deps } from './handler.ts';

const sql = postgres('postgresql://postgres:postgres@127.0.0.1:55322/postgres', { onnotice: () => {} });
const SERVICE_KEY = 'service-key-for-tests';
const BLIP = 'cccccccc-0000-0000-0000-000000000001';
const H1 = 'dddddddd-0000-0000-0000-000000000001';
const H2 = 'dddddddd-0000-0000-0000-000000000002';
const H_FAR = 'dddddddd-0000-0000-0000-000000000003';

interface Sent {
  to: string;
  title: string;
  body: string;
  data: { blipId: string };
}
let calls: Sent[][];
let failTokens: Set<string>;
let notRegistered: Set<string>;
let throwOnCall: number | null;

const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
  expect(String(url)).toBe('https://exp.host/--/api/v2/push/send');
  const messages = JSON.parse(init!.body as string) as Sent[];
  calls.push(messages);
  if (throwOnCall === calls.length) throw new Error('network down');
  const data = messages.map((m) =>
    notRegistered.has(m.to)
      ? { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } }
      : failTokens.has(m.to)
        ? { status: 'error', message: 'boom', details: { error: 'MessageRateExceeded' } }
        : { status: 'ok', id: 'x' },
  );
  return new Response(JSON.stringify({ data }), { status: 200 });
}) as typeof fetch;

const deps = (): Deps => ({ sql, serviceRoleKey: SERVICE_KEY, fetch: fakeFetch });
const req = (body: unknown, auth: string | null = `Bearer ${SERVICE_KEY}`) =>
  new Request('http://localhost/notify-helpers', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const alerts = () => sql`select kind from admin_alerts where blip_id = ${BLIP}`;

beforeEach(async () => {
  await sql`truncate blips, helpers, rate_limits cascade`;
  await sql`delete from auth.users where email like 'nh-%@example.com'`;
  for (const [id, n] of [[H1, 1], [H2, 2], [H_FAR, 3]] as const) {
    await sql`insert into auth.users (id, instance_id, aud, role, email)
      values (${id}, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', ${`nh-${n}@example.com`})`;
  }
  await sql`insert into helpers (id, type, name, phone, base_location) values
    (${H1}, 'volunteer', 'one', '+1', 'SRID=4326;POINT(0.005 0)'::extensions.geography),
    (${H2}, 'clinic', 'two', '+2', 'SRID=4326;POINT(0.006 0)'::extensions.geography),
    (${H_FAR}, 'ngo', 'far', '+3', 'SRID=4326;POINT(1 0)'::extensions.geography)`;
  await sql`insert into blips (id, location, animal_type, need, idempotency_key)
    values (${BLIP}, 'SRID=4326;POINT(0 0)'::extensions.geography, 'dog', 'injured', 'nh-1')`;
  calls = [];
  failTokens = new Set();
  notRegistered = new Set();
  throwOnCall = null;
});
afterAll(async () => {
  await sql`truncate blips, helpers cascade`;
  await sql`delete from auth.users where email like 'nh-%@example.com'`;
  await sql.end();
});

const addTokens = async (...rows: [string, string][]) => {
  for (const [helper, token] of rows) await sql`insert into push_tokens (helper_id, token) values (${helper}, ${token})`;
};

describe('notify-helpers', () => {
  it('sends one push per token to matched helpers', async () => {
    await addTokens([H1, 'ExpoPushToken[a1]'], [H1, 'ExpoPushToken[a2]'], [H2, 'ExpoPushToken[b1]'], [H_FAR, 'ExpoPushToken[far]']);
    const res = await handleNotifyHelpers(req({ blipId: BLIP }), deps());
    expect(res.status).toBe(200);
    const sent = calls.flat();
    expect(sent.map((m) => m.to).sort()).toEqual(['ExpoPushToken[a1]', 'ExpoPushToken[a2]', 'ExpoPushToken[b1]']);
    expect(sent.every((m) => m.data.blipId === BLIP)).toBe(true);
    expect(JSON.stringify(sent)).not.toContain('+1');
    expect(await alerts()).toHaveLength(0);
  });

  it('batches pushes in groups of 100', async () => {
    for (let i = 0; i < 150; i++) await addTokens([H1, `ExpoPushToken[t${i}]`]);
    await handleNotifyHelpers(req({ blipId: BLIP }), deps());
    expect(calls.map((c) => c.length)).toEqual([100, 50]);
  });

  it('no match creates exactly one admin_alerts row, even on retry', async () => {
    await sql`delete from helpers where id in (${H1}, ${H2})`;
    expect((await handleNotifyHelpers(req({ blipId: BLIP }), deps())).status).toBe(200);
    expect((await handleNotifyHelpers(req({ blipId: BLIP }), deps())).status).toBe(200);
    expect((await alerts()).map((r) => r.kind)).toEqual(['no_helper_in_range']);
    expect(calls).toHaveLength(0);
  });

  const reached = async () => (await sql`select helpers_reached from blips where id = ${BLIP}`)[0].helpers_reached;

  it('records helpers_reached true when at least one push is sent', async () => {
    await addTokens([H1, 'ExpoPushToken[a1]']);
    await handleNotifyHelpers(req({ blipId: BLIP }), deps());
    expect(await reached()).toBe(true);
  });

  it('matched helpers without any push token raise one no_helper_reached alert (idempotent)', async () => {
    const res = await handleNotifyHelpers(req({ blipId: BLIP }), deps());
    expect(await res.json()).toEqual({ matched: 2, sent: 0, failed: 0 });
    await handleNotifyHelpers(req({ blipId: BLIP }), deps());
    expect((await alerts()).map((r) => r.kind)).toEqual(['no_helper_reached']);
    expect(await reached()).toBe(false);
  });

  it('all pushes failing raises a no_helper_reached alert', async () => {
    await addTokens([H1, 'ExpoPushToken[a1]'], [H2, 'ExpoPushToken[b1]']);
    failTokens.add('ExpoPushToken[a1]');
    notRegistered.add('ExpoPushToken[b1]');
    const res = await handleNotifyHelpers(req({ blipId: BLIP }), deps());
    expect(await res.json()).toEqual({ matched: 2, sent: 0, failed: 2 });
    expect((await alerts()).map((r) => r.kind)).toEqual(['no_helper_reached']);
    expect(await reached()).toBe(false);
  });

  it('no match also records helpers_reached false', async () => {
    await sql`delete from helpers where id in (${H1}, ${H2})`;
    await handleNotifyHelpers(req({ blipId: BLIP }), deps());
    expect(await reached()).toBe(false);
  });

  it('push failure for one token does not stop others', async () => {
    await addTokens([H1, 'ExpoPushToken[a1]'], [H1, 'ExpoPushToken[a2]'], [H2, 'ExpoPushToken[b1]']);
    failTokens.add('ExpoPushToken[a1]');
    const res = await handleNotifyHelpers(req({ blipId: BLIP }), deps());
    expect(res.status).toBe(200);
    expect(calls.flat()).toHaveLength(3);
    expect(await sql`select 1 from push_tokens`).toHaveLength(3);
  });

  it('a failing batch does not stop later batches', async () => {
    for (let i = 0; i < 150; i++) await addTokens([H1, `ExpoPushToken[t${i}]`]);
    throwOnCall = 1;
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await handleNotifyHelpers(req({ blipId: BLIP }), deps());
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(2);
    quiet.mockRestore();
  });

  it('deletes tokens Expo reports as DeviceNotRegistered', async () => {
    await addTokens([H1, 'ExpoPushToken[a1]'], [H2, 'ExpoPushToken[b1]']);
    notRegistered.add('ExpoPushToken[a1]');
    await handleNotifyHelpers(req({ blipId: BLIP }), deps());
    const left = await sql`select token from push_tokens`;
    expect(left.map((r) => r.token)).toEqual(['ExpoPushToken[b1]']);
  });

  it('rejects callers without the service role key', async () => {
    for (const auth of [null, 'Bearer nope', `Bearer ${SERVICE_KEY}x`, SERVICE_KEY]) {
      const res = await handleNotifyHelpers(req({ blipId: BLIP }, auth), deps());
      expect([401, 403]).toContain(res.status);
    }
    expect(calls).toHaveLength(0);
    expect(await alerts()).toHaveLength(0);
  });

  it('validates the body and rejects unknown blips', async () => {
    expect((await handleNotifyHelpers(req('not json'), deps())).status).toBe(400);
    expect((await handleNotifyHelpers(req({ blipId: 'nope' }), deps())).status).toBe(400);
    expect((await handleNotifyHelpers(req({ blipId: 'cccccccc-0000-0000-0000-0000000000ff' }), deps())).status).toBe(404);
  });
});

describe('notify-helpers copy', () => {
  it('prefixes URGENT and names the landmark, without phone or name', async () => {
    await sql`update blips set urgent = true, landmark = 'blue gate', contact_phone = '+919999999999',
      reporter_name = 'Asha' where id = ${BLIP}`;
    await addTokens([H1, 'ExpoPushToken[a1]']);
    await handleNotifyHelpers(req({ blipId: BLIP }), deps());
    const m = calls.flat()[0];
    expect(m.title).toMatch(/^URGENT/);
    expect(m.body).toContain('blue gate');
    const all = JSON.stringify(calls);
    expect(all).not.toContain('+919999999999');
    expect(all).not.toContain('Asha');
  });

  it('keeps the plain copy for a non-urgent blip without landmark', async () => {
    await addTokens([H1, 'ExpoPushToken[a1]']);
    await handleNotifyHelpers(req({ blipId: BLIP }), deps());
    const m = calls.flat()[0];
    expect(m.title).toBe('Animal needs help nearby');
    expect(m.body).toBe('dog (injured) reported near you');
  });
});
