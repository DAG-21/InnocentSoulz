import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { handleCreateBlip, MAX_PHOTO_BYTES, RATE_LIMIT_MAX, type Deps } from './handler.ts';

const sql = postgres('postgresql://postgres:postgres@127.0.0.1:55322/postgres', { onnotice: () => {} });

// Minimal JPEG carrying an EXIF APP1 segment with GPS tags, plus an APP0 JFIF.
function jpegWithExif(): Uint8Array {
  const exif = new TextEncoder().encode('Exif\u0000\u0000MM\u0000*GPSLatitudeGPSLongitude');
  const app1Len = exif.length + 2;
  const parts = [
    [0xff, 0xd8],
    [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 1, 1, 0, 0, 1, 0, 1, 0, 0],
    [0xff, 0xe1, app1Len >> 8, app1Len & 0xff, ...exif],
    [0xff, 0xda, 0x00, 0x04, 0x00, 0x00, 1, 2, 3, 4, 5],
    [0xff, 0xd9],
  ];
  return new Uint8Array(parts.flat());
}
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
function png(): Uint8Array {
  return new Uint8Array([...PNG_SIG, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
}
const contains = (bytes: Uint8Array, text: string) =>
  new TextDecoder('latin1').decode(bytes).includes(text);

let uploads: Map<string, { bytes: Uint8Array; contentType: string }>;
let notified: string[];
let turnstileOk: boolean;
let nowMs: number;

function deps(): Deps {
  return {
    sql,
    verifyTurnstile: async () => turnstileOk,
    uploadPhoto: async (path, bytes, contentType) => void uploads.set(path, { bytes, contentType }),
    notify: (blipId) => void notified.push(blipId),
    now: () => new Date(nowMs),
    ipSalt: 'test-salt',
  };
}

let seq = 0;
function key(): string {
  seq += 1;
  return `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`;
}

interface Opts {
  lat?: number;
  lng?: number;
  animalType?: string;
  idempotencyKey?: string;
  files?: Record<string, Uint8Array>;
  ip?: string;
  payload?: unknown;
}
function req(o: Opts = {}): Request {
  const files = o.files ?? { animal1: jpegWithExif() };
  const payload = o.payload ?? {
    lat: o.lat ?? 12.97,
    lng: o.lng ?? 77.59,
    animalType: o.animalType ?? 'dog',
    need: 'injured',
    description: 'hurt leg',
    contactPhone: '+911234567890',
    photoPaths: Object.keys(files),
    idempotencyKey: o.idempotencyKey ?? key(),
    turnstileToken: 'tok',
  };
  const form = new FormData();
  form.set('payload', typeof payload === 'string' ? payload : JSON.stringify(payload));
  for (const [name, bytes] of Object.entries(files)) {
    form.set(name, new Blob([bytes as BlobPart], { type: 'image/jpeg' }), name);
  }
  return new Request('http://localhost/create-blip', {
    method: 'POST',
    body: form,
    headers: { 'x-forwarded-for': o.ip ?? '1.2.3.4' },
  });
}
const json = async (r: Response) => (await r.json()) as Record<string, unknown>;

beforeEach(async () => {
  await sql`truncate blips, rate_limits cascade`;
  uploads = new Map();
  notified = [];
  turnstileOk = true;
  nowMs = Date.parse('2026-11-28T10:30:00Z');
});
afterAll(async () => {
  await sql`truncate blips, rate_limits cascade`;
  await sql.end();
});

describe('create-blip', () => {
  it('creates a blip and returns a tracking token', async () => {
    const res = await handleCreateBlip(req(), deps());
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.merged).toBe(false);
    expect(typeof body.trackingToken).toBe('string');
    const [row] = await sql`select tracking_token_hashes, report_count, status from blips where id = ${body.blipId as string}`;
    expect(row.report_count).toBe(1);
    expect(row.tracking_token_hashes).toHaveLength(1);
    expect(row.tracking_token_hashes).not.toContain(body.trackingToken);
    const photos = await sql`select path, kind from blip_photos where blip_id = ${body.blipId as string}`;
    expect(photos.map((p) => ({ ...p }))).toEqual([{ path: `${body.blipId}/animal1`, kind: 'animal' }]);
    expect(notified).toEqual([body.blipId]);
  });

  it('same idempotencyKey twice returns the same blipId and creates one row', async () => {
    const k = key();
    const a = await json(await handleCreateBlip(req({ idempotencyKey: k }), deps()));
    const b = await json(await handleCreateBlip(req({ idempotencyKey: k }), deps()));
    expect(b.blipId).toBe(a.blipId);
    const [{ n }] = await sql`select count(*)::int as n from blips`;
    expect(n).toBe(1);
    const [{ p }] = await sql`select count(*)::int as p from blip_photos`;
    expect(p).toBe(1);
    expect(notified).toHaveLength(1);
  });

  it('invalid turnstile token returns 403', async () => {
    turnstileOk = false;
    const res = await handleCreateBlip(req(), deps());
    expect(res.status).toBe(403);
    const [{ n }] = await sql`select count(*)::int as n from blips`;
    expect(n).toBe(0);
  });

  it('11th request from one IP within an hour returns 429', async () => {
    expect(RATE_LIMIT_MAX).toBe(10);
    for (let i = 0; i < RATE_LIMIT_MAX; i++) {
      const res = await handleCreateBlip(req({ lat: 10 + i }), deps());
      expect(res.status).toBe(200);
    }
    const res = await handleCreateBlip(req({ lat: 30 }), deps());
    expect(res.status).toBe(429);
    const other = await handleCreateBlip(req({ lat: 31, ip: '9.9.9.9' }), deps());
    expect(other.status).toBe(200);
    const rows = await sql`select ip_hash from rate_limits`;
    expect(rows.every((r) => !String(r.ip_hash).includes('1.2.3.4'))).toBe(true);
    nowMs += 3600_000;
    expect((await handleCreateBlip(req({ lat: 32 }), deps())).status).toBe(200);
  });

  it('invalid body returns 400', async () => {
    expect((await handleCreateBlip(req({ payload: '{not json' }), deps())).status).toBe(400);
    expect((await handleCreateBlip(req({ payload: { lat: 999 } }), deps())).status).toBe(400);
    const bad = {
      lat: 1, lng: 1, animalType: 'dog', need: 'injured', description: '',
      photoPaths: ['selfie1'], idempotencyKey: key(), turnstileToken: 't',
    };
    expect((await handleCreateBlip(req({ payload: bad, files: { selfie1: jpegWithExif() } }), deps())).status).toBe(400);
    const missing = { ...bad, photoPaths: ['animal1'] };
    expect((await handleCreateBlip(req({ payload: missing, files: {} }), deps())).status).toBe(400);
  });

  it('a report within duplicate_radius_m of an open blip with the same animalType merges', async () => {
    const first = await json(await handleCreateBlip(req({ lat: 12.97, lng: 77.59 }), deps()));
    expect(notified).toHaveLength(1);
    // about 11 m north
    const second = await json(
      await handleCreateBlip(req({ lat: 12.9701, lng: 77.59, files: { animal1: png(), surroundings1: png() } }), deps()),
    );
    expect(second.merged).toBe(true);
    expect(second.blipId).toBe(first.blipId);
    expect(second.trackingToken).not.toBe(first.trackingToken);
    const [{ n }] = await sql`select count(*)::int as n from blips`;
    expect(n).toBe(1);
    const [row] = await sql`select report_count, tracking_token_hashes from blips`;
    expect(row.report_count).toBe(2);
    expect(row.tracking_token_hashes).toHaveLength(2);
    const [{ p }] = await sql`select count(*)::int as p from blip_photos where blip_id = ${first.blipId as string}`;
    expect(p).toBe(3);
    expect(notified).toHaveLength(1);
    const [{ a }] = await sql`select count(*)::int as a from admin_alerts`;
    expect(a).toBe(0);
  });

  it('merged report with a repeated idempotencyKey does not merge twice', async () => {
    await handleCreateBlip(req(), deps());
    const k = key();
    const a = await json(await handleCreateBlip(req({ idempotencyKey: k }), deps()));
    const b = await json(await handleCreateBlip(req({ idempotencyKey: k }), deps()));
    expect(a.merged).toBe(true);
    expect(b.blipId).toBe(a.blipId);
    const [row] = await sql`select report_count from blips`;
    expect(row.report_count).toBe(2);
  });

  it('same spot but different animalType creates a new blip', async () => {
    await handleCreateBlip(req({ animalType: 'dog' }), deps());
    const res = await json(await handleCreateBlip(req({ animalType: 'cat' }), deps()));
    expect(res.merged).toBe(false);
    const [{ n }] = await sql`select count(*)::int as n from blips`;
    expect(n).toBe(2);
  });

  it('same animalType beyond duplicate_radius_m creates a new blip', async () => {
    await handleCreateBlip(req({ lat: 12.97 }), deps());
    // about 111 m north
    const res = await json(await handleCreateBlip(req({ lat: 12.971 }), deps()));
    expect(res.merged).toBe(false);
    const [{ n }] = await sql`select count(*)::int as n from blips`;
    expect(n).toBe(2);
  });

  it('does not merge into an attended blip', async () => {
    const first = await json(await handleCreateBlip(req(), deps()));
    await sql`update blips set status = 'attended' where id = ${first.blipId as string}`;
    const res = await json(await handleCreateBlip(req(), deps()));
    expect(res.merged).toBe(false);
  });

  it('stored photo has no EXIF GPS tags', async () => {
    const original = jpegWithExif();
    expect(contains(original, 'GPSLatitude')).toBe(true);
    const body = await json(await handleCreateBlip(req({ files: { animal1: original } }), deps()));
    const stored = uploads.get(`${body.blipId}/animal1`)!;
    expect(stored.contentType).toBe('image/jpeg');
    expect(contains(stored.bytes, 'Exif')).toBe(false);
    expect(contains(stored.bytes, 'GPS')).toBe(false);
    expect(contains(stored.bytes, 'JFIF')).toBe(true);
    expect(Array.from(stored.bytes.slice(0, 2))).toEqual([0xff, 0xd8]);
  });

  it('photo over 8 MB is rejected', async () => {
    const big = new Uint8Array(MAX_PHOTO_BYTES + 1);
    big.set([0xff, 0xd8, 0xff, 0xe0]);
    const res = await handleCreateBlip(req({ files: { animal1: big } }), deps());
    expect(res.status).toBe(413);
    const [{ n }] = await sql`select count(*)::int as n from blips`;
    expect(n).toBe(0);
  });

  it('rejects files that are not JPEG or PNG', async () => {
    const gif = new TextEncoder().encode('GIF89a....');
    const res = await handleCreateBlip(req({ files: { animal1: gif } }), deps());
    expect(res.status).toBe(415);
  });

  it('a failing notifier never fails the request', async () => {
    const d = deps();
    d.notify = () => {
      throw new Error('boom');
    };
    expect((await handleCreateBlip(req(), d)).status).toBe(200);
    d.notify = () => Promise.reject(new Error('boom'));
    expect((await handleCreateBlip(req({ lat: 40 }), d)).status).toBe(200);
  });
});
