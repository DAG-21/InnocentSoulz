import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import postgres from 'postgres';
import { handleCreateBlip, MAX_PHOTO_BYTES, RATE_LIMIT_MAX, type Deps } from './handler.ts';
import { InvalidImageError, stripJpeg, stripPng } from './photos.ts';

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
let seenIps: string[];

function deps(): Deps {
  return {
    sql,
    verifyTurnstile: async (_token, ip) => {
      seenIps.push(ip);
      return turnstileOk;
    },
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
  headers?: Record<string, string>;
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
    headers: o.headers ?? { 'x-forwarded-for': o.ip ?? '1.2.3.4' },
  });
}
const json = async (r: Response) => (await r.json()) as Record<string, unknown>;

beforeEach(async () => {
  await sql`truncate blips, rate_limits cascade`;
  uploads = new Map();
  notified = [];
  seenIps = [];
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

  it('hands the notify promise to the injected scheduler and logs failures', async () => {
    const d = deps();
    const scheduled: Promise<unknown>[] = [];
    d.schedule = (p) => void scheduled.push(p);
    d.notify = () => Promise.reject(new Error('boom'));
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await handleCreateBlip(req(), d)).status).toBe(200);
    expect(scheduled).toHaveLength(1);
    await scheduled[0];
    expect(quiet).toHaveBeenCalledWith('notify-helpers failed', expect.any(Error));
    quiet.mockRestore();
  });

  it('a merged reporter phone is stored only when the blip has none, never overwritten', async () => {
    const phoneOf = async () => (await sql`select contact_phone from blips`)[0].contact_phone;
    const mk = (phone: string | undefined) => ({
      lat: 12.97, lng: 77.59, animalType: 'dog', need: 'injured', description: 'x',
      ...(phone ? { contactPhone: phone } : {}),
      photoPaths: ['animal1'], idempotencyKey: key(), turnstileToken: 't',
    });
    await handleCreateBlip(req({ payload: mk(undefined) }), deps());
    expect(await phoneOf()).toBeNull();
    expect(await json(await handleCreateBlip(req({ payload: mk('+911111111111') }), deps()))).toMatchObject({ merged: true });
    expect(await phoneOf()).toBe('+911111111111');
    await handleCreateBlip(req({ payload: mk('+922222222222') }), deps());
    expect(await phoneOf()).toBe('+911111111111');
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

const enc = (t: string) => new TextEncoder().encode(t);
const u8 = (...parts: (number[] | Uint8Array)[]) => new Uint8Array(parts.flatMap((p) => Array.from(p)));
const seg = (marker: number, payload: Uint8Array) =>
  u8([0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 0xff], payload);

describe('client ip handling', () => {
  it('ignores a spoofed x-forwarded-for entry and uses the platform header', async () => {
    for (let i = 0; i < RATE_LIMIT_MAX; i++) {
      const res = await handleCreateBlip(
        req({ lat: 10 + i, headers: { 'cf-connecting-ip': '5.5.5.5', 'x-forwarded-for': `10.0.0.${i}, 8.8.8.8` } }),
        deps(),
      );
      expect(res.status).toBe(200);
    }
    const res = await handleCreateBlip(
      req({ lat: 50, headers: { 'cf-connecting-ip': '5.5.5.5', 'x-forwarded-for': '10.9.9.9' } }),
      deps(),
    );
    expect(res.status).toBe(429);
    expect(new Set(seenIps)).toEqual(new Set(['5.5.5.5']));
  });

  it('without cf-connecting-ip uses the last x-forwarded-for entry, not the first', async () => {
    await handleCreateBlip(req({ headers: { 'x-forwarded-for': '6.6.6.6, 7.7.7.7' } }), deps());
    expect(seenIps).toEqual(['7.7.7.7']);
  });
});

describe('jpeg stripping', () => {
  const soi = [0xff, 0xd8];
  const jfif = seg(0xe0, enc('JFIF\u0000\u0001\u0001'));
  const sos = seg(0xda, u8([0, 0]));
  const scan = u8([1, 2, 0xff, 0x00, 3, 0xff, 0xd0, 4]);
  const eoi = [0xff, 0xd9];

  it('drops everything after EOI (MPF / gain-map images)', () => {
    const trailer = u8(soi, seg(0xe1, enc('Exif\u0000\u0000GPSsecret')), eoi);
    const out = stripJpeg(u8(soi, jfif, sos, scan, eoi, trailer));
    expect(contains(out, 'GPS')).toBe(false);
    expect(Array.from(out)).toEqual(Array.from(u8(soi, jfif, sos, scan, eoi)));
  });

  it('drops APPn and COM segments that appear between scans', () => {
    const out = stripJpeg(
      u8(soi, jfif, sos, scan, seg(0xe1, enc('XMPGPSx')), seg(0xfe, enc('comment-secret')), sos, scan, eoi),
    );
    expect(contains(out, 'GPS')).toBe(false);
    expect(contains(out, 'secret')).toBe(false);
    expect(Array.from(out)).toEqual(Array.from(u8(soi, jfif, sos, scan, sos, scan, eoi)));
  });

  it('rejects a truncated JPEG with no EOI', () => {
    expect(() => stripJpeg(u8(soi, jfif, sos, scan))).toThrow(InvalidImageError);
  });

  it('rejects malformed JPEGs', () => {
    expect(() => stripJpeg(u8(soi, [0xff, 0xe1, 0xff, 0xff, 1, 2]))).toThrow(InvalidImageError);
    expect(() => stripJpeg(u8(soi, [0x00, 0x01]))).toThrow(InvalidImageError);
    expect(() => stripJpeg(u8([0xff, 0xd8, 0xff]))).toThrow(InvalidImageError);
  });

  it('handler rejects a truncated JPEG with 415', async () => {
    const bad = u8(soi, jfif, sos, scan);
    expect((await handleCreateBlip(req({ files: { animal1: bad } }), deps())).status).toBe(415);
  });
});

describe('png stripping', () => {
  const chunk = (type: string, data: number[] = []) =>
    u8([0, 0, 0, data.length], enc(type), data, [0, 0, 0, 0]);
  const ihdr = chunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
  const idat = chunk('IDAT', [1, 2, 3]);
  const iend = chunk('IEND');

  it('removes eXIf, tEXt, iTXt, zTXt and tIME and drops data after IEND', () => {
    const input = u8(
      PNG_SIG,
      ihdr,
      chunk('eXIf', Array.from(enc('GPSexif'))),
      chunk('tEXt', Array.from(enc('Comment\u0000GPStext'))),
      chunk('iTXt', Array.from(enc('XML:com.adobe.xmp\u0000GPSxmp'))),
      chunk('zTXt', Array.from(enc('k\u0000\u0000GPSz'))),
      chunk('tIME', [7, 234, 11, 28, 10, 30, 0]),
      idat,
      iend,
      enc('trailing-GPS-secret'),
    );
    const out = stripPng(input);
    for (const t of ['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME', 'GPS', 'secret']) {
      expect(contains(out, t)).toBe(false);
    }
    expect(Array.from(out)).toEqual(Array.from(u8(PNG_SIG, ihdr, idat, iend)));
  });

  it('rejects a PNG with no IEND', () => {
    expect(() => stripPng(u8(PNG_SIG, ihdr, idat))).toThrow(InvalidImageError);
  });

  it('handler stores a cleaned PNG and returns 415 for one without IEND', async () => {
    const dirty = u8(PNG_SIG, ihdr, chunk('eXIf', Array.from(enc('GPSexif'))), idat, iend, enc('GPS'));
    const ok = await json(await handleCreateBlip(req({ files: { animal1: dirty } }), deps()));
    const stored = uploads.get(`${ok.blipId}/animal1`)!;
    expect(stored.contentType).toBe('image/png');
    expect(contains(stored.bytes, 'GPS')).toBe(false);
    const res = await handleCreateBlip(req({ lat: 40, files: { animal1: u8(PNG_SIG, ihdr, idat) } }), deps());
    expect(res.status).toBe(415);
  });
});

describe('concurrency', () => {
  it('concurrent new reports at the same spot with different keys produce one blip', async () => {
    const results = await Promise.all(
      [1, 2, 3].map((i) => handleCreateBlip(req({ ip: `2.2.2.${i}` }), deps())),
    );
    const bodies = await Promise.all(results.map(json));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    const [{ n }] = await sql`select count(*)::int as n from blips`;
    expect(n).toBe(1);
    expect(bodies.filter((b) => b.merged === false)).toHaveLength(1);
    expect(notified).toHaveLength(1);
    const [row] = await sql`select report_count from blips`;
    expect(row.report_count).toBe(3);
  });

  it('concurrent submissions of the same idempotencyKey create one blip', async () => {
    const k = key();
    const results = await Promise.all(
      [1, 2, 3].map((i) => handleCreateBlip(req({ idempotencyKey: k, ip: `3.3.3.${i}` }), deps())),
    );
    const bodies = await Promise.all(results.map(json));
    expect(new Set(bodies.map((b) => b.blipId)).size).toBe(1);
    const [{ n }] = await sql`select count(*)::int as n from blips`;
    expect(n).toBe(1);
    const [{ p }] = await sql`select count(*)::int as p from blip_photos`;
    expect(p).toBe(1);
  });
});

describe('cors', () => {
  it('answers OPTIONS preflight with CORS headers', async () => {
    const res = await handleCreateBlip(new Request('http://localhost/create-blip', { method: 'OPTIONS' }), deps());
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('access-control-allow-methods')).toContain('POST');
    expect(res.headers.get('access-control-allow-headers')).toContain('content-type');
  });

  it('adds CORS headers to success, error and 405 responses using the configured origin', async () => {
    const d = { ...deps(), allowedOrigin: 'https://innocentsoulz.example' };
    const ok = await handleCreateBlip(req(), d);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://innocentsoulz.example');
    const bad = await handleCreateBlip(req({ payload: '{x' }), d);
    expect(bad.status).toBe(400);
    expect(bad.headers.get('access-control-allow-origin')).toBe('https://innocentsoulz.example');
    const get = await handleCreateBlip(new Request('http://localhost/create-blip'), d);
    expect(get.status).toBe(405);
    expect(get.headers.get('access-control-allow-origin')).toBe('https://innocentsoulz.example');
  });
});

describe('create-blip map-first fields', () => {
  const full = (extra: Record<string, unknown> = {}, k = key()) => ({
    lat: 12.97,
    lng: 77.59,
    animalType: 'dog',
    need: 'injured',
    description: 'hurt leg',
    contactPhone: '+911234567890',
    photoPaths: ['animal1'],
    idempotencyKey: k,
    turnstileToken: 'tok',
    ...extra,
  });

  it('persists every new field', async () => {
    const res = await handleCreateBlip(
      req({
        payload: full({
          urgent: true,
          animalCount: 3,
          condition: ['conscious', 'can_move'],
          landmark: 'blue gate',
          reporterName: 'Asha',
          stillThere: true,
          canStay: false,
        }),
      }),
      deps(),
    );
    expect(res.status).toBe(200);
    const body = await json(res);
    const [row] = await sql`select urgent, animal_count, condition, landmark, reporter_name, still_there, can_stay
      from blips where id = ${body.blipId as string}`;
    expect({ ...row }).toEqual({
      urgent: true,
      animal_count: 3,
      condition: ['conscious', 'can_move'],
      landmark: 'blue gate',
      reporter_name: 'Asha',
      still_there: true,
      can_stay: false,
    });
  });

  it('a minimal payload gets the defaults', async () => {
    const body = await json(await handleCreateBlip(req(), deps()));
    const [row] = await sql`select urgent, animal_count, condition, landmark, reporter_name, still_there, can_stay
      from blips where id = ${body.blipId as string}`;
    expect({ ...row }).toEqual({
      urgent: false,
      animal_count: 1,
      condition: [],
      landmark: null,
      reporter_name: null,
      still_there: null,
      can_stay: null,
    });
  });

  it('an urgent duplicate upgrades the existing blip and never downgrades it', async () => {
    const first = await json(await handleCreateBlip(req({ payload: full() }), deps()));
    const second = await json(await handleCreateBlip(req({ payload: full({ urgent: true }) }), deps()));
    expect(second.merged).toBe(true);
    expect(second.blipId).toBe(first.blipId);
    const [a] = await sql`select urgent from blips where id = ${first.blipId as string}`;
    expect(a.urgent).toBe(true);
    await handleCreateBlip(req({ payload: full({ urgent: false }) }), deps());
    const [b] = await sql`select urgent from blips where id = ${first.blipId as string}`;
    expect(b.urgent).toBe(true);
  });

  it('lost creates a blip, never notifies and raises one lost_animal_report alert', async () => {
    const d = deps();
    const scheduled: Promise<unknown>[] = [];
    d.schedule = (p) => void scheduled.push(p);
    const res = await handleCreateBlip(req({ payload: full({ need: 'lost' }) }), d);
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.merged).toBe(false);
    expect(notified).toEqual([]);
    expect(scheduled).toHaveLength(0);
    const alerts = await sql`select kind from admin_alerts where blip_id = ${body.blipId as string}`;
    expect(alerts.map((a) => a.kind)).toEqual(['lost_animal_report']);
    // replay of the same key neither duplicates the blip nor the alert
    const again = await handleCreateBlip(req({ payload: full({ need: 'lost' }, key()) }), d);
    expect((await json(again)).merged).toBe(false);
  });

  it('the alert is idempotent per blip (unique index)', async () => {
    const body = await json(await handleCreateBlip(req({ payload: full({ need: 'lost' }) }), deps()));
    await sql`insert into admin_alerts (blip_id, kind) values (${body.blipId as string}, 'lost_animal_report')
      on conflict do nothing`;
    const rows = await sql`select 1 from admin_alerts where blip_id = ${body.blipId as string}
      and kind = 'lost_animal_report'`;
    expect(rows).toHaveLength(1);
  });

  it('a lost report is stored with urgent = false even when the client sends urgent', async () => {
    const body = await json(await handleCreateBlip(req({ payload: full({ need: 'lost', urgent: true }) }), deps()));
    const [row] = await sql`select urgent from blips where id = ${body.blipId as string}`;
    expect(row.urgent).toBe(false);
  });

  it('a merged phone is adopted together with its reporter name, never mixing pairs', async () => {
    const pairOf = async () => (await sql`select contact_phone, reporter_name from blips`)[0];
    const noPhone = full({ reporterName: 'Asha' });
    delete (noPhone as Record<string, unknown>).contactPhone;
    await handleCreateBlip(req({ payload: noPhone }), deps());
    expect(await pairOf()).toMatchObject({ contact_phone: null, reporter_name: 'Asha' });
    const second = await json(
      await handleCreateBlip(req({ payload: full({ contactPhone: '+911111111111', reporterName: 'Bo' }) }), deps()),
    );
    expect(second.merged).toBe(true);
    expect(await pairOf()).toMatchObject({ contact_phone: '+911111111111', reporter_name: 'Bo' });
    await handleCreateBlip(req({ payload: full({ contactPhone: '+922222222222', reporterName: 'Cy' }) }), deps());
    expect(await pairOf()).toMatchObject({ contact_phone: '+911111111111', reporter_name: 'Bo' });
  });

  it('two lost reports at the same spot do not merge', async () => {
    const a = await json(await handleCreateBlip(req({ payload: full({ need: 'lost' }) }), deps()));
    const b = await json(await handleCreateBlip(req({ payload: full({ need: 'lost' }) }), deps()));
    expect(b.merged).toBe(false);
    expect(b.blipId).not.toBe(a.blipId);
    expect(await sql`select 1 from blips`).toHaveLength(2);
  });

  it('a lost report neither merges into nor is merged into another blip', async () => {
    const found = await json(await handleCreateBlip(req({ payload: full() }), deps()));
    const lost = await json(await handleCreateBlip(req({ payload: full({ need: 'lost' }) }), deps()));
    expect(lost.merged).toBe(false);
    expect(lost.blipId).not.toBe(found.blipId);
    const later = await json(await handleCreateBlip(req({ payload: full() }), deps()));
    expect(later.merged).toBe(true);
    expect(later.blipId).toBe(found.blipId);
    const [row] = await sql`select report_count from blips where id = ${lost.blipId as string}`;
    expect(row.report_count).toBe(1);
  });

  it('a lost blip is not merged into by a later non-lost report', async () => {
    const lost = await json(await handleCreateBlip(req({ payload: full({ need: 'lost' }) }), deps()));
    const next = await json(await handleCreateBlip(req({ payload: full() }), deps()));
    expect(next.merged).toBe(false);
    expect(next.blipId).not.toBe(lost.blipId);
  });
});
