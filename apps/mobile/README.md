# InnocentSoulz helper app (Expo)

Expo SDK 58 + Expo Router + TypeScript, one codebase for iPhone and Android. Expo Go compatible (no custom native modules).

## Setup

1. `cp .env.example .env` and set `EXPO_PUBLIC_SUPABASE_ANON_KEY` (`npx supabase status` at the repo root; the committed value is the standard local-dev key).
   Android emulator: use `http://10.0.2.2:55321` for `EXPO_PUBLIC_SUPABASE_URL`. A physical phone needs your computer's LAN IP.
2. `npx supabase start` (repo root), then `pnpm --filter mobile start`.

## Decisions

- Auth: email + password via Supabase Auth. The session is persisted in `expo-secure-store`, split into 1800-character chunks because a session JSON exceeds SecureStore's ~2 KB per-value guidance (no AsyncStorage fallback needed).
- Base location: GPS via `expo-location` (foreground permission), stored as PostGIS geography through an EWKT string (`SRID=4326;POINT(lng lat)`); read back by decoding the hex EWKB PostgREST returns (`lib/geo.ts`). No migration was needed.
- `helpers.status` is never read or written by the app.
- Push: `lib/push.ts` registers an Expo push token after sign-in once the helper has a profile (`registerForPush`), via the `register_push_token` RPC (migration 0008) so a device handed to another helper moves the token. Permission denied shows a persistent banner in the inbox with an "Open settings" button. Simulators (no push support) are a silent no-op. Android channel `default` is created on registration.
- **A real EAS project id is required before any build.** `app.json` `extra.eas.projectId` is the placeholder `REPLACE_WITH_REAL_EAS_PROJECT_ID` (create the project with `eas init`); `getExpoPushTokenAsync` needs it on a real device.
- Inbox: the `blips_in_my_area()` RPC filters open/responding blips by `settings.alert_radius_m` around the helper's own base location (nothing is hardcoded in the app). Refreshes on pull, on returning to the foreground, on screen focus and when a notification arrives. A notification tap opens `/blip/<id>` (payload `data.blipId`; anything else is ignored).
- Blip screen: "I'm on it" (`claim_blip`), "Attended" with an optional note (`mark_attended`), "Open in Maps". Responder names are not shown (no safe read path exists for them yet).
- Not verified on a device: push delivery, permission prompts, the Android channel and maps deep links need a real phone with a real EAS project id.

## Tests

- `pnpm --filter mobile test`: jest-expo + React Native Testing Library, fake Supabase client (no network).
- `pnpm --filter mobile test:integration`: DB-backed, Node environment, needs the local stack (`npx supabase start` at the repo root; stop it with `npx supabase stop`). It runs the app's own `lib/helpers.ts` against real Auth, RLS and PostGIS. The service_role key is never committed: the test reads `SUPABASE_SERVICE_ROLE_KEY`, or else asks the running stack via `npx supabase status -o env`, and fails with a clear message if neither works. Other overrides: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_DB_URL`.
- Real edge-runtime smoke test for notify-helpers: `npx supabase start`, `pnpm functions:serve` (second terminal), then `pnpm --filter functions smoke`.
- Bundling check: `pnpm --filter mobile exec expo export --platform android` (needs `.env`).
