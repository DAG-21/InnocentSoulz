# InnocentSoulz v1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A public world-map website where anyone can report an animal in need, a React Native helper app that alerts verified helpers within 3 km, and an admin page.

**Architecture:** pnpm monorepo. Supabase (Postgres + PostGIS, Auth, Storage, Edge Functions) is the single backend. Database functions own all business rules (radius matching, claim, attended), so the website and app stay thin. Anonymous reporters talk only to Edge Functions, never directly to tables.

**Tech Stack:** TypeScript, Next.js (App Router), MapLibre GL JS, Expo (React Native) with expo-notifications, Supabase, PostGIS, zod, vitest, pgTAP (`supabase test db`), Playwright, jest-expo, Cloudflare Turnstile.

**Spec:** `docs/superpowers/specs/2026-11-28-innocentsoulz-design.md`

## Global Constraints

- Alert radius starts at 3000 m but is a tunable starting value, not a rule: every stakeholder whose fixed base location is within it is alerted. It lives in an admin-editable setting (`settings.alert_radius_m`), never hardcoded. Default constant `DEFAULT_ALERT_RADIUS_M = 3000`.
- Camera and location permission are mandatory for reporting: if either is denied the reporter is blocked with instructions to enable it. No gallery upload, no manual pin drop.
- One tap on submit creates the blip (no confirmation step).
- Reports of the same animal type within the duplicate radius (default `DEFAULT_DUPLICATE_RADIUS_M = 50` m, also a setting) of an open or responding blip merge into that blip instead of creating a new one.
- Blip lifecycle is `open` -> `responding` -> `attended`. Open and responding blips stay on the map until attended.
- A blip untouched for 48 hours is flagged for admin review, never removed (`STALE_AFTER_HOURS = 48`).
- Helper types: volunteer, clinic (clinic/hospital), doctor, ambulance, ngo. Need types: injured, sick, trapped, abandoned, other.
- Helper verification is deferred (owner will decide later). In v1 every signed-up helper is alerted and can claim and mark attended. `helpers.status` stays in the schema, defaulting to `verified`, so a gate can be added later without a migration of meaning.
- Reporters need no account. A reporter's contact details are never public.
- Photo metadata (EXIF) is stripped. The map is a world map. The free public OpenStreetMap tile server must not be used for production traffic.
- Reporter flow must work over HTTPS, on a weak phone connection, and the public pages must be server-rendered for search.
- Fixed base location only in v1 (no live helper location).
- No v1 payments, chat, live tracking, social features or adoption listings.

## Review Focus

1. Changing the radius setting (e.g. 3000 to 5000 m) changes who is alerted with no code change (Task 4).
2. Reporter denies camera or location: blocked with clear instructions, no way to submit (Task 6).
3. Double-tapping submit or retrying on a flaky connection creates one blip, not two (Task 3).
4. A second report of the same animal type at the same spot merges into the existing blip; the same spot with a different animal type does not (Task 3).
5. Two helpers marking the same blip attended at once, or attending an already attended blip, ends with one consistent `attended` record and no error (Task 8).

## File Structure

```
package.json, pnpm-workspace.yaml, tsconfig.base.json
packages/shared/src/{constants,types,schemas}.ts
supabase/migrations/        # schema, RLS, functions
supabase/tests/             # pgTAP
supabase/functions/{create-blip,notify-helpers,track-blip}/index.ts
apps/web/app/{page.tsx,report/,track/[token]/,admin/}
apps/web/components/{WorldMap,ReportForm,NearestResources}.tsx
apps/mobile/app/{(auth)/signup.tsx,(helper)/inbox.tsx,blip/[id].tsx}
```

---

### Task 1: Repo scaffold and shared package

**Files:**
- Create: root workspace files, `packages/shared/src/constants.ts`, `types.ts`, `schemas.ts`, `packages/shared/src/schemas.test.ts`

**Interfaces:**
- Produces: `DEFAULT_ALERT_RADIUS_M`, `DEFAULT_DUPLICATE_RADIUS_M`, `STALE_AFTER_HOURS`; types `HelperType`, `NeedType`, `BlipStatus`, `Blip`; `createBlipInputSchema` (zod) with fields `lat` (-90..90), `lng` (-180..180), `animalType: string`, `need: NeedType`, `description: string` (max 1000), `contactPhone?: string`, `photoPaths: string[]` (1 to 5), `idempotencyKey: string` (uuid).

- [ ] **Step 1:** `git init`, create the pnpm workspace with `packages/shared`, `apps/web`, `apps/mobile` placeholders.
- [ ] **Step 2: Failing tests** in `schemas.test.ts`: `accepts a valid blip`; `rejects lat 91`; `rejects lng -181`; `rejects zero photos`; `rejects six photos`; `rejects a non-uuid idempotencyKey`; `DEFAULT_ALERT_RADIUS_M equals 3000`.
- [ ] **Step 3:** Run `pnpm --filter shared test`. Expected: FAIL (modules missing).
- [ ] **Step 4:** Implement constants, types and schema.
- [ ] **Step 5:** Run again. Expected: PASS.
- [ ] **Step 6:** Commit `chore: scaffold monorepo and shared schemas`.

### Task 2: Database schema and row-level security

**Files:**
- Create: `supabase/migrations/0001_schema.sql`, `supabase/tests/schema.test.sql`

**Interfaces:**
- Produces tables: `helpers(id uuid pk references auth.users, type, name, phone, base_location geography(Point,4326), services text[], hours text, status 'pending'|'verified'|'rejected' default 'verified' for v1)`; `blips(id, location geography(Point,4326), animal_type, need, description, contact_phone, status, tracking_token_hash, idempotency_key unique, created_at, attended_by, attended_at, attended_note, flagged_stale boolean, report_count int default 1)`; `blip_photos(blip_id, path, kind 'animal'|'surroundings')`; `blip_responses(blip_id, helper_id, created_at, unique(blip_id, helper_id))`; `push_tokens(helper_id, token unique)`; `resources(id, type, name, phone, address, location, source)`; `admin_alerts(id, blip_id, kind, created_at, resolved)`; `settings(key text primary key, value jsonb)` seeded with `alert_radius_m = 3000` and `duplicate_radius_m = 50`, readable by anyone, writable by admins only; view `public_blips` (id, lat, lng, animal_type, need, description, status, created_at, photo paths; excludes contact_phone, token hash, idempotency key); a spatial GiST index on every location column; storage bucket `blip-photos`.
- RLS: anonymous role can `select` only `public_blips` and `resources`, and write nothing. Helpers read and update only their own `helpers` row (never their own `status`). Admins (claim `role = 'admin'`) can do everything.

- [ ] **Step 1: Failing pgTAP tests:** `anon cannot select blips table`; `anon can select public_blips`; `public_blips has no contact_phone column`; `helper cannot update own status to verified`; `helper cannot read another helper row`.
- [ ] **Step 2:** `supabase test db`. Expected: FAIL.
- [ ] **Step 3:** Write the migration with PostGIS enabled, tables, view, indexes, RLS policies.
- [ ] **Step 4:** `supabase test db`. Expected: PASS.
- [ ] **Step 5:** Commit `feat: database schema and RLS`.

### Task 3: Anonymous blip creation (`create-blip`)

**Files:**
- Create: `supabase/functions/create-blip/index.ts`, `supabase/functions/create-blip/index.test.ts`

**Interfaces:**
- Consumes: `createBlipInputSchema`.
- Produces: `POST /create-blip` with body `CreateBlipInput & { turnstileToken: string }` returning `{ blipId: string, trackingToken: string, merged: boolean }`. Stores only a hash of the tracking token.

- [ ] **Step 1: Failing tests:** `creates a blip and returns a tracking token`; `same idempotencyKey twice returns the same blipId and creates one row`; `invalid turnstile token returns 403`; `11th request from one IP within an hour returns 429`; `invalid body returns 400`; `a report within duplicate_radius_m of an open blip with the same animalType merges: no new blip, report_count increments, photos are added, merged is true, no new alerts are sent`; `same spot but different animalType creates a new blip`; `same animalType beyond duplicate_radius_m creates a new blip`; `stored photo has no EXIF GPS tags`; `photo over 8 MB is rejected`.
- [ ] **Step 2:** Run `pnpm --filter functions test`. Expected: FAIL.
- [ ] **Step 3:** Implement: validate with the shared schema, verify Turnstile, check for a duplicate (open or responding blip of the same `animal_type` within `settings.duplicate_radius_m`; if found, attach photos, increment `report_count`, skip alerts and return `merged: true`), rate-limit per IP (threshold is a constant, 10/hour), insert with `on conflict (idempotency_key) do nothing` then fetch the existing row, re-encode photos to strip metadata, then invoke `notify-helpers` with the blip id (fire and forget, never fails the request).
- [ ] **Step 4:** Run tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat: create-blip edge function`.

### Task 4: Radius matching and alerts

**Files:**
- Create: `supabase/migrations/0002_matching.sql`, `supabase/functions/notify-helpers/index.ts`, `supabase/tests/matching.test.sql`, `supabase/functions/notify-helpers/index.test.ts`

**Interfaces:**
- Produces: SQL `helpers_within(p_blip_id uuid, p_radius_m int default null) returns setof helpers` (when null, radius is read from `settings.alert_radius_m`; uses `ST_DWithin` on geography; returns helpers whose status is `verified`, which is every signup in v1); `notify-helpers` takes `{ blipId }`, sends Expo push to every token of every matched helper, and inserts an `admin_alerts` row with `kind = 'no_helper_in_range'` when none match.

- [ ] **Step 1: Failing tests:** SQL: `helper inside the default radius is returned`; `helper outside it is not`; `setting alert_radius_m to 5000 includes a helper at 4000 m`; `distance works across the antimeridian`. Function: `sends one push per token to matched helpers`; `no match creates exactly one admin_alerts row`; `push failure for one token does not stop others`.
- [ ] **Step 2:** Run both suites. Expected: FAIL.
- [ ] **Step 3:** Implement the SQL function and the Edge Function (batch pushes through the Expo push API).
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit `feat: radius matching and helper alerts`.

### Task 5: Nearest resources and tracking endpoint

**Files:**
- Create: `supabase/migrations/0003_resources.sql`, `supabase/functions/track-blip/index.ts`, tests for both

**Interfaces:**
- Produces: SQL `nearest_resources(p_lat float8, p_lng float8, p_max int default 10) returns table(id uuid, type text, name text, phone text, address text, lat float8, lng float8, distance_m float8)` (no radius limit); `GET /track-blip?token=` returning `{ status, createdAt, responders: {name, type}[], attendedAt? }`, or 404 for an unknown token.

- [ ] **Step 1: Failing tests:** `returns resources ordered by distance`; `returns fewer than max when the table is small`; `works with an empty resources table (returns [])`; `track-blip returns status for a valid token`; `track-blip returns 404 for a wrong token`; `track-blip never returns contact_phone`.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement (token compared by hash). **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit `feat: nearest resources and tracking`.

### Task 6: Web reporter flow

**Files:**
- Create: `apps/web/app/report/page.tsx`, `apps/web/components/ReportForm.tsx`, `apps/web/e2e/report.spec.ts`

**Interfaces:**
- Consumes: `POST /create-blip`, `createBlipInputSchema`.
- Produces: component `ReportForm({ initialLocation?: {lat:number,lng:number} })`; on success navigates to `/track/[token]` carrying the token.

- [ ] **Step 1: Failing Playwright tests** (fake camera and geolocation): `reporter submits with camera photos and GPS and lands on the tracking page`; `geolocation denied: a blocking message explains how to enable location and there is no way to submit`; `camera denied: a blocking message explains how to enable the camera and there is no way to submit`; `one tap on submit creates the blip with no confirmation step`; `a double tap creates one request`; `reporting the same animal type within the duplicate radius tells the reporter it is already reported and shows the existing blip`; `form shows an error and keeps entered data when the network fails, and retry reuses the same idempotencyKey`.
- [ ] **Step 2:** `pnpm --filter web e2e`. Expected: FAIL.
- [ ] **Step 3:** Implement the form (live camera capture only, GPS only, no gallery upload or manual pin; generate `idempotencyKey` once per form instance, compress photos client-side before upload, Turnstile widget).
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit `feat: web reporter flow`.

### Task 7: World map, tracking page, nearest resources panel

**Files:**
- Create: `apps/web/components/WorldMap.tsx`, `apps/web/app/page.tsx`, `apps/web/app/track/[token]/page.tsx`, `apps/web/components/NearestResources.tsx`, `apps/web/e2e/map.spec.ts`

**Interfaces:**
- Consumes: `public_blips`, `nearest_resources`, `track-blip`.
- Produces: `WorldMap({ center?: LatLng })` (MapLibre, opens on user location, falls back to Mumbai, zoomable to the whole world, blips update in realtime, clicking a blip shows photos and details); `NearestResources({ lat, lng })` with call and directions links.

- [ ] **Step 1: Failing Playwright tests:** `map initial view is Mumbai when location is denied`; `map can zoom out to world view`; `clicking a blip shows its description and photos`; `a new blip appears without reload`; `attended blips disappear from the map`; `tracking page shows status and responders`; `after reporting, nearest resources show even when none are within 3 km`; `home page HTML contains the page title without running JavaScript`.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement; choose a non-OSM-public tile provider via env var `NEXT_PUBLIC_TILE_URL`. **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit `feat: world map, tracking and resources panel`.

### Task 8: Claim and attended rules

**Files:**
- Create: `supabase/migrations/0004_claim_attended.sql`, `supabase/tests/claim_attended.test.sql`

**Interfaces:**
- Produces: SQL `claim_blip(p_blip_id uuid) returns void` and `mark_attended(p_blip_id uuid, p_note text default null) returns void`, both `security definer`, both raising an error unless the caller is a signed-in helper (the verified-only check is deferred; a status check can be added here later). `claim_blip` inserts a `blip_responses` row (idempotent) and moves `open` to `responding`. `mark_attended` is idempotent: the first call sets `attended`, `attended_by`, `attended_at`; later calls change nothing and do not error.

- [ ] **Step 1: Failing pgTAP tests:** `anon cannot call either`; `a signed-in helper can claim`; `verified helper claim moves open to responding`; `claiming twice leaves one response row`; `second mark_attended keeps the first attended_by`; `mark_attended on an open (unclaimed) blip works`.
- [ ] **Step 2:** `supabase test db`. Expected: FAIL. **Step 3:** Implement with a row lock (`select ... for update`). **Step 4:** Expected: PASS.
- [ ] **Step 5:** Commit `feat: claim and attended functions`.

### Task 9: Helper app, signup and profile

**Files:**
- Create: `apps/mobile/app/(auth)/signup.tsx`, `apps/mobile/app/(helper)/profile.tsx`, `apps/mobile/__tests__/signup.test.tsx`

**Interfaces:**
- Consumes: Supabase Auth, `helpers` table.
- Produces: signup form for type, name, phone, services, hours, base location (map pick or GPS); after signup the helper goes straight to the inbox (verification gate deferred).

- [ ] **Step 1: Failing jest-expo tests:** `signup requires a base location`; `submitting creates a helpers row and opens the inbox`.
- [ ] **Step 2:** `pnpm --filter mobile test`. Expected: FAIL. **Step 3:** Implement. **Step 4:** Expected: PASS.
- [ ] **Step 5:** Commit `feat: helper signup and profile`.

### Task 10: Helper app, push, inbox and actions

**Files:**
- Create: `apps/mobile/app/(helper)/inbox.tsx`, `apps/mobile/app/blip/[id].tsx`, `apps/mobile/lib/push.ts`, tests

**Interfaces:**
- Consumes: `claim_blip`, `mark_attended`, `push_tokens`.
- Produces: `registerForPush(helperId: string): Promise<void>` (stores the Expo token); inbox of open blips within 3 km of the base location; blip detail with photos, map, "I'm on it" and "Attended" (with optional note).

- [ ] **Step 1: Failing tests:** `registerForPush stores the token once, even if called twice`; `inbox lists only blips within 3 km of base`; `I'm on it calls claim_blip and shows responding`; `Attended calls mark_attended and removes the blip from the inbox`; `tapping a push notification opens that blip`; `an RPC error shows a message and keeps the button usable`.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Expected: PASS.
- [ ] **Step 5:** Commit `feat: helper inbox and push`.

### Task 11: Admin page

**Files:**
- Create: `apps/web/app/admin/{layout,helpers,blips,directory}/page.tsx`, `supabase/migrations/0005_stale.sql`, `supabase/tests/stale.test.sql`, `apps/web/e2e/admin.spec.ts`

**Interfaces:**
- Produces: SQL `flag_stale_blips() returns int` (sets `flagged_stale` on blips not attended and older than `STALE_AFTER_HOURS` with no response, scheduled hourly with pg_cron); admin routes require the admin claim; a settings form to edit `alert_radius_m` and `duplicate_radius_m` (helper verify and reject deferred); blip moderation (remove, view flagged, view `admin_alerts`); directory CSV import into `resources` (columns `type,name,phone,address,lat,lng`).

- [ ] **Step 1: Failing tests:** SQL: `blip at 47h is not flagged`; `blip at 49h is flagged`; `responded blip is not flagged`; `attended blip is never flagged`. Playwright: `non-admin is redirected from /admin`; `admin changes the alert radius setting and matching uses the new value`; `admin removes a spam blip and it leaves the public map`; `CSV import adds valid rows and reports invalid rows without importing them`.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Expected: PASS.
- [ ] **Step 5:** Commit `feat: admin verification, moderation and directory import`.

### Task 12: Admin analytics

**Files:**
- Create: `supabase/migrations/0006_analytics.sql`, `apps/web/app/admin/analytics/page.tsx`, tests

**Interfaces:**
- Produces: admin-only SQL views `analytics_blips_per_day`, `analytics_response_time` (median minutes from creation to first response, and to attended), `analytics_attended_rate`, `analytics_no_helper_blips`, `analytics_helpers_by_type_area`; page rendering each as a chart or table.

- [ ] **Step 1: Failing tests:** `non-admin cannot select the views`; `median response time is correct for a fixed fixture`; `attended rate is 0 with no blips (no divide-by-zero)`; page renders each section with fixture data and shows an empty state with none.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Expected: PASS.
- [ ] **Step 5:** Commit `feat: admin analytics`.

### Task 13: Deployment and release checklist

**Files:**
- Create: `docs/deploy.md`, `.github/workflows/ci.yml`

**Interfaces:**
- Produces: CI running every test suite; documented steps for Supabase project, web hosting over HTTPS, Turnstile keys, tile provider key, Expo EAS builds, Apple and Google developer accounts and store submission.

- [ ] **Step 1:** Write CI that runs shared, pgTAP, function, web e2e and mobile tests. **Step 2:** Push a branch and confirm CI is green. **Step 3:** Write `docs/deploy.md` and walk through it once on a fresh Supabase project. **Step 4:** Commit `chore: CI and deployment guide`.

---

## Self-Review

- **Spec coverage:** reporter flow (6, 3), world map and tracking (7), nearest resources and cold start (5, 7), alerts within 3 km and admin fallback (4), claim and attended (8, 10), verification (8, 11), stale flag (11), analytics (12), abuse and privacy (2, 3), helper app (9, 10), admin (11, 12), deployment and store constraints (13).
- **Type consistency:** `helpers_within`, `nearest_resources`, `claim_blip`, `mark_attended`, `flag_stale_blips`, `createBlipInputSchema` and `ALERT_RADIUS_M` are named identically wherever used.
- **Proportion:** tasks list signatures, test names and values, with no function bodies.
