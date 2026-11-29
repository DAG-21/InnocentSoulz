-- Whether any helper was actually reached by the push for a blip. NULL = notification not finished yet.
-- Not part of public_blips; read only by the track-blip edge function (service connection) and admins.
alter table public.blips add column helpers_reached boolean;

-- track-blip looks up `where <hash> = any(tracking_token_hashes)`; a GIN index serves `@>` containment.
create index blips_tracking_token_hashes_gin on public.blips using gin (tracking_token_hashes);

-- Helpers matched but nobody could be pushed (no tokens, or every push failed): at most one alert per blip.
create unique index admin_alerts_no_helper_reached_once
  on public.admin_alerts (blip_id) where kind = 'no_helper_reached';
