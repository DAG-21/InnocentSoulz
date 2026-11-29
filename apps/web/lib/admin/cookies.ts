import type { CookieOptions } from '@supabase/ssr';

/**
 * Cookie options for the admin Supabase session. @supabase/ssr defaults to httpOnly:false and no Secure flag,
 * which would expose the tokens to page scripts. Only server code touches these cookies, so lock them down.
 */
export function authCookieOptions(options: CookieOptions | undefined, nodeEnv: string | undefined): CookieOptions {
  return { ...options, httpOnly: true, sameSite: 'lax', secure: nodeEnv === 'production' };
}

/** Headers every /admin response carries (also redirects and server action responses). */
export const ADMIN_RESPONSE_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store, max-age=0',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
};
