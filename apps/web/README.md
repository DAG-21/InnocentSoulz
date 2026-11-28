# web

Next.js (App Router) site: public pages plus the reporter flow at `/report`.

## Environment

Copy `.env.example` to `.env.local` and fill in the anon key from `npx supabase status`. The example uses Cloudflare's
published always-pass Turnstile TEST keys; real keys go in `NEXT_PUBLIC_TURNSTILE_SITEKEY` (web) and
`TURNSTILE_SECRET_KEY` (edge function secret).

The reporter flow needs camera and GPS, which browsers only allow on HTTPS (`http://localhost` counts as secure).

## Unit tests

    pnpm --filter web test

## End-to-end tests (real local stack, no mocks)

Prerequisites: Docker running, `pnpm install`, and `pnpm --filter web exec playwright install chromium` once.

Run these from the repository root, each in its own terminal (or in the background):

    # 1. Local Supabase (Postgres, storage, API on ports 55xxx)
    npx --yes supabase start

    # 2. Copy shared sources into supabase/functions/_vendor (the edge runtime only mounts that folder)
    node supabase/functions/vendor-shared.mjs

    # 3. Env file for the functions (copy once; it is git-ignored)
    cp supabase/functions/.env.example supabase/functions/.env.local

    # 4. Edge functions in the Deno edge runtime
    npx --yes supabase functions serve --no-verify-jwt --env-file supabase/functions/.env.local

    # 5. Tests. Playwright starts `next dev` on port 3417 itself.
    pnpm --filter web e2e

`ALLOWED_ORIGIN` in the functions env file must be `http://localhost:3417`. The suite clears the `rate_limits`
table before each run (create-blip allows 10 requests per hour per IP). The tests need internet access, because the
Turnstile widget and the edge function's siteverify call talk to Cloudflare.

Stop everything afterwards: Ctrl+C the functions server, then `npx --yes supabase stop`.
