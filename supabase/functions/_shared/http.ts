import type { Sql } from 'postgres';

const hex = (buf: ArrayBuffer) =>
  Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

export const sha256 = async (text: string) =>
  hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));

export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// The first x-forwarded-for entry is client-controlled, so it is never used.
// Prefer the platform header; otherwise take the entry appended by the nearest proxy.
export function clientIp(request: Request): string {
  const platform = request.headers.get('cf-connecting-ip')?.trim();
  if (platform) return platform;
  const hops = request.headers.get('x-forwarded-for')?.split(',').map((h) => h.trim()).filter(Boolean);
  return hops?.[hops.length - 1] || 'unknown';
}

/**
 * Fixed-window rate limit backed by the rate_limits table. `key` is hashed with the
 * salt, so raw IPs are never stored. Returns true when the request is within the limit.
 */
export async function withinRateLimit(
  sql: Sql,
  opts: { salt: string; key: string; windowMs: number; max: number; now: Date },
): Promise<boolean> {
  const windowStart = new Date(Math.floor(opts.now.getTime() / opts.windowMs) * opts.windowMs);
  const keyHash = await sha256(`${opts.salt}:${opts.key}`);
  const [{ count }] = await sql<{ count: number }[]>`
    insert into rate_limits (ip_hash, window_start, count)
    values (${keyHash}, ${windowStart.toISOString()}::timestamptz, 1)
    on conflict (ip_hash, window_start) do update set count = rate_limits.count + 1
    returning count`;
  return count <= opts.max;
}
