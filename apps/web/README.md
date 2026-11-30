# web

Next.js (App Router) site: public pages plus the reporter flow, a modal over the map on the home page (`/report` redirects to `/?report=1`).

## Environment

Copy `.env.example` to `.env.local` and fill in the anon key from `npx supabase status`. The example uses Cloudflare's
published always-pass Turnstile TEST keys; real keys go in `NEXT_PUBLIC_TURNSTILE_SITEKEY` (web) and
`TURNSTILE_SECRET_KEY` (edge function secret).

The reporter flow needs camera and GPS, which browsers only allow on HTTPS (`http://localhost` counts as secure).

## Production build

`pnpm --filter web build` REQUIRES `NEXT_PUBLIC_TURNSTILE_SITEKEY`, `NEXT_PUBLIC_FUNCTIONS_URL`,
`NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` to be set at build time, because NEXT_PUBLIC_* values are
inlined into the bundle. The build aborts up front, listing whatever is missing (`next.config.mjs`). Production never
falls back to the Turnstile test key (fail closed). `next dev` and the e2e suite use the test key by default.

## Map

The home page shows a MapLibre GL world map (client component, loaded without SSR). It opens on the user's location
when permission is granted, otherwise on Mumbai, and zooms out to the whole world.

- `NEXT_PUBLIC_MAP_STYLE_URL` (optional, not needed at build time): MapLibre style URL. Defaults to OpenFreeMap
  `https://tiles.openfreemap.org/styles/liberty` (free, no key; its attribution stays visible under the map). The
  public openstreetmap.org tile server must not be used in production. Blip markers are DOM elements, so they work
  even if tiles fail to load.
- Data: anonymous browsers read only the `public_blips` view (open and responding blips; migration 0006 hides
  attended ones) and the `nearest_resources` RPC with the anon key.
- Live updates: polling, not Realtime. The map refetches `public_blips` every 10 s and whenever the tab becomes
  visible again, so new blips appear and attended ones disappear within about 10 s without reloading. (A Realtime
  Broadcast trigger would need private-channel authorization for anonymous clients, which is not worth it for v1.)
- `/track/<token>` is server-rendered from the `track-blip` edge function, with `noindex`, `Referrer-Policy:
  no-referrer` and no-store caching because the token is a secret.

## Unit tests

    pnpm --filter web test

## End-to-end tests (real local stack, no mocks)

Prerequisites: Docker running, `pnpm install`, and `pnpm --filter web exec playwright install chromium` once.

Run from the repository root:

    # 1. Local Supabase (Postgres, storage, API on ports 55xxx). Leave it running.
    npx --yes supabase start

    # 2. Env file for the functions (copy once; it is git-ignored)
    cp supabase/functions/.env.example supabase/functions/.env.local

    # 3. Tests. Playwright starts the edge functions (pnpm functions:serve, which first copies
    #    packages/shared into supabase/functions/_vendor) and `next dev` on port 3417 itself.
    pnpm --filter web e2e

Do not start `functions:serve` yourself while running the e2e suite (the port would clash). To serve the functions
on their own: `pnpm functions:serve`. To deploy: `pnpm functions:deploy`. Both vendor first. CI can call
`pnpm functions:vendor` (copy) or `pnpm functions:vendor:check` (exits 1 with an instruction if
`supabase/functions/_vendor` is missing or differs from packages/shared).

`ALLOWED_ORIGIN` in the functions env file must be `http://localhost:3417`. The suite clears the `rate_limits`
table before each run (create-blip allows 10 requests per hour per IP). The tests need internet access, because the
Turnstile widget and the edge function's siteverify call talk to Cloudflare.

Stop afterwards with `npx --yes supabase stop`.

## Admin console (`/admin`)

Admin pages: overview counts, blips (filter active / stale / attended, details, photos, remove with a confirmation
step), alerts (resolve), helpers (read-only; verify/reject is deferred), directory (CSV import and delete) and settings
(`alert_radius_m` 100..50000, `duplicate_radius_m` 0..1000; matching reads the `settings` table, so changes apply
immediately). Admin shows reporter and helper phone numbers; the only other place a reporter phone appears is the helper app, to a helper who has claimed that blip (`blip_contact`). Pages are `noindex`, `no-store`
and `X-Frame-Options: DENY` (`next.config.mjs`).

**Identity.** An admin is a Supabase Auth user whose `app_metadata.role` is `admin` (the same claim `is_admin()` in the
database checks). Sign in at `/admin/login` with email and password. Pages and server actions run with the admin's own
session cookies (`@supabase/ssr`), so RLS and the `admin_*` RPCs stay the enforcement layer. The middleware only
redirects; every page and every server action re-verifies the claim server-side (`lib/admin/auth.ts`). A revoked admin
loses web access on the next request; an already-issued JWT can still satisfy RLS until it expires (default 1 hour).

**Create or promote an admin** (service-role key from your environment, never committed):

    SUPABASE_URL=http://127.0.0.1:55321 SUPABASE_SERVICE_ROLE_KEY=<service_role key> \
      node apps/web/scripts/make-admin.mjs admin@example.com 'a-long-password'

With no password an existing user is promoted unchanged, and a new user gets a random password printed once.

**Service-role key.** `SUPABASE_SERVICE_ROLE_KEY` is read only by `lib/admin/service.ts` (`import 'server-only'`), only
to delete photo objects from the `blip-photos` bucket after `admin_remove_blip` deleted the blip. Set it as a server
secret; without it, blip removal is refused (so no photo is orphaned). It is never exposed to the client bundle.

**Stale blips and purge jobs (pg_cron).** Migration `0010_admin.sql` adds `flag_stale_blips()` (not attended, older than
48 hours = `STALE_AFTER_HOURS`, no responses; idempotent) scheduled hourly, and `purge_rate_limits()` (rows older than 2
days) scheduled daily at 03:17 UTC. Both are service-role only. The migration schedules them only when pg_cron is
available; otherwise it just logs a notice. On hosted Supabase enable the extension (Database > Extensions > pg_cron), then
run in the SQL editor:

    select cron.schedule('flag-stale-blips', '0 * * * *', 'select public.flag_stale_blips()');
    select cron.schedule('purge-rate-limits', '17 3 * * *', 'select public.purge_rate_limits()');

**CSV import** (`/admin/directory`): header `type,name,phone,address,lat,lng`, at most 1000 rows and 256 KB. Invalid
rows are reported with line numbers and skipped, valid rows are imported, rows with the same name and coordinates are
skipped. Cells are stored as plain text and never evaluated; they are not re-exported.

**Known limits (accepted for v1, revisit for production).**
- No app-level login throttling beyond Supabase Auth's own rate limits. In production enable CAPTCHA for Auth or tighten
  the Auth rate-limit configuration.
- A revoked admin's already-issued JWT can still pass RLS for up to about 1 hour (app pages re-check on every request).
  Use a short JWT expiry in production.
- The blip-removal confirmation is a separate confirm step in the page, not a server-enforced two-phase commit
  (admin-only action, accepted).
- Admin lists are capped (blips 200, helpers and resources 500) without pagination.
- Session cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` when `NODE_ENV=production` (`lib/admin/cookies.ts`);
  every `/admin` response carries no-store, noindex and frame-ancestors none headers (set in the middleware).

## Analytics privacy

`/admin/analytics` is admin-only (the `analytics_*` functions check `is_admin()`). Helper locations are shown only as
0.1-degree grid cells (about 11 km), never as exact points, and no phone numbers or token hashes appear. Cells with a
single helper are shown to admins (accepted risk for an admin-only page). If area data is ever exposed beyond admins,
add a k>=3 minimum-count floor first.

E2E and other destructive test helpers refuse to connect to a non-loopback database (`lib/loopback.ts`).
