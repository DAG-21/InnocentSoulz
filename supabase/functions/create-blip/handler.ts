import type { Sql } from 'postgres';
import { z } from 'zod';
import { createBlipInputSchema, DEFAULT_DUPLICATE_RADIUS_M } from 'shared';
import { InvalidImageError, stripMetadata } from './photos.ts';

export const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
export const RATE_LIMIT_MAX = 10;
export const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;

export interface Deps {
  sql: Sql;
  verifyTurnstile(token: string, ip: string): Promise<boolean>;
  uploadPhoto(path: string, bytes: Uint8Array, contentType: string): Promise<void>;
  /** Fire-and-forget hook for `notify-helpers`; failures are swallowed. */
  notify(blipId: string): void | Promise<void>;
  now(): Date;
  ipSalt: string;
  /** Value for Access-Control-Allow-Origin. Defaults to '*' (local dev only). */
  allowedOrigin?: string;
}

const payloadSchema = createBlipInputSchema.extend({ turnstileToken: z.string().min(1) });
const PHOTO_NAME = /^(animal|surroundings)[A-Za-z0-9._-]*$/;

const corsHeaders = (origin: string) => ({
  'access-control-allow-origin': origin,
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'authorization, apikey, x-client-info, content-type',
  'access-control-max-age': '86400',
  vary: 'origin',
});

const hex = (buf: ArrayBuffer) =>
  Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (text: string) =>
  hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));

function newTrackingToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// The first x-forwarded-for entry is client-controlled, so it is never used.
// Prefer the platform header; otherwise take the entry appended by the nearest proxy.
function clientIp(request: Request): string {
  const platform = request.headers.get('cf-connecting-ip')?.trim();
  if (platform) return platform;
  const hops = request.headers.get('x-forwarded-for')?.split(',').map((h) => h.trim()).filter(Boolean);
  return hops?.[hops.length - 1] || 'unknown';
}

interface Photo {
  name: string;
  kind: 'animal' | 'surroundings';
  bytes: Uint8Array;
  contentType: string;
}
type Outcome = { blipId: string; merged: boolean; notify: boolean };

export async function handleCreateBlip(request: Request, deps: Deps): Promise<Response> {
  const cors = corsHeaders(deps.allowedOrigin ?? '*');
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } });
  if (request.method !== 'POST') return reply(405, { error: 'method not allowed' });
  try {
    const ip = clientIp(request);

    // Rate limit (fixed hourly window). Counted before any other work.
    const windowStart = new Date(
      Math.floor(deps.now().getTime() / RATE_LIMIT_WINDOW_MS) * RATE_LIMIT_WINDOW_MS,
    );
    const ipHash = await sha256(`${deps.ipSalt}:${ip}`);
    const [{ count }] = await deps.sql<{ count: number }[]>`
      insert into rate_limits (ip_hash, window_start, count)
      values (${ipHash}, ${windowStart.toISOString()}::timestamptz, 1)
      on conflict (ip_hash, window_start) do update set count = rate_limits.count + 1
      returning count`;
    if (count > RATE_LIMIT_MAX) return reply(429, { error: 'too many requests' });

    // Parse and validate the multipart body.
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return reply(400, { error: 'expected multipart/form-data' });
    }
    const rawPayload = form.get('payload');
    if (typeof rawPayload !== 'string') return reply(400, { error: 'missing payload' });
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawPayload);
    } catch {
      return reply(400, { error: 'payload is not valid JSON' });
    }
    const parsed = payloadSchema.safeParse(parsedJson);
    if (!parsed.success) return reply(400, { error: 'invalid payload', issues: parsed.error.issues });
    const { turnstileToken, ...input } = parsed.data;

    const files = new Map<string, File>();
    for (const [name, value] of form.entries()) {
      if (name !== 'payload' && typeof value !== 'string') files.set(name, value);
    }
    const names = input.photoPaths;
    if (
      new Set(names).size !== names.length ||
      !names.every((n) => PHOTO_NAME.test(n) && files.has(n)) ||
      files.size !== names.length
    ) {
      return reply(400, {
        error: 'photoPaths must match the attached files and start with animal or surroundings',
      });
    }

    if (!(await deps.verifyTurnstile(turnstileToken, ip))) {
      return reply(403, { error: 'turnstile verification failed' });
    }

    // Validate and strip every photo before touching the database.
    const photos: Photo[] = [];
    for (const name of names) {
      const file = files.get(name)!;
      if (file.size > MAX_PHOTO_BYTES) return reply(413, { error: `${name} exceeds 8 MB` });
      try {
        const stripped = stripMetadata(new Uint8Array(await file.arrayBuffer()));
        photos.push({ name, kind: name.startsWith('animal') ? 'animal' : 'surroundings', ...stripped });
      } catch (e) {
        if (e instanceof InvalidImageError) return reply(415, { error: `${name}: ${e.message}` });
        throw e;
      }
    }

    // Only the hash is stored; the raw token goes back to this reporter once.
    const trackingToken = newTrackingToken();
    const outcome = await store(deps, input, photos, await sha256(trackingToken));

    if (outcome.notify) {
      try {
        Promise.resolve(deps.notify(outcome.blipId)).catch(() => {});
      } catch {
        // notification must never fail the request
      }
    }
    return reply(200, { blipId: outcome.blipId, trackingToken, merged: outcome.merged });
  } catch (e) {
    console.error('create-blip failed', e);
    return reply(500, { error: 'internal error' });
  }
}

async function store(
  deps: Deps,
  input: z.infer<typeof createBlipInputSchema>,
  photos: Photo[],
  tokenHash: string,
): Promise<Outcome> {
  return await deps.sql.begin(async (tx) => {
    // Serialise concurrent submissions of the same report.
    await tx`select pg_advisory_xact_lock(hashtext(${input.idempotencyKey}))`;

    // Replay: this key was already used, either for a new blip or for a merge.
    const replay = await tx<{ id: string; merged: boolean }[]>`
      select id, false as merged from blips where idempotency_key = ${input.idempotencyKey}
      union all
      select blip_id, true from blip_merged_reports where idempotency_key = ${input.idempotencyKey}
      limit 1`;
    if (replay.length > 0) {
      await tx`update blips set tracking_token_hashes = array_append(tracking_token_hashes, ${tokenHash})
               where id = ${replay[0].id}`;
      return { blipId: replay[0].id, merged: replay[0].merged, notify: false };
    }

    // Serialise the duplicate lookup + insert across all new reports. `for update` only
    // locks existing rows, so without this two concurrent first reports at the same spot
    // would both miss each other. Lock order is always idempotency key, then this one.
    await tx`select pg_advisory_xact_lock(hashtext('create-blip:spatial-merge'))`;

    const [setting] = await tx<{ value: unknown }[]>`
      select value from settings where key = 'duplicate_radius_m'`;
    const radius = Number(setting?.value ?? DEFAULT_DUPLICATE_RADIUS_M);
    const point = tx`extensions.st_setsrid(extensions.st_makepoint(${input.lng}::float8, ${input.lat}::float8), 4326)::extensions.geography`;

    const [dup] = await tx<{ id: string }[]>`
      select id from blips
      where lower(btrim(animal_type)) = lower(btrim(${input.animalType}))
        and status in ('open', 'responding')
        and extensions.st_dwithin(location, ${point}, ${radius}::float8)
      order by extensions.st_distance(location, ${point})
      limit 1
      for update`;

    let blipId: string;
    if (dup) {
      blipId = dup.id;
      await tx`insert into blip_merged_reports (idempotency_key, blip_id)
               values (${input.idempotencyKey}, ${blipId})`;
      await tx`update blips set report_count = report_count + 1,
               tracking_token_hashes = array_append(tracking_token_hashes, ${tokenHash})
               where id = ${blipId}`;
    } else {
      const inserted = await tx<{ id: string }[]>`
        insert into blips (id, location, animal_type, need, description, contact_phone,
                           tracking_token_hashes, idempotency_key)
        values (${crypto.randomUUID()}, ${point}, ${input.animalType.trim()}, ${input.need},
                ${input.description}, ${input.contactPhone ?? null}, ${[tokenHash]}::text[],
                ${input.idempotencyKey})
        on conflict (idempotency_key) do nothing
        returning id`;
      if (inserted.length === 0) {
        const [existing] = await tx<{ id: string }[]>`
          select id from blips where idempotency_key = ${input.idempotencyKey}`;
        return { blipId: existing.id, merged: false, notify: false };
      }
      blipId = inserted[0].id;
    }

    const taken = new Set(
      (await tx<{ path: string }[]>`select path from blip_photos where blip_id = ${blipId}`).map(
        (r) => r.path,
      ),
    );
    for (const photo of photos) {
      let path = `${blipId}/${photo.name}`;
      if (taken.has(path)) {
        // merged reports can reuse names: keep the kind prefix, make the name unique
        path = `${blipId}/${photo.kind}-${crypto.randomUUID().slice(0, 8)}-${photo.name}`;
      }
      taken.add(path);
      await deps.uploadPhoto(path, photo.bytes, photo.contentType);
      await tx`insert into blip_photos (blip_id, path, kind) values (${blipId}, ${path}, ${photo.kind})`;
    }
    return { blipId, merged: !!dup, notify: !dup };
  });
}
