# InnocentSoulz: Map-first UI and richer reports (design addendum)

Date: 2026-11-30. Status: approved by the owner in conversation. Extends `2026-11-28-innocentsoulz-design.md`; where they differ, this document wins.

## Intent

The first web UI was a text page with the map underneath and a separate report page. The owner wants the product to feel like a map app: open the site, see the map, see who can help, tap one button to report.

## Decisions (owner)

- Home is a full-screen world map. It shows open blips, **resources** (animal hospitals, clinics, NGOs, ambulances from the `resources` directory) and **live volunteers**.
- A **"New report"** button sits bottom right. It opens a modal card over the map with a short form. Same layout works on phones and desktop.
- **Volunteers appear on the map only while they share live location.** Sharing is opt-in, off by default, never required. A helper who never shares still receives alerts by fixed base location.
- **Reporter phone is visible to a helper once that helper has claimed the blip ("I'm on it")**, never public.
- **"Lost animal"** is a separate non-urgent kind. It sends no helper alert, appears on the map, and raises an admin alert.
- Live location is **foreground only (approach A)**: the helper app sends position about every 60 s while open. No background location in v1.

## Changes to the spec's earlier statements

- Non-goal "live location tracking of helpers" is lifted for volunteers who opt in, foreground only.
- "Reporter contact never public" stays. Helpers who claimed a blip are the one exception, and only for that blip.

## The report form (modal)

1. Kind: injured, sick, trapped, abandoned, lost, other (large buttons).
2. Animal: dog, cat, cow, bird, other.
3. Urgent toggle ("bleeding or can't move") and number of animals (default 1).
4. Condition ticks: conscious, can move, aggressive or scared.
5. Description (short).
6. Location from the device (mandatory, no manual pin), shown as a small pin.
7. Nearest landmark and extra directions.
8. Photos: at least one animal and one surroundings photo, camera only, max 5.
9. Name (optional), phone (optional), "still there?" and "can stay until help comes?" (optional).
10. One tap sends. The card then shows the private tracking link and the nearest resources.

## Privacy

Public: kind, animal, urgent, count, condition, description, landmark, photos, location, status. Never public: phone, name, tracking hashes. Live volunteers are shown as type plus position only (no name, no id), only if the last update is under 15 minutes old. Exact volunteer position is public while sharing; the off-by-default switch and the 15 minute expiry are the mitigations. A stopped or signed-out helper is removed immediately.

## Left to the builder

Marker icons and colours, legend, modal animation, polling intervals for resources and volunteers, copy.
