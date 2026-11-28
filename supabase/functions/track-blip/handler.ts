import type { Sql } from 'postgres';
import { clientIp, sha256 } from '../create-blip/handler.ts';

export const TRACK_RATE_LIMIT_MAX = 60;
export const TRACK_RATE_LIMIT_WINDOW_MS = 60 * 1000;

export interface Deps {
  sql: Sql;
  now(): Date;
  ipSalt: string;
  /** Value for Access-Control-Allow-Origin. Defaults to '*' (local dev only). */
  allowedOrigin?: string;
}

const corsHeaders = (origin: string) => ({
  'access-control-allow-origin': origin,
  'access-control-allow-methods': 'GET, OPTIONS',
  'access-control-allow-headers': 'authorization, apikey, x-client-info, content-type',
  'access-control-max-age': '86400',
  vary: 'origin',
});

interface Row {
  id: string;
  status: string;
  created_at: Date;
  attended_at: Date | null;
  animal_type: string;
  need: string;
  lat: number;
  lng: number;
}

export async function handleTrackBlip(request: Request, deps: Deps): Promise<Response> {
  const cors = corsHeaders(deps.allowedOrigin ?? '*');
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...cors, 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
  if (request.method !== 'GET') return reply(405, { error: 'method not allowed' });
  try {
    // Per-IP fixed-window rate limit, sharing create-blip's table under a distinct key.
    const windowStart = new Date(
      Math.floor(deps.now().getTime() / TRACK_RATE_LIMIT_WINDOW_MS) * TRACK_RATE_LIMIT_WINDOW_MS,
    );
    const ipHash = await sha256(`${deps.ipSalt}:track:${clientIp(request)}`);
    const [{ count }] = await deps.sql<{ count: number }[]>`
      insert into rate_limits (ip_hash, window_start, count)
      values (${ipHash}, ${windowStart.toISOString()}::timestamptz, 1)
      on conflict (ip_hash, window_start) do update set count = rate_limits.count + 1
      returning count`;
    if (count > TRACK_RATE_LIMIT_MAX) return reply(429, { error: 'too many requests' });

    const token = new URL(request.url).searchParams.get('token');
    if (!token) return reply(404, { error: 'not found' });
    const tokenHash = await sha256(token);

    const [blip] = await deps.sql<Row[]>`
      select id, status, created_at, attended_at, animal_type, need,
             extensions.st_y(location::extensions.geometry) as lat,
             extensions.st_x(location::extensions.geometry) as lng
      from blips
      where ${tokenHash} = any(tracking_token_hashes)
      limit 1`;
    if (!blip) return reply(404, { error: 'not found' });

    // Name and type only: never helper phone or location.
    const responders = await deps.sql<{ name: string; type: string }[]>`
      select h.name, h.type
      from blip_responses r
      join helpers h on h.id = r.helper_id
      where r.blip_id = ${blip.id}
      order by r.created_at`;

    return reply(200, {
      id: blip.id,
      status: blip.status,
      createdAt: blip.created_at.toISOString(),
      animalType: blip.animal_type,
      need: blip.need,
      lat: blip.lat,
      lng: blip.lng,
      responders: responders.map((r) => ({ name: r.name, type: r.type })),
      ...(blip.attended_at ? { attendedAt: blip.attended_at.toISOString() } : {}),
    });
  } catch (e) {
    console.error('track-blip failed', e);
    return reply(500, { error: 'internal error' });
  }
}
