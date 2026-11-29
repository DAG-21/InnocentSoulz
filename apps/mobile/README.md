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

## Tests

- `pnpm --filter mobile test`: jest-expo + React Native Testing Library, fake Supabase client (no network).
- `pnpm --filter mobile test:integration`: DB-backed, Node environment, needs the local stack (`npx supabase start` at the repo root; stop it with `npx supabase stop`). It runs the app's own `lib/helpers.ts` against real Auth, RLS and PostGIS. The service_role key is never committed: the test reads `SUPABASE_SERVICE_ROLE_KEY`, or else asks the running stack via `npx supabase status -o env`, and fails with a clear message if neither works. Other overrides: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_DB_URL`.
- Bundling check: `pnpm --filter mobile exec expo export --platform android` (needs `.env`).
