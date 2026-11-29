import type { Sql } from 'postgres';
import { clientIp, safeEqual, sha256, withinRateLimit } from '../_shared/http.ts';

export const TRACK_RATE_LIMIT_MAX = 60;
export const TRACK_RATE_LIMIT_WINDOW_MS = 60 * 1000;

export interface Deps {
  sql: Sql;
  now(): Date;
  ipSalt: string;
  /**
   * Shared secret with the web server. When set, a request carrying a matching `x-track-secret` header may
   * name the real reporter in `x-reporter-ip`; otherwise that header is ignored.
   */
  proxySecret?: string;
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
  helpers_reached: boolean | null;
  animal_type: string;
  need: string;
  lat: number;
  lng: number;
}

function rateLimitIp(request: Request, deps: Deps): string {
  const forwarded = request.headers.get('x-reporter-ip')?.trim();
  const secret = request.headers.get('x-track-secret') ?? '';
  if (forwarded && deps.proxySecret && safeEqual(secret, deps.proxySecret)) return forwarded;
  return clientIp(request);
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
    const within = await withinRateLimit(deps.sql, {
      salt: deps.ipSalt,
      key: `track:${rateLimitIp(request, deps)}`,
      windowMs: TRACK_RATE_LIMIT_WINDOW_MS,
      max: TRACK_RATE_LIMIT_MAX,
      now: deps.now(),
    });
    if (!within) return reply(429, { error: 'too many requests' });

    const token = new URL(request.url).searchParams.get('token');
    if (!token) return reply(404, { error: 'not found' });
    const tokenHash = await sha256(token);

    const [blip] = await deps.sql<Row[]>`
      select id, status, created_at, attended_at, helpers_reached, animal_type, need,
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
      // null while the notification is still running; false when nobody could be alerted.
      helpersReached: blip.helpers_reached,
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
