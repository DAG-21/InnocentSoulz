-- Anon-readable lat/lng form of the resources directory, so the map does not have to parse the geography column.
-- Security invoker (default): reads go through the resources RLS policy, which already allows anyone to read.
-- Rows without a location are excluded. `source` is not exposed.
create view public.public_resources as
select
  r.id,
  r.type,
  r.name,
  r.phone,
  r.address,
  extensions.st_y(r.location::extensions.geometry) as lat,
  extensions.st_x(r.location::extensions.geometry) as lng
from public.resources r
where r.location is not null;

revoke all on public.public_resources from public, anon, authenticated;
grant select on public.public_resources to anon, authenticated;
