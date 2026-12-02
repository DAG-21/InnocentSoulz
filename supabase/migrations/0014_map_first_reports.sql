-- Map-first UI: richer reports, 'lost' reports, opt-in live volunteer locations and a claim-gated reporter contact.
--
-- LIVE_HELPER_TTL_MINUTES (15, packages/shared) is the freshness window of public_live_helpers; changing the
-- policy means changing the interval below in a new migration.

-- ---------------------------------------------------------------- blips
alter table public.blips drop constraint blips_need_check;
alter table public.blips add constraint blips_need_check
  check (need in ('injured', 'sick', 'trapped', 'abandoned', 'other', 'lost'));

alter table public.blips
  add column urgent boolean not null default false,
  add column animal_count int not null default 1 check (animal_count between 1 and 99),
  add column condition text[] not null default '{}',
  add column landmark text,
  add column reporter_name text,
  add column still_there boolean,
  add column can_stay boolean;

-- Public map view. New columns are appended (create or replace cannot reorder). Still hides attended blips and
-- deliberately omits contact_phone, reporter_name, tracking_token_hashes and idempotency_key.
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
  b.report_count,
  b.urgent,
  b.animal_count,
  b.condition,
  b.landmark
from public.blips b
where b.status in ('open', 'responding');

-- Same as 0008 plus the new non-sensitive fields. Return type changes, so drop and recreate with the same grants.
drop function public.blips_in_my_area();
create function public.blips_in_my_area()
returns table (
  id uuid,
  lat double precision,
  lng double precision,
  animal_type text,
  need text,
  description text,
  status text,
  created_at timestamptz,
  photo_paths text[],
  report_count int,
  distance_m double precision,
  urgent boolean,
  animal_count int,
  condition text[],
  landmark text
)
language plpgsql stable security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_helper uuid := public.current_helper_id();
  v_base geography;
  v_radius float8;
begin
  select h.base_location into v_base from public.helpers h where h.id = v_helper;
  select (s.value #>> '{}')::float8 into v_radius from public.settings s where s.key = 'alert_radius_m';
  if v_base is null or v_radius is null then
    return;
  end if;
  return query
  select
    b.id,
    st_y(b.location::geometry),
    st_x(b.location::geometry),
    b.animal_type,
    b.need,
    b.description,
    b.status,
    b.created_at,
    coalesce(
      (select array_agg(p.path order by p.path) from public.blip_photos p where p.blip_id = b.id),
      '{}'::text[]
    ),
    b.report_count,
    st_distance(b.location, v_base),
    b.urgent,
    b.animal_count,
    b.condition,
    b.landmark
  from public.blips b
  where b.status in ('open', 'responding')
    and st_dwithin(b.location, v_base, v_radius)
  order by b.created_at desc;
end $$;

revoke execute on function public.blips_in_my_area() from public, anon;
grant execute on function public.blips_in_my_area() to authenticated;

-- Same as 0010 plus the new fields, including reporter_name (admin only).
drop function public.admin_list_blips(text, int);
create function public.admin_list_blips(p_filter text default 'active', p_limit int default 200)
returns table (
  id uuid, lat float8, lng float8, animal_type text, need text, description text, contact_phone text,
  status text, created_at timestamptz, report_count int, flagged_stale boolean, attended_at timestamptz,
  attended_note text, photo_paths text[], response_count int,
  urgent boolean, animal_count int, condition text[], landmark text, reporter_name text
)
language plpgsql stable security definer
set search_path = public, extensions, pg_temp
as $$
begin
  perform public.admin_require();
  if p_filter not in ('active', 'stale', 'attended', 'all') then
    raise exception 'invalid filter' using errcode = '22023';
  end if;
  return query
    select b.id, st_y(b.location::geometry), st_x(b.location::geometry), b.animal_type, b.need, b.description,
           b.contact_phone, b.status, b.created_at, b.report_count, b.flagged_stale, b.attended_at, b.attended_note,
           coalesce((select array_agg(p.path order by p.path) from public.blip_photos p where p.blip_id = b.id), '{}'),
           (select count(*)::int from public.blip_responses r where r.blip_id = b.id),
           b.urgent, b.animal_count, b.condition, b.landmark, b.reporter_name
    from public.blips b
    where case p_filter
            when 'active' then b.status <> 'attended'
            when 'stale' then b.flagged_stale and b.status <> 'attended'
            when 'attended' then b.status = 'attended'
            else true
          end
    order by b.created_at desc
    limit least(greatest(p_limit, 1), 500);
end $$;

revoke execute on function public.admin_list_blips(text, int) from public, anon;
grant execute on function public.admin_list_blips(text, int) to authenticated;

-- ---------------------------------------------------------------- live volunteer locations
create table public.helper_live_locations (
  helper_id uuid primary key references public.helpers (id) on delete cascade,
  location extensions.geography(Point, 4326) not null,
  updated_at timestamptz not null default now()
);
alter table public.helper_live_locations enable row level security;
-- New tables are exposed to API roles by default; access is only through the RPCs and the view below.
revoke all on public.helper_live_locations from anon, authenticated;

-- Upserts the caller's live position. Only helpers may call it.
create or replace function public.share_live_location(p_lat float8, p_lng float8) returns void
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_helper uuid := public.current_helper_id();
begin
  if p_lat is null or p_lat not between -90 and 90 or p_lng is null or p_lng not between -180 and 180 then
    raise exception 'invalid coordinates' using errcode = '22023';
  end if;
  insert into public.helper_live_locations (helper_id, location, updated_at)
  values (v_helper, st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography, now())
  on conflict (helper_id) do update set location = excluded.location, updated_at = excluded.updated_at;
end $$;

-- Removes the caller's live position immediately.
create or replace function public.stop_sharing_location() returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_helper uuid := public.current_helper_id();
begin
  delete from public.helper_live_locations where helper_id = v_helper;
end $$;

revoke execute on function public.share_live_location(float8, float8), public.stop_sharing_location()
  from public, anon;
grant execute on function public.share_live_location(float8, float8), public.stop_sharing_location()
  to authenticated;

-- Fresh positions of verified helpers, by type only: no id, name or phone. Runs with owner rights.
create view public.public_live_helpers as
select
  h.type,
  extensions.st_y(l.location::extensions.geometry) as lat,
  extensions.st_x(l.location::extensions.geometry) as lng,
  l.updated_at
from public.helper_live_locations l
join public.helpers h on h.id = l.helper_id
where l.updated_at > now() - interval '15 minutes'
  and h.status = 'verified';

revoke all on public.public_live_helpers from public, anon, authenticated;
grant select on public.public_live_helpers to anon, authenticated;

-- ---------------------------------------------------------------- claim-gated reporter contact
-- Returns the reporter's phone and name only to a helper who has claimed the blip (has a blip_responses row).
-- Anyone else, including a helper who has not claimed it, gets zero rows. Not callable by anon.
create or replace function public.blip_contact(p_blip_id uuid)
returns table (contact_phone text, reporter_name text)
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_helper uuid := public.current_helper_id();
begin
  return query
  select b.contact_phone, b.reporter_name
  from public.blips b
  where b.id = p_blip_id
    and exists (select 1 from public.blip_responses r where r.blip_id = b.id and r.helper_id = v_helper);
end $$;

revoke execute on function public.blip_contact(uuid) from public, anon;
grant execute on function public.blip_contact(uuid) to authenticated;
