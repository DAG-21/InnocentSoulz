# InnocentSoulz: project status and handoff

Last updated: 2026-12-01 (admin place management added). Read this first in a new session, then `README.md`, `docs/deploy.md` and the two design docs in `docs/superpowers/specs/`.

## What it is

A website and stakeholder apps that connect people who find injured or needy animals with nearby help. A reporter opens the website, sees a full-screen map, and taps **New report**. Nearby helpers (volunteers, clinics, ambulances, NGOs) are alerted within a tunable radius (default 3 km, `settings.alert_radius_m`). Reports ("blips") stay on the map until attended. Mumbai first, global map. Profiles exist only for stakeholders (helpers, admins), not reporters.

Owner: Dhiren (GitHub org/user `DAG-21`, repo `InnocentSoulz`). Windows machine.

## Where the code is

- Repo: `C:\Dhiren\Projects\innocentSoulz` (pnpm monorepo). GitHub: https://github.com/DAG-21/InnocentSoulz
- Branch `feat/v1` has PR #1 (open). Branch `feat/map-first-ui` (current work, pushed) has PR #2 into `feat/v1` (open): https://github.com/DAG-21/InnocentSoulz/pull/2
- Merge order: merge #1, retarget #2 to `main`, merge #2. **Nothing is merged. Do not merge or push to shared branches without the owner saying so.**
- Layout: `packages/shared` (types), `supabase/` (migrations 0001-0017, edge functions in `supabase/functions`, pgTAP tests), `apps/web` (Next.js 15 App Router + MapLibre GL), `apps/mobile` (Expo + Expo Router helper app), `scripts/` (ci-local.sh etc.), `data/` (seed CSV and SQL), `docs/`.

## Hosted backend (Supabase project `zhvtbnbqvymgmilmmqkc`, "InnocentSoulz", production)

- Migrations 0001-0019 applied. Edge functions deployed: `create-blip`, `track-blip`, `notify-helpers`.
- Secrets set: `IP_HASH_SALT`, `TRACK_PROXY_SECRET`, `TURNSTILE_SECRET_KEY`. `ALLOWED_ORIGIN` is **not set** yet (functions accept any origin).
- Cloudflare Turnstile widget exists; its hostname list must include `localhost` for local testing and the real domain later.
- Local env files (gitignored, do not commit): `apps/web/.env.production.local` (hosted URL, functions URL, anon key, Turnstile site key, TRACK_PROXY_SECRET) and `supabase/functions/.env.production`.
- CLI: `npx supabase db query --remote --read-only "<sql>"` for reads; writes need `--yes` and the owner's go-ahead. `npx supabase db push --remote --yes`, `functions deploy`, `secrets set --env-file ... --remote=<ref> --yes` were used for rollout. `supabase/config.jsonc` needs `functions.<name>.import_map` entries for hosted bundling.
- Live data: **45 places** in `public.resources` (33 ngo, 10 clinic, 2 hospital), source `mumbai_animal_welfare_starter.csv`. Pins are approximate (geocoded from addresses; the card says so). No admin user yet. No real reports.

## What has been built (all on `feat/map-first-ui`)

Product decisions (owner): map-first UI; volunteers show on the map only if they opt in to live location (foreground only, ~60 s updates, 15 min expiry, off by default); reporter phone visible to a helper only after they claim the report; "Lost animal" is a separate non-urgent kind (no helper alerts, raises an admin alert); camera and device location are mandatory for a report; one tap submits; duplicates merge within 50 m (`duplicate_radius_m`).

Web (`apps/web`):
- Full-screen map (`components/WorldMap.tsx`, MapLibre 6; worker URL set explicitly, needed or the map is blank). Blips, resources and live volunteers as DOM markers; legend with layer toggles.
- Top-centre search bar (`MapSearch.tsx`) over the places directory plus a one-line row of pills: All, Animal hospitals, Animal clinics, Animal NGOs, Adoption centres, Ambulances (`lib/resources.ts`: `CATEGORIES`, `searchResources`, `matchesCategory`).
- Detail cards open just below the selected pin (flip above if no room, map nudges once, follows panning). Positioned in a layout effect in `WorldMap.tsx`.
- Round "show my location" button above "New report" with a blue dot (`LocateButton.tsx`).
- Report modal (`ReportModal.tsx`, `ReportForm.tsx`): four numbered cards (situation, where, photos, contact and extras), fully rounded, plain text chips (icons were removed on purpose). Fields: need kind, animal, urgent, description, landmark, device location, photos (camera only, at least one animal and one surroundings), optional phone, more details (count, condition, name, still there, can stay). Turnstile check, discard-draft confirm, success screen with private tracking link.
- Theme: off-white page (`--bg #f4f1ea`), bright white cards (`--card #fff`) in `app/globals.css`.
- Other pages: `/track/<token>`, admin console (`/admin`, directory CSV import accepts types volunteer, clinic, doctor, ambulance, ngo only), analytics.
- Edge functions and DB: see migrations 0014-0017 (new blip fields, `helper_live_locations`, `public_live_helpers`, `blip_contact` claim-gated, `public_resources`, lost-animal alert, purge job).

### Admin place management (built; migration 0018 applied to production on 2026-12-01)
- Migration `supabase/migrations/0018_admin_places.sql`: `admin_save_resource(id, type, name, phone, address, lat, lng)` (create or update; moving the pin by more than about 1 m removes the "(map pin is approximate)" note) and `admin_import_resources` now accepts `hospital` and `adoption`. pgTAP test `supabase/tests/admin_places.test.sql` (17 assertions, not run locally because of the port conflict). It was applied to the hosted project with `npx supabase db push --remote --yes` and checked (function present, anon cannot execute it, the 45 places untouched).
- Web: `/admin/directory` now has search and kind filter, "Add a place", Edit per row, an "approximate" badge; `/admin/directory/new` and `/admin/directory/[id]` use `PlaceForm.tsx` plus `PinPicker.tsx` (click the map, drag the pin, or paste "lat, lng" from Google Maps). Logic and tests in `lib/admin/places.ts` / `places.test.ts`; CSV import accepts the new kinds. New e2e test in `e2e/admin.spec.ts` (not run yet).

### Coming-soon page for animalrescue.online (built and published on GitHub Pages; waiting on DNS)
- Source: `site/coming-soon/` (static HTML/CSS/JS; artwork from `data/AnimalRescue.online Coming Soon.png`, cleaned and split by `site/build_assets.py` so all text is real HTML). Phone layout shows the tree and the dog and cat.
- "Notify Me" posts to the Supabase RPC `join_waitlist` (migration 0019, applied to production). Emails land in `public.waitlist` (readable only by admins). Read them: `npx supabase db query --remote --read-only "select email, created_at from public.waitlist order by created_at"`.
- Hosting: GitHub Pages serves the orphan branch `gh-pages` of `DAG-21/InnocentSoulz` (root `/`, custom domain `animalrescue.online` set, `CNAME` file included). The branch is a plain copy of `site/coming-soon/`. To update the page: change `site/coming-soon/`, copy it over the `gh-pages` branch contents (keep `CNAME` and `.nojekyll`), push. Verified served correctly via GitHub's IP with `Host: animalrescue.online`.
- **Remaining, owner only:** the domain's nameservers are GoDaddy's (`ns53/ns54.domaincontrol.com`) and it still shows a GoDaddy parked page. In GoDaddy DNS: delete the existing `@` A records, add four A records for `@` (185.199.108.153, 185.199.109.153, 185.199.110.153, 185.199.111.153) and a CNAME `www` to `dag-21.github.io`. After DNS propagates (minutes to an hour), GitHub issues the HTTPS certificate; then run `gh api -X PUT repos/DAG-21/InnocentSoulz/pages -F https_enforced=true`.
- When the real app is hosted, repoint the DNS and disable Pages (or replace the branch contents).

Mobile (`apps/mobile`): Expo helper app with foreground live-location sharing (off by default), push alerts, contact shown only after claiming.

Docs: `docs/deploy.md` (deploy and helper-removal runbook), `README.md`, `apps/web/README.md`, specs and plans in `docs/superpowers/`.

## Verification status

- Unit tests (vitest) pass: 124 tests. `tsc --noEmit` clean.
- Browser tests (Playwright, `apps/web/e2e`) were last fully run before the search, pills, anchored cards, form redesign and theme commits. Newer changes were checked with headless screenshots and scripts only. One new e2e test ("an open report card opens right below its pin") has not been run.
- Playwright and `ci-local.sh` need this project's **local** Supabase. Its ports (54321/54322) are currently held by another project's containers (callyser). Do not stop other projects' containers without asking. Run Playwright one spec at a time with `--workers=1`, and not while `next dev` is running (they share `apps/web/.next`). Low memory kills runs.
- Two existing phone-layout e2e tests (detail card clear of the button stack) may need adjusting for anchored cards.

## Pending, in suggested order

1. **Create the first admin account.** Waiting on the owner's email ("will provide later"). Plan: fetch the service-role key via the Supabase CLI, run `apps/web/scripts/make-admin.mjs <email> [password]` with `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`, show the generated password once, never commit or store the key.
2. **Run the full test suite** (`bash scripts/ci-local.sh`, 17 steps) once local Supabase ports are free; fix anything the redesign broke.
3. **Fix the pins in the admin UI (needs the admin account).** 45 pins are approximate (the admin can now drag each pin to its exact spot); Mumbai has far more vets. Best path: a Google Places API key (owner creates it) for exact coordinates and a fuller list; or the owner supplies verified coordinates/CSVs. Scraping Google Maps is not allowed. The admin CSV import should be extended to accept `hospital` and `adoption` types (the map already supports them). No adoption centres or ambulances exist yet.
4. **Domain and deploy.** Domain purchase is delayed. Then: deploy the site (e.g. Vercel, needs the owner's login), add the domain to the Turnstile hostname list, set `ALLOWED_ORIGIN` on the functions, check Supabase Auth settings (email confirmation, password length, CAPTCHA).
5. **Helper app on a real device**: real Expo `projectId` (EAS), real-device testing, GitHub Actions first run.
6. **Before real users**: decide helper verification (the real fix for phone harvesting by fake helpers), a real fallback helpline number, background live location (post-launch).
7. **Merge PR #1 then #2** when the owner says so.

## Known minor items (deferred, low priority)

- Locate button can get stuck on "loading" if the map is rebuilt mid-lookup; no GPS accuracy warning.
- Merge key uses animal text; urgent merge sends no re-push.
- `analytics_blips_per_day` and `analytics_no_helper_blips` still count lost animals.
- Some e2e flakiness (discard-confirm, Tab/beforeunload). A no-op auto-centre poll in `map.spec.ts`.
- Form section children are not re-indented inside the new `Section` wrappers in `ReportForm.tsx` (formatting only).
- Owner reported "the blue location dot is not showing" once; could not reproduce (works in clean browser tests); likely a stale tab after dev-server restarts. Hard refresh first.

## Working notes for the next session

- Windows + Git Bash. Some files use CRLF (`WorldMap.tsx`); preserve line endings, avoid Python scripts that flip them, do not run prettier with default settings on files (it reformats everything; the repo style is single quotes, 120 columns).
- Dev server: `cd apps/web`, load `.env.production.local`, `npx next dev -p 3000` (talks to the hosted Supabase). Delete `apps/web/.next` if it misbehaves.
- Owner preferences seen: wants plain, professional UI (no emoji icons), map-first, works on phones and desktop; wants things done rather than asked; but confirm before anything outward-facing or destructive (pushes to shared branches, merges, writing to the production database beyond what they asked, stopping other projects' containers).
- The earlier process used a subagent-driven ledger at `.superpowers/sdd/2026-11-30-map-first-ui/progress.md` (gitignored, local only).
- Do not put the owner's personal email or keys into outside requests unless they say so.
