# InnocentSoulz

A map for reporting animals in need. The web home page is the map: anyone can open a report from it in a modal (photo,
location, no account; injured, sick, trapped, abandoned, other, or a lost pet), the report appears on the public world
map, and registered helpers near it are alerted in the helper app, can claim it (which reveals the reporter's phone to
them) and mark it attended. Lost-animal reports alert admins instead of helpers. Helpers can opt in to sharing their
live location (foreground only, shown publicly for 15 minutes after the last update). Admins moderate through a web
console.

## Layout (pnpm monorepo)

| Path | What |
| --- | --- |
| `apps/web` | Next.js (App Router) site: public map as the home page with the report modal (`/report` redirects to `/?report=1`), tracking `/track/<token>`, admin console `/admin`. See [apps/web/README.md](apps/web/README.md). |
| `apps/mobile` | Expo SDK 58 helper app (iPhone and Android). See [apps/mobile/README.md](apps/mobile/README.md). |
| `packages/shared` | Types, zod schemas and constants used by web, mobile and the edge functions. |
| `supabase` | Postgres migrations (`0001`-`0016`), pgTAP tests, edge functions `create-blip`, `track-blip`, `notify-helpers`. |
| `scripts/ci-local.sh` | Runs the whole CI locally (same steps as `.github/workflows/ci.yml`). |
| `docs` | [Deployment guide](docs/deploy.md), [design spec](docs/superpowers/specs/2026-11-28-innocentsoulz-design.md), [implementation plan](docs/superpowers/plans/2026-11-28-innocentsoulz-v1.md). |

## Run it locally

Prerequisites: Node 22, pnpm 12.x, Docker.

    pnpm install
    npx --yes supabase start                  # local stack, ports 55xxx
    cp supabase/functions/.env.example supabase/functions/.env.local
    pnpm functions:serve                      # edge functions (real Deno runtime)
    cp apps/web/.env.example apps/web/.env.local   # then set the anon key from `npx supabase status`
    pnpm --filter web dev                     # http://localhost:3000
    pnpm --filter mobile start                # Expo

Tests: `pnpm -r test` for unit tests (the DB-backed node suites leave rows behind, so run `npx supabase db reset` before `npx supabase test db`), `bash scripts/ci-local.sh` for everything. Details, ports and the full local
quick start are in [docs/deploy.md](docs/deploy.md) (section 8). To put it on the internet, follow the same guide.
