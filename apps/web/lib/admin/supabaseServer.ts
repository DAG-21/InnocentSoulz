import 'server-only';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { authCookieOptions } from './cookies';

/** Supabase client bound to the visitor's own session cookies (anon key; RLS decides what is allowed). */
export async function createSupabaseServer() {
  const store = await cookies();
  return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '', process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '', {
    cookies: {
      getAll: () => store.getAll(),
      setAll(list) {
        try {
          for (const { name, value, options } of list) store.set(name, value, authCookieOptions(options, process.env.NODE_ENV));
        } catch {
          // Called from a Server Component: cookies are read-only there; the middleware refreshes the session.
        }
      },
    },
  });
}
