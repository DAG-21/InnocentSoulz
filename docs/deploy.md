# Deployment guide

How to take InnocentSoulz from this repository to a live Supabase project, a hosted web app and store builds of the
helper app. Written from the code as of migration `0016` (map-first UI).

**Verification status.** The development environment had no Git remote, no hosted Supabase project, no web host and no
Expo, Apple or Google account. So:

- **VERIFIED locally** (marked `[verified locally]`): everything the CI runs, on a local Supabase stack
  (`bash scripts/ci-local.sh`): all 16 migrations apply on a fresh `supabase db reset`, pgTAP, every node suite,
  `pnpm functions:vendor:check`, the production `next build`, Playwright e2e against `functions:serve` + `next dev`,
  `expo export --platform android`.
- **UNVERIFIED** (marked `[UNVERIFIED]`): every step that needs a real remote account or device: `supabase link` and
  `db push`, deploying the functions, the hosted Auth settings, hosting the web app, EAS builds, push delivery, store
  submission, and the GitHub Actions workflow itself (`.github/workflows/ci.yml` was written to mirror the local script
  and its YAML was parsed, but it has never run on GitHub). Walk this guide once on a throwaway project and fix what it
  gets wrong before relying on it.

## 1. Prerequisites, accounts and order of operations

| Need | For | Cost |
| --- | --- | --- |
| Supabase project | Postgres, Auth, Storage, Edge Functions | free tier works to start |
| Web host with HTTPS (any Node 22 host: Vercel, Netlify, a VPS) | the Next.js app. Camera and geolocation work only on HTTPS | varies |
| Cloudflare account, Turnstile widget | CAPTCHA on report submission (site key + secret key) | free |
| Map style provider decision | default is OpenFreeMap (no key, free). Choose a paid provider only if you need an SLA | free by default |
| Expo account + EAS | cloud builds, push token project id | free tier |
| Apple Developer Program | iOS build, TestFlight, App Store, APNs key | about USD 99 per year |
| Google Play Console | Android release | about USD 25 once |
| Node 22, pnpm 12.x (`packageManager` is `pnpm@12.23.0`), Docker | local work, CI | |

Order that avoids rework:

1. Create the Supabase project; note the project ref, URL, anon key, service-role key, DB password.
2. Create the Turnstile widget for your real web domain (you need the domain decided first).
3. Apply migrations and configure Auth and storage (section 2).
4. Set function secrets and deploy the three functions (section 3). `ALLOWED_ORIGIN` must be the real web origin.
5. Build and host the web app with the build-time variables (section 4); then create the first admin.
6. Set up EAS, push credentials, build and test the helper app on real devices (section 5), then submit.
7. Work through the pre-launch checklist (section 7).

## 2. Supabase project

### Migrations `[UNVERIFIED remotely; verified locally]`

    npx supabase login
    npx supabase link --project-ref <ref>
    npx supabase db push

`supabase db push` applies `supabase/migrations/0001` to `0016` in order and skips ones already applied, so on an
existing project it applies only the new ones. Locally, `npx supabase db reset` applies the same files to a clean
database; this was run and all 16 apply `[verified locally]`. `supabase/seed.sql` does not exist
(config references it but it is optional). Nothing is seeded except the `settings` rows (below) and the `blip-photos`
bucket; load clinics and NGOs through the admin console (section 4).

What the migrations create: tables (`blips`, `blip_photos`, `helpers`, `push_tokens`, `resources`, `admin_alerts`,
`settings`, `rate_limits`, ...), row level security, the RPCs the apps call (`helpers_within`, `nearest_resources`,
`claim_blip`, `mark_attended`, `blips_in_my_area`, `register_push_token`, the `admin_*` and `analytics_*` functions),
the `public_blips` view, the `blip-photos` bucket and the admin helpers `flag_stale_blips()` and `purge_rate_limits()`.
Two rows in `settings`: `alert_radius_m` = 3000 and `duplicate_radius_m` = 50.

#### Migrations 0014 to 0016 (map-first UI)

Apply with `npx supabase db push` `[UNVERIFIED remotely; verified locally]`. Back up first (section 6) if the project holds
real data. Redeploy the functions afterwards (section 3): `create-blip` and `notify-helpers` changed (new report
fields, the `lost` kind), and redeploy `track-blip` too. `supabase/config.jsonc` keeps its `functions` `import_map`
entries (section 3).

- **0014_map_first_reports.sql**: `blips.need` now also allows `lost`; new blip columns `urgent`, `animal_count`,
  `condition`, `landmark`, `reporter_name`, `still_there`, `can_stay`; the `public_blips` view and the
  `blips_in_my_area` / `admin_list_blips` RPCs return the new non-sensitive fields (`reporter_name` and the phone
  stay out of the public view and the helper list); new table `helper_live_locations` (RLS on, no direct grants),
  RPCs `share_live_location(lat, lng)` and `stop_sharing_location()`, the view `public_live_helpers`; and the RPC
  `blip_contact(blip_id)`.
- **0015_lost_animal_alert_once.sql**: a unique index so each blip raises at most one `lost_animal_report` admin alert.
- **0016_public_resources.sql**: the anon-readable view `public_resources` (clinics, NGOs, ... as lat/lng) used by the
  map.
- **0017_final_review_fixes.sql**: `blip_contact` now also returns `still_there` and `can_stay` and applies the
  proximity and 24 hour attended gates described below; `admin_list_blips` returns `still_there` and `can_stay`;
  `public_live_helpers.updated_at` is rounded down to the minute; `flag_stale_blips` and the attended-rate and
  response-time analytics skip `lost` reports (a lost report never alerts anyone, so it would only skew them); a new
  `purge_live_locations()` deletes live-location rows older than 15 minutes, scheduled every 10 minutes with pg_cron
  (like the other jobs it is only scheduled where pg_cron is available; re-run the `cron.schedule` call after
  enabling the extension).

**Live volunteer location.** A helper can switch on "share my live location" in the helper app. It is opt-in, off by
default, and works in the foreground only: the app sends a position while it is open with the switch on, and stops when
the switch is turned off or sign-out happens (if the app is closed or backgrounded, the volunteer disappears from the
map within 15 minutes). A position older than 15 minutes
(`LIVE_HELPER_TTL_MINUTES` in `packages/shared`, and the `interval '15 minutes'` in `public_live_helpers`) is no longer
shown. **Privacy:** while a helper shares, their exact position (lat/lng, helper type and last-update time; no name, id
or phone) is readable by anyone, including anonymous visitors, through `public_live_helpers` and shown on the public
map. Because anyone can read the view, positions can be recorded and a pattern of movement built from them. Say this
plainly in the store privacy answers and the privacy policy. Only helpers with `status = 'verified'` appear (every
helper is verified by default, see limitation 1).

**Lost animals.** The report modal has a "lost" kind (a pet someone has lost). `create-blip` never merges a lost report
into another blip and never merges one into it, and **no helper is alerted** for it. Instead an admin alert of kind
`lost_animal_report` is raised (once per blip), shown in `/admin/alerts`; an admin decides what to do (for example phone
the reporter or a nearby NGO from the blip details page).

**Reporter phone is claim-gated.** A reporter's phone number and name are not in `public_blips` or in the helper's
`blips_in_my_area`. A helper gets them only through `blip_contact(blip_id)`, which returns a row only after that helper
has claimed the blip ("I'm on it", which creates a `blip_responses` row), whose saved base location is within
`settings.alert_radius_m` of the blip, and (if the blip is attended) only for 24 hours after it was attended. Anon
callers, helpers who have not claimed, helpers outside the radius and everyone after that window get nothing. The same
call returns the reporter's `still_there` and `can_stay` answers (shown on the admin blips page and, after claiming,
in the helper app). **Limitation:** with open sign-up and deferred verification (limitation 1) a bad actor can still
sign up and set a base location anywhere, so this gate only limits the blast radius per account (one account reaches
the phones of blips near its chosen base, not every open blip). It is not a substitute for helper verification.

**What changed on the web.** The home page is now map-first: the public map fills the screen with the blip,
clinic/NGO and live-helper layers, and reporting happens in a modal opened from a report button. `/report` now just
redirects to `/?report=1`, which opens the modal, so old links keep working. `/track/<token>` and `/admin` keep their
URLs.

### pg_cron

Migration `0010_admin.sql` schedules two jobs only when the `pg_cron` extension is available in the database:

- `flag-stale-blips`, hourly (`0 * * * *`): `select public.flag_stale_blips()`
- `purge-rate-limits`, daily 03:17 UTC: `select public.purge_rate_limits()`

If pg_cron is not available when the migration runs, it logs a notice and still applies, but nothing is scheduled. Then
stale flagging never happens and `rate_limits` grows without bound. On hosted Supabase, enable pg_cron under Database >
Extensions and run in the SQL editor:

    select cron.schedule('flag-stale-blips', '0 * * * *', 'select public.flag_stale_blips()');
    select cron.schedule('purge-rate-limits', '17 3 * * *', 'select public.purge_rate_limits()');

Check with `select jobname, schedule from cron.job;` `[UNVERIFIED]` (pg_cron is not part of the local stack tests).

### Storage

Bucket `blip-photos` is created by migration `0001` as **public read**. There are no client write policies: only the
`create-blip` function (service role) uploads, and the web admin's remove-blip action (service role, server-side)
deletes. Check in the dashboard that the bucket exists and is public, and that no extra policies were added.

### Auth settings to change for production `[UNVERIFIED]`

Local defaults (`supabase/config.jsonc`) are not production settings. In the hosted dashboard (Authentication):

- **Email confirmation.** Locally `enable_confirmations` is `false`. Decide for production. If you turn it on, the
  helper app handles it: after sign-up with no session it shows "Check your email and confirm your account, then sign in",
  and the helper profile is completed after the first sign-in (`apps/mobile/lib/helpers.ts`). Configure SMTP (the
  built-in sender is rate limited and not for production) and the site URL / redirect URLs.
- **JWT expiry.** Set it short (3600 s is the local default). A revoked admin's JWT keeps passing RLS until it expires.
- **Rate limits and CAPTCHA.** The admin login at `/admin/login` is plain email+password with no throttling in the app.
  Enable Supabase Auth CAPTCHA (it can use Turnstile) and/or tighten the Auth rate limits.
- **Open sign-up.** Sign-up is open (`enable_signup = true`). Currently any signed-up user can insert their own
  `helpers` row and so become an alerted helper. This is an accepted v1 deferral (section 7). Disabling sign-up would
  also stop legitimate helpers from registering in the app, so it needs an invite flow first.
- Password minimum length (6 locally) and leaked-password protection: raise as you see fit.
- Admins are users with `app_metadata.role = 'admin'`; create them with the script in section 4, never via sign-up.

Realtime is not required (the web map polls every 10 s).

## 3. Edge functions

Three functions in `supabase/functions`. `shared` code is copied into `supabase/functions/_vendor/shared` (git-ignored)
because the CLI only bundles that folder. `pnpm functions:serve` and `pnpm functions:deploy` run `pnpm functions:vendor`
first; `pnpm functions:vendor:check` fails if the copy is stale `[verified locally]`.

### Secrets

What each function reads (from the code):

| Function | Reads | Notes |
| --- | --- | --- |
| `create-blip` | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_URL` (provided by the platform), `IP_HASH_SALT` (required), `TURNSTILE_SECRET_KEY` (read on each request), `ALLOWED_ORIGIN` (optional) | calls `notify-helpers` with the service role key |
| `track-blip` | `SUPABASE_DB_URL`, `IP_HASH_SALT`, `ALLOWED_ORIGIN` (optional), `TRACK_PROXY_SECRET` (optional but recommended, see below) | read-only; the tracking page calls it from the web server |
| `notify-helpers` | `SUPABASE_DB_URL`, `SUPABASE_SERVICE_ROLE_KEY` | no other secrets; talks to the Expo push API |

`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_DB_URL` are provided by the platform; do not set them.
Set the rest:

    npx supabase secrets set --project-ref <ref> \
      IP_HASH_SALT="$(openssl rand -hex 32)" \
      TURNSTILE_SECRET_KEY="<real Turnstile secret>" \
      ALLOWED_ORIGIN="https://your-web-origin.example"

`ALLOWED_ORIGIN` must be the exact web origin (scheme + host, no trailing slash). **If it is unset the code falls back
to `*`**, which lets any website call the functions from a browser. Always set it in production. Keep `IP_HASH_SALT`
stable (it hashes reporter IPs for rate limiting and tracking); rotating it resets rate-limit buckets.
Local values live in `supabase/functions/.env.local` (copy `.env.example`; git-ignored).

### Deploy `[UNVERIFIED]`

    pnpm functions:deploy create-blip --no-verify-jwt
    pnpm functions:deploy track-blip --no-verify-jwt
    pnpm functions:deploy notify-helpers

(`pnpm functions:deploy` runs `supabase functions deploy` after vendoring; extra arguments are passed through.)

`supabase/config.jsonc` maps each function to `functions/deno.json` (`import_map`). Without it the hosted bundler fails with `Relative import path "postgres" not prefixed...` `[verified against the hosted project]`. Docker is not required for this deploy path.

- `create-blip` and `track-blip` are public endpoints called from browsers with no Supabase session, so they need
  `--no-verify-jwt`. `create-blip` protects itself with Turnstile and a per-IP rate limit (10 requests per hour).
- `notify-helpers` must **not** be public. Its handler rejects any request whose `Authorization: Bearer` is not exactly
  the service role key (401), and only `create-blip` calls it. Deploy it without `--no-verify-jwt`, so the platform's
  JWT check is a first layer and the handler's key check is the second. Caveat: the JWT check works with the classic
  JWT-style service key. If your project uses the newer non-JWT secret API keys, the gateway check may reject the
  call; in that case deploy with `--no-verify-jwt` and rely on the handler's check (it compares the exact key).
  Test the real behaviour with the smoke test below.

### Smoke tests against the deployed project `[UNVERIFIED]`

The smoke test (`supabase/functions/smoke/notify-helpers.smoke.ts`) targets `SUPABASE_URL` (default local) with
`SUPABASE_SERVICE_ROLE_KEY`, so it can be pointed at the hosted project. It inserts and deletes its own rows; use a
staging project, not production data:

    SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=<key> pnpm --filter functions smoke

Locally it runs under the real edge runtime `[verified locally]` (`pnpm functions:serve`, then the same command).
Also check by hand: a request to `.../functions/v1/notify-helpers` with no key returns 401/403; submitting a report on
the live site creates a blip and a photo in the `blip-photos` bucket; `/track/<token>` shows it.

## 4. Web app (`apps/web`)

### Environment

| Variable | When | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_FUNCTIONS_URL` | **build time**, required | `https://<ref>.supabase.co/functions/v1` |
| `NEXT_PUBLIC_SUPABASE_URL` | build time, required | `https://<ref>.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | build time, required | the anon (public) key |
| `NEXT_PUBLIC_TURNSTILE_SITEKEY` | build time, required | the **real** site key. Production builds never fall back to the test key (fail closed) |
| `NEXT_PUBLIC_MAP_STYLE_URL` | optional | default `https://tiles.openfreemap.org/styles/liberty` (free, no key). Keep the OpenFreeMap/OpenStreetMap attribution visible (the map shows it). Never use the public openstreetmap.org tile server |
| `TRACK_PROXY_SECRET` | runtime, server only | same value as the `track-blip` function secret of that name. Lets the tracking page forward the reporter's IP so each reporter has their own rate-limit bucket. If unset on either side, all tracking pages share the web host's one 60/min bucket (and open pages refresh every 30 s), so set it in production. Generate with `openssl rand -hex 32` |
| `SUPABASE_SERVICE_ROLE_KEY` | runtime, server only | used only by the admin "remove blip" action to delete photo files. Never `NEXT_PUBLIC_`, never committed. Without it blip removal is refused |

`NEXT_PUBLIC_*` values are inlined into the bundle, so changing them means rebuilding. `next build` aborts listing any
of the four required ones that is missing. `[verified locally]`: the production build passes with the four set in the
environment, and also when they come only from `apps/web/.env.local` (both are steps in `scripts/ci-local.sh`).
`TURNSTILE_SECRET_KEY` is **not** read by the web app (it is a function secret).

Build and start: `pnpm --filter web build` then `pnpm --filter web start` (or the host's Next.js adapter) `[UNVERIFIED]`
for any particular host.

### HTTPS and headers

Serve only over HTTPS: browsers allow camera and geolocation (the reporter flow) only in secure contexts, and admin
session cookies are marked `Secure` when `NODE_ENV=production`, so admin login over plain HTTP will not keep a session.
`next.config.mjs` sets headers: `/admin/*` is `no-store`, `noindex`, `X-Frame-Options: DENY`,
`frame-ancestors 'none'`, `Referrer-Policy: no-referrer` (the middleware repeats them on redirects and action
responses); `/track/*` is `no-store`, `noindex`, `no-referrer` because the tracking token is a secret in the URL.
Add HSTS at your host or CDN. There is no other CSP.

### First admin

With the service-role key in your shell (not committed):

    SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=<key> \
      node apps/web/scripts/make-admin.mjs admin@example.com 'a-long-password'

Without a password an existing user is promoted unchanged, and a new user gets a random password printed once. Sign in
at `/admin/login`. Verified against the local stack by the e2e suite `[verified locally]`; remote `[UNVERIFIED]`.

### Seeding Mumbai clinics and NGOs

Sign in as admin, open `/admin/directory` and upload a CSV (up to 1000 rows and 256 KB). Header
`type,name,phone,address,lat,lng`; `phone` and `address` are optional columns (the header must still list `type`,
`name`, `lat`, `lng`). `type` is one of `volunteer, clinic, doctor, ambulance, ngo`. Invalid rows are reported by line
and skipped; rows with the same name and coordinates are skipped. Example:

    type,name,phone,address,lat,lng
    clinic,Example Animal Clinic,+912212345678,"12 Example Road, Andheri West, Mumbai",19.1364,72.8296
    ngo,Example Rescue Trust,+919800000000,"Bandra, Mumbai",19.0596,72.8295

(Names and numbers are placeholders; collect and verify the real list yourself.) Imported rows feed the "nearest
resources" shown to reporters.

## 5. Mobile helper app (`apps/mobile`)

Identifiers (`app.json`): name "InnocentSoulz Helper", slug `innocentsoulz-helper`, scheme `innocentsoulz`, iOS bundle
id and Android package `org.innocentsoulz.helper`, version `0.1.0`. Change the identifiers now if you do not own that
reverse-domain; they are permanent once published. Everything in this section is `[UNVERIFIED]` unless marked.

1. **EAS project.** `extra.eas.projectId` is the placeholder `REPLACE_WITH_REAL_EAS_PROJECT_ID`. Run `npx eas-cli login`
   and `npx eas-cli init` in `apps/mobile` and commit the real id. Push tokens cannot be fetched on a real device without
   it.
2. **Environment.** `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` are inlined at build time
   (`apps/mobile/.env.example`). For builds, set them as EAS environment variables / secrets for each build profile
   (`eas env:create` or the dashboard) to the hosted URL and anon key. Never put the service-role key in `EXPO_PUBLIC_*`.
   `eas.json` does not exist yet; `eas build:configure` creates it (a `production` profile at minimum).
3. **Push notifications.** The app uses Expo push tokens (`expo-notifications`, Expo push API from `notify-helpers`).
   Android: create a Firebase project, add the Android app with the package name, upload the FCM V1 service account
   key through `eas credentials` (and add `google-services.json` via `android.googleServicesFile` if the build asks for
   it). iOS: let EAS generate the push key / provisioning when you run the iOS build with your Apple account.
   The notification channel `default` is created on registration.
4. **Builds.** `eas build --platform android --profile production` (AAB for Play), `eas build --platform ios --profile
   production`. For internal testing first use a `preview` profile (APK / ad hoc).
5. **Cleartext and dev URLs.** The committed `.env.example` uses `http://127.0.0.1:55321` (local). An Android emulator
   needs `http://10.0.2.2:55321`; a physical phone needs your computer's LAN IP. Production must use the `https://`
   Supabase URL: do not enable cleartext traffic for release builds.
6. **Store submission.** `eas submit --platform ios` (App Store Connect app record, privacy answers, screenshots,
   review notes with a test helper login) and `eas submit --platform android` (Play Console app, data safety form,
   first upload may need to be manual). The app collects: email, name, phone, base location (GPS), push token.
   Review may require a privacy policy URL; none exists yet.
7. **Test on real devices BEFORE release.** Nothing in the helper app was ever run on a device (see section 7). At least:
   sign up and sign in; grant and deny location; save the base location; permission prompt and token registration;
   receive a push for a new blip, with the app in foreground, background and killed; tap opens `/blip/<id>`; Android
   channel; "I'm on it" and "Attended"; "Open in Maps"; sign out stops pushes; SecureStore session survives app restart.

`expo export --platform android` (bundling check) passes `[verified locally]`; it proves the JS bundles, not that the
app works.

## 6. Operations

- **Jobs:** `flag-stale-blips` hourly (flags blips older than 48 h that are not attended and have no responses;
  idempotent); `purge-rate-limits` daily (deletes `rate_limits` rows older than 2 days). Confirm they run
  (`select * from cron.job_run_details order by start_time desc limit 10;`).
- **Settings** (admin console > Settings, applied immediately, no redeploy): `alert_radius_m` (default 3000 m, allowed
  100 to 50000) is how far from a blip helpers are alerted; `duplicate_radius_m` (default 50 m, allowed 0 to 1000) is
  how close a new report of the same animal type to an existing open blip is merged as a duplicate.
- **Admin alerts** (`/admin/alerts`): "No helper in range" (a new blip had zero helpers within the alert radius) and
  "Helpers matched but none reached" (helpers matched but no push was delivered: no push tokens, or every push failed).
  Action for both: phone nearby resources from the blip details page, or widen the radius, then Resolve. The reporter's
  tracking page says plainly when nobody was reached and that staff were notified.
- **Removing or disabling an abusive helper.** The trigger `helpers_guard_status` (migrations 0001 and 0002) raises
  `42501 only admins can change helper status` unless `is_admin()` is true (JWT `app_metadata.role = 'admin'`), the
  JWT role is `service_role`, or `current_user` is `postgres`, `supabase_admin` or `service_role`. The SQL editor
  normally runs as `postgres`, so by the code the plain `update public.helpers set status = 'rejected' where id =
  '<user uuid>';` should work there; try it first. Use the trigger-disable transaction in option 2 only if it raises
  `42501`. `[UNVERIFIED on the hosted project]`
  1. **Primary path: delete the user.** Supabase dashboard > Authentication > Users > the helper > Delete user. This
     cascades to `helpers`, `push_tokens`, `blip_responses` and `helper_live_locations` (via `helpers`), so they stop
     being alerted and disappear from the live map at once. Deleting always succeeds: migration 0007 made
     `blips.attended_by` `ON DELETE SET NULL`, so blips the helper attended stay attended but lose who attended them.
     If you want to know first, run
     `select id, status, attended_at from public.blips where attended_by = '<user uuid>';`.
  2. **Disable without deleting.** Ban the user (Authentication > Users > Ban user; blocks sign-in and token refresh,
     but a session can stay valid for up to the JWT lifetime), then run the plain update above. Only if it raises
     `42501`, run this one transaction, which switches the guard trigger off just for this change. Caution: `alter table
     ... disable trigger` takes a lock on `helpers` for the whole transaction, so run it exactly as written, scoped to
     one id. Run the block below through the last `delete`, read the row counts (the `update` must say `UPDATE 1`),
     and only then run `commit;` as a separate step (or `rollback;` if the count is wrong). Until you do, the
     transaction is still open and holds the lock:

         begin;
         alter table public.helpers disable trigger helpers_guard_status;
         update public.helpers set status = 'rejected' where id = '<user uuid>';
         alter table public.helpers enable trigger helpers_guard_status;
         delete from public.push_tokens where helper_id = '<user uuid>';
         delete from public.helper_live_locations where helper_id = '<user uuid>';

     `helpers_within` only matches `verified` helpers, so `rejected` stops alerts, and `public_live_helpers` only shows
     `verified` helpers, so the live position stops showing too; the delete just clears the stored row. Keep it in one
     transaction so the trigger cannot be left disabled, and check afterwards with
     `select tgname, tgenabled from pg_trigger where tgname = 'helpers_guard_status';` (`tgenabled` must be `O`).
     `alter table` needs the table owner (the SQL editor's `postgres` role). A rejected helper who is still signed in
     can still call `blip_contact` for blips they already claimed, so also ban or delete if the concern is the
     reporter's phone.
- **Backups:** enable Supabase backups (daily on paid plans; point-in-time recovery is an add-on). Test a restore once.
  Photos in Storage are not covered by database backups; copy the `blip-photos` bucket if you need them preserved.
- **Monitoring (keep it simple):** Supabase dashboard logs for the three functions (errors, 401s on `notify-helpers`);
  an uptime check on the web home page and on `.../functions/v1/track-blip`; `notify-helpers` logs failed Expo push batches
  (`expo push batch failed`) and returns `matched/sent/failed` counts, and deletes tokens Expo reports as
  `DeviceNotRegistered`; watch Auth rate-limit errors on login.

## 7. Pre-launch checklist and known limitations

Checklist:

- [ ] Migrations 0001-0016 applied; pg_cron enabled and both jobs listed in `cron.job`.
- [ ] `blip-photos` bucket exists, public read, no client write policies.
- [ ] Function secrets set; `ALLOWED_ORIGIN` is the real origin (not `*`); `create-blip`/`track-blip` deployed with
      `--no-verify-jwt`, `notify-helpers` not public; smoke test passes.
- [ ] Real Turnstile site and secret keys (not the `1x000...` test keys) in the web build and function secrets.
- [ ] Web built with the four variables, served over HTTPS; reporter flow works end to end on a phone browser
      (camera, GPS, photo, tracking link).
- [ ] `SUPABASE_SERVICE_ROLE_KEY` set as a server secret on the web host; admin can remove a blip and its photo is gone.
- [ ] First admin created; admin password strong; Auth CAPTCHA/rate limits and short JWT expiry configured;
      email-confirmation and SMTP decision made.
- [ ] Directory (clinics/NGOs) imported.
- [ ] Real EAS project id, push credentials, release build tested on real iPhone and Android devices.
- [ ] Privacy policy and store listings ready; app identifiers are ones you own.
- [ ] Backups enabled; someone owns reading `/admin/alerts`.

Known limitations and owner decisions (accepted for v1):

1. **Helper verification gate is deferred.** Any signed-up helper is alerted and can mark blips attended. The admin
   helpers page is read-only; verify/reject is not built.
2. **Base location is GPS only.** No map picker to place a helper's base manually.
3. Responders' names are not shown on the helper blip screen (no safe read path yet).
4. The photo sanitiser strips metadata from JPEG and PNG but does **not** strip JPEG APP0/JFXX embedded thumbnails.
5. Push token cleanup on sign-out is best-effort (a failed unregister can leave a token that keeps receiving that
   helper's alerts until it is replaced or the push service reports it invalid).
6. A revoked admin's JWT stays valid for RLS up to about 1 hour (pages re-check on each request).
7. No login throttling beyond Supabase Auth's own limits.
8. Admin lists are capped (blips 200; helpers and resources 500) without pagination.
9. Nothing in the helper app was run on a real device: GPS, permissions, push delivery, tap-to-open, the Android
   channel, maps links and SecureStore are all untested outside jest and a Node integration test.
10. Real OpenFreeMap tile rendering and geolocation-granted map centring have no e2e coverage (e2e checks markers and
    the Mumbai fallback).
11. A matched helper with no push token gets no push. If no matched helper could be pushed at all, a "Helpers matched
    but none reached" admin alert is raised; a single unreachable helper among several reached ones is not flagged.
12. Any signed-up user can self-insert as a helper (follows from 1; sign-up is open).
13. The `rate_limits` and `helper_live_locations` purges rely on pg_cron; without it those tables grow (live rows are
    still hidden after 15 minutes by the view).
14. No privacy policy document exists in the repository; the stores may require one.
15. **Live volunteer location is foreground only.** There is no background location: when the app is closed or
    backgrounded the position stops updating and disappears from the map after 15 minutes. While shared, the exact
    position is public (section 2, migrations 0014 to 0016).
16. Duplicate merging is keyed on the free-text `animal_type` (same text within `duplicate_radius_m`), so "Dog" and
    "puppy" do not merge; lost reports never merge.
17. The report form does not warn about low GPS accuracy; a coarse fix is submitted as is.
18. A reporter's phone is visible to a signed-up helper who claims the blip, has a base location within the alert
    radius and (for attended blips) acts within 24 hours. With open sign-up a bad actor can set a base location anywhere,
    so this limits blast radius per account but does not replace helper verification (follows from 1).

## 8. Local development quick start `[verified locally]`

Prerequisites: Node 22, pnpm 12.x (`corepack enable` or `npm i -g pnpm@12`), Docker running.

    pnpm install
    npx --yes supabase start        # Postgres, Auth, Storage, API; first run pulls images
    npx --yes supabase status       # prints the anon and service_role keys
    cp supabase/functions/.env.example supabase/functions/.env.local
    pnpm functions:serve            # edge functions on the real runtime (vendors shared first)
    cp apps/web/.env.example apps/web/.env.local   # put the anon key in
    pnpm --filter web dev           # http://localhost:3000
    cp apps/mobile/.env.example apps/mobile/.env
    pnpm --filter mobile start      # Expo (Android emulator: see section 5.5)

Ports: Supabase API 55321, DB 55322, Studio 55323, local email inbox 55324 (all set in `supabase/config.jsonc`);
web dev 3000; the e2e suite uses 3417 and starts `functions:serve` and `next dev` itself, so do not run `functions:serve`
at the same time as `pnpm --filter web e2e`.

Tests:

    pnpm --filter shared test
    pnpm --filter web test                    # unit
    pnpm --filter mobile test                 # jest
    npx --yes supabase test db                # pgTAP
    pnpm --filter functions test              # needs the stack; includes claim-attended concurrency
    pnpm --filter mobile test:integration     # needs the stack
    pnpm --filter web e2e                     # needs the stack and `playwright install chromium`
    bash scripts/ci-local.sh                  # all of the above, in CI order, with DB resets in between

Important: the node suites that use the database leave rows behind that break pgTAP row-count assertions, so run
`npx --yes supabase db reset` before pgTAP and before each DB-backed group (the CI script does). Stop the stack with
`npx --yes supabase stop`.

Where the READMEs live: [README.md](../README.md) (overview), [apps/web/README.md](../apps/web/README.md) (env,
e2e, admin, privacy), [apps/mobile/README.md](../apps/mobile/README.md) (setup, push, tests). Design:
[spec](superpowers/specs/2026-11-28-innocentsoulz-design.md), [plan](superpowers/plans/2026-11-28-innocentsoulz-v1.md).
