# web

Next.js (App Router) site: public pages plus the reporter flow at `/report`.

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
