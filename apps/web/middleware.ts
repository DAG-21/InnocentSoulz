import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { isAdminClaims } from './lib/admin/claim';
import { ADMIN_RESPONSE_HEADERS, authCookieOptions } from './lib/admin/cookies';

// Every /admin response, including redirects and server action responses, is private and unframeable.
const withAdminHeaders = (res: NextResponse) => {
  for (const [k, v] of Object.entries(ADMIN_RESPONSE_HEADERS)) res.headers.set(k, v);
  return res;
};

// Convenience layer for /admin/*: refreshes the Supabase session cookies and bounces visitors who are not
// admins to the login page. It is NOT the security boundary: every admin page and server action re-verifies
// the admin claim itself, and RLS / the admin_* RPCs enforce it again in the database. Only page navigations
// (GET/HEAD) are redirected here; a POST to /admin/* can only be a server action, which passes through so the
// action's own check is the one that answers it.
export async function middleware(request: NextRequest) {
  let response = NextResponse.next({ request });
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '', process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '', {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(list) {
        for (const { name, value } of list) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of list) response.cookies.set(name, value, authCookieOptions(options, process.env.NODE_ENV));
      },
    },
  });
  const { data } = await supabase.auth.getUser();
  const isAdmin = isAdminClaims(data.user?.app_metadata);
  const { pathname } = request.nextUrl;
  const isLogin = pathname === '/admin/login';
  if (request.method === 'GET' || request.method === 'HEAD') {
    if (!isAdmin && !isLogin) return withAdminHeaders(NextResponse.redirect(new URL('/admin/login', request.url)));
    if (isAdmin && isLogin) return withAdminHeaders(NextResponse.redirect(new URL('/admin', request.url)));
  }
  return withAdminHeaders(response);
}

export const config = { matcher: ['/admin/:path*'] };
