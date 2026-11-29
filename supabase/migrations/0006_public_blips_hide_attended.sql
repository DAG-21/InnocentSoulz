-- The public map shows only blips that still need help. Attended blips are removed from the view;
-- the reporter's tracking page reads them through the track-blip edge function instead.
create or replace view public.public_blips as
select
  b.id,
  extensions.st_y(b.location::extensions.geometry) as lat,
  extensions.st_x(b.location::extensions.geometry) as lng,
  b.animal_type,
  b.need,
  b.description,
  b.status,
  b.created_at,
  coalesce(
    (select array_agg(p.path order by p.path) from public.blip_photos p where p.blip_id = b.id),
    '{}'::text[]
  ) as photo_paths,
  b.report_count
from public.blips b
where b.status in ('open', 'responding');
