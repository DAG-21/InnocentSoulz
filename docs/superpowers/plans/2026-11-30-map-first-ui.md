# Map-first UI and richer reports Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the text home page with a full-screen map (blips, resources, live volunteers), a bottom-right "New report" button that opens a short report form in a modal, plus the data, edge-function and helper-app changes behind it.

**Architecture:** Extend the existing Supabase schema with one migration (new blip fields, `lost` kind, live helper locations, claim-gated contact RPC), extend `create-blip`/`notify-helpers`/`track-blip` for the new fields, rebuild the Next.js home page around `WorldMap` plus a `ReportModal`, and add a foreground "share live location" switch and claimed-contact display to the Expo helper app.

**Tech Stack:** unchanged (Next.js App Router, MapLibre GL, Supabase Postgres/PostGIS, Deno edge functions, Expo + Expo Router, vitest/jest/pgTAP/Playwright).

**Spec:** `docs/superpowers/specs/2026-11-30-map-first-ui-design.md` (extends `2026-11-28-innocentsoulz-design.md`).

## Global Constraints

- Camera and location mandatory for reporting. No gallery upload, no manual pin drop. One tap on submit creates the blip.
- Alert radius (3000 m) and duplicate radius (50 m) come from `settings`, never constants.
- Reporter `contact_phone`, `reporter_name` and tracking hashes are never in any public view or anon-readable table. The only non-admin read path is the claim-gated RPC below.
- `kind` `lost` never triggers helper push alerts and is never merged into another blip.
- Live volunteers: opt-in, off by default, foreground only (about 60 s interval), shown only if updated within 15 minutes, labelled by type only (no name, no id), removed immediately on stop or sign-out.
- Helper alerts still use the fixed base location. Helper verification stays deferred.
- Migrations are new files (next number after 0013), never edit applied ones. Every security-definer function pins `search_path`, revokes execute from `public, anon`, and grants only what it needs.
- Preserve each file's existing line endings; do not rewrite whole files.
- Layout must work at phone width (no horizontal scroll, 16px gutters) and on desktop; the modal is keyboard accessible (focus trap, Esc closes, focus returns to the button).
- Remote hosted steps are labelled UNVERIFIED unless actually run.

## Review Focus

- A reporter who submits with only some fields (no name, no phone, no landmark) still succeeds.
- A `lost` report appears on the map, raises an admin alert, and sends zero pushes.
- A helper who has not claimed a blip cannot read its phone or name; anon cannot read them at all.
- A volunteer whose last update is older than 15 minutes, or who toggled sharing off, is absent from the map data.
- Map still renders blips and resources when tile loading fails or location is denied (falls back to Mumbai).
- The modal does not lose typed input or captured photos if the map polls or re-renders behind it.

---

### Task 1: Database migration and shared types

**Files:**
- Create: `supabase/migrations/0014_map_first_reports.sql`
- Modify: `packages/shared/src/types.ts`, `packages/shared/src/schemas.ts`, `packages/shared/src/constants.ts`
- Test: `supabase/tests/map_first.test.sql` (pgTAP), `packages/shared/src/schemas.test.ts` (extend if present)

**Interfaces:**
- Produces (shared): `NEED_TYPES` gains `'lost'`; `ANIMAL_TYPES = ['dog','cat','cow','bird','other']`; `CONDITIONS = ['conscious','can_move','aggressive_or_scared']`; `LIVE_HELPER_TTL_MINUTES = 15`; `createBlipInputSchema` gains optional `urgent: boolean`, `animalCount: int 1..99` (default 1), `condition: string[]` (subset of `CONDITIONS`), `landmark: string max 200`, `reporterName: string max 80`, `stillThere: boolean`, `canStay: boolean`; `description` max 1000 unchanged.
- Produces (DB): `blips` columns `urgent boolean not null default false`, `animal_count int not null default 1`, `condition text[] not null default '{}'`, `landmark text`, `reporter_name text`, `still_there boolean`, `can_stay boolean`; `need` check now allows `'lost'`; `public_blips` view re-created exposing `urgent, animal_count, condition, landmark` (still hides attended; still no phone/name/hashes); table `helper_live_locations(helper_id uuid pk references helpers on delete cascade, location geography(Point,4326) not null, updated_at timestamptz not null default now())` with RLS enabled and no direct grants; RPCs `share_live_location(p_lat float8, p_lng float8) returns void` and `stop_sharing_location() returns void` (authenticated, caller must be a helper, `current_helper_id()`); view `public_live_helpers(type text, lat float8, lng float8, updated_at timestamptz)` selecting only rows with `updated_at > now() - interval '15 minutes'` and helper `status = 'verified'`, granted to anon and authenticated; RPC `blip_contact(p_blip_id uuid) returns table(contact_phone text, reporter_name text)` returning a row only if the caller has a `blip_responses` row for that blip (else zero rows); `blips_in_my_area` and `admin_list_blips` return the new non-sensitive fields (admin list also `reporter_name`).

- [ ] **Step 1: Write failing pgTAP tests** in `supabase/tests/map_first.test.sql`: (a) `need='lost'` insert succeeds, `need='bogus'` fails; (b) `public_blips` has `landmark`/`urgent`/`animal_count`/`condition` and has no `contact_phone`/`reporter_name` column; (c) anon `select` on `blips` and `helper_live_locations` is denied; (d) `share_live_location` as a helper makes a row visible in `public_live_helpers` with type and coordinates only; (e) a row with `updated_at` 20 minutes old is not in the view; (f) `stop_sharing_location` removes it; (g) `share_live_location` by a non-helper user errors; (h) `blip_contact` returns the phone and name for a helper with a `blip_responses` row, zero rows for another helper and for anon.
- [ ] **Step 2: Run** `npx supabase db reset && npx supabase test db` — new file FAILS.
- [ ] **Step 3: Write migration 0014** to satisfy the interface above (drop and recreate the check constraint on `blips.need`; re-create `public_blips`; extend `blips_in_my_area` and `admin_list_blips` return types, which means drop and recreate them with identical grants).
- [ ] **Step 4: Extend shared types and schema** and add zod tests: defaults (`animalCount` 1), rejects unknown condition, rejects `animalCount` 0, accepts a minimal payload with none of the new fields.
- [ ] **Step 5: Run** `supabase db reset && supabase test db`, `pnpm --filter shared test`, `pnpm functions:vendor` (vendored copy must match; `functions:vendor:check` passes). Commit.

---

### Task 2: Edge functions for the new fields and the lost kind

**Files:**
- Modify: `supabase/functions/create-blip/handler.ts`, `supabase/functions/notify-helpers/handler.ts`, `supabase/functions/track-blip/handler.ts` (only if it returns need labels), their tests, `supabase/functions/_vendor/shared` (regenerate via `pnpm functions:vendor`)
- Test: `supabase/functions/create-blip/index.test.ts`, `supabase/functions/notify-helpers/*.test.ts`

**Interfaces:**
- Consumes: Task 1 schema and columns.
- Produces: `create-blip` persists `urgent, animal_count, condition, landmark, reporter_name, still_there, can_stay`; merge only when `need` is not `lost` and the existing blip is not `lost`; on merge a new `urgent=true` upgrades the existing blip's `urgent`; for `need = 'lost'` it does NOT call notify-helpers and instead inserts an `admin_alerts` row with `kind = 'lost_animal_report'` (idempotent per blip); `notify-helpers` push title/body mention urgency (`URGENT` prefix when `urgent`) and the landmark when present, payload still contains no phone or name.

- [ ] **Step 1: Write failing tests**: minimal payload still creates a blip; full new payload persists every field; `lost` creates blip, zero scheduler/notify calls, one `lost_animal_report` admin alert; two `lost` reports at the same spot do NOT merge; an urgent duplicate upgrades an existing non-urgent blip; push body contains `URGENT` and landmark for an urgent blip and never the phone or name.
- [ ] **Step 2: Run** `pnpm --filter functions test` (after `supabase db reset`) — FAIL.
- [ ] **Step 3: Implement** `create-blip` handler changes and `notify-helpers` copy. Extend the multipart `payload` parsing only through the shared schema (no ad hoc fields).
- [ ] **Step 4: Run** functions tests (all green), `pnpm functions:vendor:check`, the real-runtime notify smoke (`pnpm functions:serve` then `pnpm --filter functions smoke`). Commit.

---

### Task 3: Map-first home page (map layers, legend, marker cards)

**Files:**
- Create: `apps/web/components/MapScreen.tsx` (full-screen shell), `apps/web/components/MapLegend.tsx`, `apps/web/lib/resources.ts` (fetch + normalise `resources` and `public_live_helpers`), `apps/web/lib/resources.test.ts`
- Modify: `apps/web/app/page.tsx`, `apps/web/app/layout.tsx` and `apps/web/app/globals.css` (full-viewport home, header minimal), `apps/web/components/WorldMap.tsx` (accept resource and live-helper layers, new blip fields), `apps/web/lib/map.ts` (`MapBlip` gains `urgent`, `animalCount`, `condition`, `landmark`, `need` including `lost`), `apps/web/lib/blipPoller.ts` (add a second poller usage for live helpers only if needed)
- Test: `apps/web/lib/resources.test.ts`, `apps/web/lib/map.test.ts`, Playwright `apps/web/e2e/map.spec.ts` (update)

**Interfaces:**
- Consumes: `public_blips`, `resources`, `public_live_helpers` (anon read).
- Produces: `MapResource { id, type, name, phone?, address?, lat, lng }`, `LiveHelper { type, lat, lng, updatedAt }`, `fetchResources(): Promise<MapResource[]>`, `fetchLiveHelpers(): Promise<LiveHelper[]>`; `<MapScreen />` renders the full-viewport map with: blip markers (urgent styled distinctly, `lost` distinct from injured), resource markers by type (hospital, clinic, ngo, ambulance), live volunteer markers; tapping any marker opens a small card (blip: kind, animal, urgent, landmark, age, photos, status; resource: name, address, Call and Directions links; volunteer: "Volunteer, sharing location now"); a legend toggle that lets the user hide each layer; resources fetched once on load, live helpers polled every 30 s, blips polled every 10 s (existing); the `New report` button slot is rendered by Task 4.

- [ ] **Step 1: Write failing unit tests**: `fetchResources` drops rows with null location and maps types; `fetchLiveHelpers` returns only type and coordinates (no id field in the normalised object); `toBlip` maps the new fields and tolerates nulls.
- [ ] **Step 2: Run** `pnpm --filter web test` — FAIL.
- [ ] **Step 3: Implement** the layers and screen. Home page is the map only (plus minimal brand header). Keep DOM markers (keeps blips visible if tiles fail). Marker buttons keep accessible names; legend is keyboard operable.
- [ ] **Step 4: Update Playwright map spec** against the local stack: seed one resource and one live helper (service role, cleaned up after) and assert both marker types appear, a lost blip renders distinctly, and the page has no horizontal scroll at 390 px width and at 1280 px.
- [ ] **Step 5: Run** web unit tests, tsc, the map e2e spec (after `supabase db reset`). Commit.

---

### Task 4: New report modal

**Files:**
- Create: `apps/web/components/ReportModal.tsx` (dialog shell, focus trap, Esc), `apps/web/components/NewReportButton.tsx`
- Modify: `apps/web/components/ReportForm.tsx` (fields, layout for modal), `apps/web/lib/payload.ts` (build the new fields), `apps/web/app/report/page.tsx` (redirect to `/?report=1`), `apps/web/components/MapScreen.tsx` (mount the button and modal; `?report=1` opens it), `apps/web/lib/tracking.ts` copy for `lost`
- Test: `apps/web/lib/payload.test.ts`, `apps/web/e2e/report.spec.ts` (update), `apps/web/e2e/modal.spec.ts` (new)

**Interfaces:**
- Consumes: Task 1 schema/types, Task 2 `create-blip` contract, Task 3 `MapScreen`.
- Produces: fixed bottom-right `New report` button; modal card containing, in order: kind buttons (injured, sick, trapped, abandoned, lost, other), animal buttons, urgent toggle, animal count stepper (1..99), condition checkboxes, description, landmark, location capture status with a small pin preview, animal photo capture and surroundings photo capture (camera only, existing capture components), optional name, optional phone with the copy "Only InnocentSoulz staff and a helper who responds can see this", still-there and can-stay optional toggles, Turnstile, one Send button. Success state shows the tracking link and `NearestResources`; for `lost` it says no helpers are alerted and staff were notified. State survives map re-renders (form state lives in the modal, not the map).

- [ ] **Step 1: Write failing tests**: payload builder includes new fields and omits empty optionals; minimal valid form (kind, animal, location, two photos) builds a valid payload; `lost` kind disables the urgent toggle; Playwright modal spec: button visible bottom-right at 390 px and 1280 px, opens a dialog with `role="dialog"`, Esc closes and focus returns to the button, Tab stays inside, typing then waiting 12 s (a poll) keeps the typed text and photos, submit with only required fields succeeds and shows tracking link, a `lost` submit creates a blip and an admin alert row and shows the no-alert copy.
- [ ] **Step 2: Run** web tests and the new e2e — FAIL.
- [ ] **Step 3: Implement** modal, form changes and redirect. Keep camera and location mandatory and the double-tap guard.
- [ ] **Step 4: Run** unit tests, tsc, report and modal e2e (after `supabase db reset`), and the existing admin/analytics e2e specs to confirm nothing regressed. Commit.

---

### Task 5: Admin display and helper app

**Files:**
- Modify: `apps/web/app/admin/blips/*` (show `kind`, urgent, count, condition, landmark, reporter name and phone; `lost_animal_report` alert label in `apps/web/app/admin/alerts/*`), `apps/mobile/lib/blips.ts` (select new fields, `getBlipContact(blipId)` calling `blip_contact`), `apps/mobile/lib/location.ts` (add `startLiveSharing`/`stopLiveSharing`), `apps/mobile/app/(helper)/profile.tsx` or settings screen (the switch), `apps/mobile/app/blip/[id].tsx` (new fields, contact after claim), `apps/mobile/lib/app-context.tsx` (stop sharing on sign-out), `apps/mobile/lib/labels.ts`
- Test: `apps/mobile/__tests__/*` (jest), `apps/mobile` DB-backed integration test file for `blip_contact` and live sharing, web unit/e2e for admin labels

**Interfaces:**
- Consumes: Task 1 RPCs (`share_live_location`, `stop_sharing_location`, `blip_contact`).
- Produces: `startLiveSharing(): Promise<{ ok: true } | { ok: false; reason: 'permission_denied' | 'not_helper' }>` (requests foreground permission, sends position immediately then every 60 s while the app is active, pauses when the app backgrounds), `stopLiveSharing(): Promise<void>` (clears the timer and calls `stop_sharing_location`); the switch defaults off and its state is not persisted across launches unless the user turns it on again (privacy default); sign-out calls `stopLiveSharing()` before clearing the session; `getBlipContact(blipId)` returns `{ phone?: string; name?: string } | null`; the blip detail shows urgent/landmark/condition/count always and the reporter phone with a tap-to-call link and name only after the helper has claimed the blip.

- [ ] **Step 1: Write failing tests**: integration (against local stack) helper A claims a blip and `getBlipContact` returns phone and name, helper B (no claim) gets null, anon gets nothing; `startLiveSharing` makes a `public_live_helpers` row, `stopLiveSharing` removes it; jest: the switch calls start/stop, sign-out stops sharing, a denied permission leaves the switch off with an explanation, a timer tick sends a position (fake timers), backgrounding pauses ticks; admin page renders `lost` blips and the `lost_animal_report` label.
- [ ] **Step 2: Run** mobile jest and the integration tests (after `supabase db reset`) — FAIL.
- [ ] **Step 3: Implement** the helper app and admin changes.
- [ ] **Step 4: Run** mobile jest, tsc, integration tests, web admin e2e. Commit.

---

### Task 6: Release checks, docs and hosted rollout

**Files:**
- Modify: `docs/deploy.md` (live location, lost kind, claim-gated phone, new migration, fix the helper-removal SQL step that fails in the SQL editor by giving the delete-user path and a trigger-safe SQL alternative), `README.md`, `scripts/ci-local.sh` and `.github/workflows/ci.yml` only if new suites need a step
- Test: `bash scripts/ci-local.sh` end to end

**Interfaces:**
- Consumes: everything above.
- Produces: docs consistent with behavior; a passing full local run.

- [ ] **Step 1: Update docs** as above. Remote steps stay labelled UNVERIFIED.
- [ ] **Step 2: Run** `bash scripts/ci-local.sh` end to end (exit 0, all steps). If memory is short, run it in two halves and report both.
- [ ] **Step 3: Commit.** Applying migration 0014 and redeploying `create-blip`, `notify-helpers`, `track-blip` to the hosted project is done by the controller after review, not by this task.
