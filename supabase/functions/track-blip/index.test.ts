import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { sha256 } from '../_shared/http.ts';
import { handleTrackBlip, TRACK_RATE_LIMIT_MAX, type Deps } from './handler.ts';

const sql = postgres('postgresql://postgres:postgres@127.0.0.1:55322/postgres', { onnotice: () => {} });
const BLIP = 'ffffffff-0000-0000-0000-000000000001';
const HELPER = 'ffffffff-0000-0000-0000-0000000000a1';
const TOKEN = 'valid-token-for-tests';
const PHONE = '+919999000111';
const HELPER_PHONE = '+918888000222';
let nowMs: number;

let proxySecret: string | undefined;
const deps = (): Deps => ({ sql, ipSalt: 'test-salt', now: () => new Date(nowMs), proxySecret });
const get = (token?: string, headers: Record<string, string> = {}) =>
  handleTrackBlip(
    new Request(`http://localhost/track-blip${token === undefined ? '' : `?token=${token}`}`, { headers }),
    deps(),
  );

beforeEach(async () => {
  nowMs = Date.now();
  proxySecret = undefined;
  await sql`delete from rate_limits`;
  await sql`delete from blips where id = ${BLIP}`;
  await sql`delete from auth.users where id = ${HELPER}`;
  await sql`insert into auth.users (id, instance_id, aud, role, email)
            values (${HELPER}, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'track-h@example.com')`;
  await sql`insert into helpers (id, type, name, phone, base_location)
            values (${HELPER}, 'clinic', 'Paws Clinic', ${HELPER_PHONE}, 'SRID=4326;POINT(77.59 12.97)'::extensions.geography)`;
  await sql`insert into blips (id, location, animal_type, need, contact_phone, tracking_token_hashes, idempotency_key)
            values (${BLIP}, 'SRID=4326;POINT(77.59 12.97)'::extensions.geography, 'dog', 'injured', ${PHONE},
                    ${[await sha256(TOKEN), await sha256('other-reporter')]}::text[], 'track-test')`;
});
afterAll(async () => {
  await sql`delete from blips where id = ${BLIP}`;
  await sql`delete from auth.users where id = ${HELPER}`;
  await sql.end();
});

describe('track-blip', () => {
  it('returns status for a valid token', async () => {
    await sql`insert into blip_responses (blip_id, helper_id) values (${BLIP}, ${HELPER})`;
    await sql`update blips set status = 'attended', attended_at = now(), attended_by = ${HELPER} where id = ${BLIP}`;
    const res = await get(TOKEN);
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    const body = await res.json();
    expect(body).toMatchObject({
      id: BLIP,
      status: 'attended',
      animalType: 'dog',
      need: 'injured',
      responders: [{ name: 'Paws Clinic', type: 'clinic' }],
    });
    expect(typeof body.createdAt).toBe('string');
    expect(typeof body.attendedAt).toBe('string');
    expect(body.lat).toBeCloseTo(12.97);
    expect(body.lng).toBeCloseTo(77.59);
  });

  it('never exposes the reporter phone or name', async () => {
    await sql`update blips set reporter_name = 'Asha Reporter', urgent = true, landmark = 'blue gate' where id = ${BLIP}`;
    const text = await (await get(TOKEN)).text();
    expect(text).not.toContain(PHONE);
    expect(text).not.toContain('Asha Reporter');
  });

  it('omits attendedAt and lists no responders for a fresh blip', async () => {
    const body = await (await get(TOKEN)).json();
    expect(body.status).toBe('open');
    expect(body.responders).toEqual([]);
    expect('attendedAt' in body).toBe(false);
  });

  it('returns 404 for a wrong token', async () => {
    const res = await get('nope');
    expect(res.status).toBe(404);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('returns 404 when the token is missing, and never matches the raw hash', async () => {
    expect((await get()).status).toBe(404);
    expect((await get(await sha256(TOKEN))).status).toBe(404);
  });

  it('never returns contact_phone, helper phone, hashes or the idempotency key', async () => {
    await sql`insert into blip_responses (blip_id, helper_id) values (${BLIP}, ${HELPER})`;
    const text = await (await get(TOKEN)).text();
    for (const secret of [PHONE, HELPER_PHONE, await sha256(TOKEN), 'track-test', 'contact', 'phone', 'hash']) {
      expect(text).not.toContain(secret);
    }
  });

  it('answers OPTIONS and rejects other methods, both with CORS headers', async () => {
    const opt = await handleTrackBlip(new Request('http://localhost/track-blip', { method: 'OPTIONS' }), deps());
    expect(opt.status).toBe(204);
    expect(opt.headers.get('access-control-allow-origin')).toBe('*');
    const post = await handleTrackBlip(new Request('http://localhost/track-blip?token=x', { method: 'POST' }), deps());
    expect(post.status).toBe(405);
    expect(post.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('reports helpersReached as null until notification finishes, then true or false', async () => {
    expect((await (await get(TOKEN)).json()).helpersReached).toBeNull();
    await sql`update blips set helpers_reached = false where id = ${BLIP}`;
    expect((await (await get(TOKEN)).json()).helpersReached).toBe(false);
    await sql`update blips set helpers_reached = true where id = ${BLIP}`;
    expect((await (await get(TOKEN)).json()).helpersReached).toBe(true);
  });

  describe('forwarded reporter ip from the web server', () => {
    const via = (ip: string, secret = 'shared-secret') => ({
      'cf-connecting-ip': '198.51.100.1', // the web host's egress IP, same for every reporter
      'x-reporter-ip': ip,
      'x-track-secret': secret,
    });
    it('buckets by the forwarded ip when the secret matches', async () => {
      proxySecret = 'shared-secret';
      for (let i = 0; i < TRACK_RATE_LIMIT_MAX; i++) expect((await get(TOKEN, via('203.0.113.50'))).status).toBe(200);
      expect((await get(TOKEN, via('203.0.113.50'))).status).toBe(429);
      expect((await get(TOKEN, via('203.0.113.51'))).status).toBe(200);
    });
    it('ignores the forwarded ip on a wrong secret or when no secret is configured', async () => {
      for (const [configured, sent] of [['shared-secret', 'wrong'], [undefined, 'shared-secret'], ['', '']] as const) {
        proxySecret = configured;
        await sql`delete from rate_limits`;
        for (let i = 0; i < TRACK_RATE_LIMIT_MAX; i++) expect((await get(TOKEN, via(`203.0.113.${60 + i}`, sent))).status).toBe(200);
        expect((await get(TOKEN, via('203.0.113.200', sent))).status).toBe(429);
      }
    });
  });

  it('rate-limits per IP with CORS on the 429', async () => {
    const h = { 'cf-connecting-ip': '203.0.113.9' };
    for (let i = 0; i < TRACK_RATE_LIMIT_MAX; i++) expect((await get(TOKEN, h)).status).toBe(200);
    const res = await get(TOKEN, h);
    expect(res.status).toBe(429);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect((await get(TOKEN, { 'cf-connecting-ip': '203.0.113.10' })).status).toBe(200);
  });
});
