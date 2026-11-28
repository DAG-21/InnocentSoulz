# InnocentSoulz: Design

Date: 2026-11-28. Status: draft, awaiting approval.

## Intent and why

Injured and distressed animals in cities often go untreated. The cause is not a shortage of clinics, NGOs or volunteers. It is that the person who spots the animal doesn't know who to call. InnocentSoulz connects the spotter to nearby help in a couple of minutes.

A person (no account needed) opens the website, photographs the animal and its surroundings, and drops a **blip** on a world map. Verified helpers within 3 km are alerted on their phones. The blip stays on the map until a helper marks it **attended**. It covers any animal need, not only injuries.

## Goals

- A reporter with no account can file a blip in under two minutes on a weak phone connection.
- Helpers (volunteers, vet clinics/hospitals, doctors, animal ambulances, NGOs) get a reliable push alert for blips within 3 km of their registered base location.
- The map is a world map. Launch focus is Mumbai.
- Anyone can see open blips and the nearest resources even when no helper is within 3 km.
- Admin page for verification, moderation and analytics.

## Non-goals (v1)

Payments or donations, in-app chat, live location tracking of helpers or ambulances, social features, adoption listings, helper alerts based on live location (fixed base location only).

## Anti-goals (failure even if it technically works)

- Anyone can mark a blip attended without being a verified helper.
- A reporter's identity or contact details exposed on the public map.
- A reporter who files a blip, and nobody is within 3 km, and the site just says "sent" with no further help.
- A public page that is slow or hard to find on search.

## Constraints

- Camera and geolocation require HTTPS.
- Apple and Google app store accounts are needed for the helper app (about $99/year for Apple, $25 once for Google). Apple review adds time before launch.
- Solo builder with coding agents. Prefer one codebase per surface and managed services.
- No helper contacts exist yet. Mumbai clinics and NGOs will be seeded by the owner later.

## Approaches considered

- **A. Next.js website + one React Native (Expo) helper app + Supabase.** **Chosen.** Two front ends, shared TypeScript, Postgres with PostGIS for radius queries, built-in auth, storage and realtime.
- B. Website + fully native Swift and Kotlin apps + custom backend. Rejected: four codebases for a solo builder. The helper app is simple (alert, map, two buttons), so native polish buys little, and push reliability is the same either way.
- C. Flutter for everything. Rejected: Flutter web is slow to load and poor for search, which hurts the public reporter page.

If live ambulance tracking is wanted later, that single piece can be written natively inside the React Native app without a rewrite.

## Decisions made with the owner

- Stack A as above.
- Helpers get native apps from the start (iPhone and Android from one React Native codebase).
- Helper alerts are based on a **fixed base location** chosen at signup.
- Reporters need no account. Helpers and admins do.
- Start in Mumbai, map is global.

## How it works (my calls, open to correction)

**Roles.** Reporter (anonymous), helper (types: volunteer, clinic/hospital, doctor, ambulance, NGO), admin.

**Reporter flow (website).**
1. The map opens at the reporter's location (or Mumbai if they decline), and can be zoomed to the whole world.
2. "Report an animal": take photos with the device camera (animal plus surroundings), confirm location (GPS, with a pin-drop fallback), pick animal type and need (injured, sick, trapped, abandoned, other), add a description. Phone number is optional.
3. The blip is created. The reporter gets a private tracking link showing status and who has responded, with no account needed.
4. The reporter immediately sees the nearest clinics, NGOs and ambulances (even beyond 3 km) with call and directions buttons. This covers the case where nobody is within 3 km.

**Blip lifecycle.** `open` -> `responding` (a helper taps "I'm on it") -> `attended` (set by a verified helper, with an optional note and photo). Open blips stay on the map. A blip untouched for 48 hours is flagged for admin review, not removed. Admin can remove spam or false reports.

**Alerts.** On blip creation, the server finds verified helpers whose base location is within 3 km of the blip (PostGIS `ST_DWithin`) and sends a push notification (Apple and Google push via the Expo push service). If none are found, the admin is notified so a person can follow up.

**Helper app.** Signup and profile (type, name, base location, phone, services offered, hours), admin verification before alerts and the attended action are enabled. Alert inbox, blip detail with photos, map, "I'm on it", "attended".

**Admin page (website).** Verify or reject helper signups, moderate blips and reports, manage the seeded directory, analytics: blips per day and area, response time, attended rate, blips with no helper in range, helpers by type and area.

**Map.** MapLibre-based world map on OpenStreetMap data. Tile provider is the builder's choice (the free public OSM tile server is not allowed for production traffic).

**Abuse and privacy.** Rate limits and a bot check on report submission, photo metadata stripped, reporter contact details never public, only verified helpers can claim or mark attended.

## Revisions after plan review (2026-11-28)

- The 3 km radius is a starting value, stored as an admin-editable setting, and all helpers within it are alerted.
- Helper verification is deferred; in v1 every signed-up helper is alerted and can claim and mark attended. This supersedes the verified-only rule above until the owner decides.
- Camera and location permission are mandatory for reporting. No gallery upload and no manual pin drop.
- One tap on submit creates the blip.
- Reports of the same animal type within a small distance (default 50 m, also a setting) of an open blip merge into it.

## Left to the builder

Tile provider, UI design and branding, exact animal-type list, notification wording, analytics charting library, hosting, and the rate-limit thresholds. These can be settled in the implementation plan without changing what gets built.

## Open follow-ups after v1

Live location for ambulances, SMS fallback for alerts, languages (Hindi, Marathi), adoption and donation features.
