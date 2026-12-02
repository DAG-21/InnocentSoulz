-- Final-review fixes: tighter blip_contact gate, still_there/can_stay readable, lost excluded from stale flagging and
-- analytics, live-location purge, public_live_helpers.updated_at rounded to the minute.

-- ---------------------------------------------------------------- claim-gated reporter contact (tightened)
-- A helper reads the reporter's phone and name only when ALL hold: they claimed the blip, their base location is
-- within settings.alert_radius_m of it (same lookup and 3000 m fallback as helpers_within), and the blip is not
-- attended or was attended less than 24 hours ago. Also returns still_there and can_stay. Return type changes.
-- NOTE: with open sign-up and deferred helper verification a bad actor can still set a base location anywhere, so
-- the proximity gate limits blast radius per account; it does not replace helper verification.
drop function public.blip_contact(uuid);
create function public.blip_contact(p_blip_id uuid)
returns table (contact_phone text, reporter_name text, still_there boolean, can_stay boolean)
language plpgsql stable security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_helper uuid := public.current_helper_id();
begin
  return query
  select b.contact_phone, b.reporter_name, b.still_there, b.can_stay
  from public.blips b
  join public.helpers h on h.id = v_helper
  where b.id = p_blip_id
    and exists (select 1 from public.blip_responses r where r.blip_id = b.id and r.helper_id = v_helper)
    and h.base_location is not null
    and st_dwithin(
      h.base_location,
      b.location,
      coalesce((select (s.value #>> '{}')::float8 from public.settings s where s.key = 'alert_radius_m'), 3000)
    )
    and (b.status <> 'attended' or b.attended_at > now() - interval '24 hours');
end $$;

revoke execute on function public.blip_contact(uuid) from public, anon;
grant execute on function public.blip_contact(uuid) to authenticated;

-- ---------------------------------------------------------------- admin_list_blips + still_there / can_stay
drop function public.admin_list_blips(text, int);
create function public.admin_list_blips(p_filter text default 'active', p_limit int default 200)
returns table (
  id uuid, lat float8, lng float8, animal_type text, need text, description text, contact_phone text,
  status text, created_at timestamptz, report_count int, flagged_stale boolean, attended_at timestamptz,
  attended_note text, photo_paths text[], response_count int,
  urgent boolean, animal_count int, condition text[], landmark text, reporter_name text,
  still_there boolean, can_stay boolean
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
           b.urgent, b.animal_count, b.condition, b.landmark, b.reporter_name, b.still_there, b.can_stay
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

-- ---------------------------------------------------------------- public_live_helpers: minute-rounded updated_at
-- Same columns; the TTL filter still uses the real updated_at.
create or replace view public.public_live_helpers as
select
  h.type,
  extensions.st_y(l.location::extensions.geometry) as lat,
  extensions.st_x(l.location::extensions.geometry) as lng,
  date_trunc('minute', l.updated_at) as updated_at
from public.helper_live_locations l
join public.helpers h on h.id = l.helper_id
where l.updated_at > now() - interval '15 minutes'
  and h.status = 'verified';

-- ---------------------------------------------------------------- lost is excluded from stale flagging
create or replace function public.flag_stale_blips(p_hours int default 48) returns int
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_count int;
begin
  update public.blips b
  set flagged_stale = true
  where not b.flagged_stale
    and b.need <> 'lost'
    and b.status <> 'attended'
    and b.created_at < now() - make_interval(hours => p_hours)
    and not exists (select 1 from public.blip_responses r where r.blip_id = b.id);
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- ---------------------------------------------------------------- lost is excluded from attended rate / response time
create or replace function public.analytics_response_time(p_days int default 30)
returns table (
  blips int, responded int, attended int, attended_timed int,
  median_first_response_minutes float8, median_attended_minutes float8
)
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_start date;
begin
  perform public.admin_require();
  v_start := public.analytics_window_start(p_days);
  return query
    with w as (
      select b.status,
             extract(epoch from (select min(r.created_at) from public.blip_responses r where r.blip_id = b.id) - b.created_at) / 60.0 as first_min,
             case when b.status = 'attended' and b.attended_at is not null
                  then extract(epoch from b.attended_at - b.created_at) / 60.0 end as attended_min
      from public.blips b
      where (b.created_at at time zone 'utc')::date >= v_start
        and b.need <> 'lost'
    )
    select count(*)::int,
           (count(*) filter (where w.first_min >= 0))::int,
           (count(*) filter (where w.status = 'attended'))::int,
           (count(*) filter (where w.attended_min >= 0))::int,
           (percentile_cont(0.5) within group (order by w.first_min) filter (where w.first_min >= 0))::float8,
           (percentile_cont(0.5) within group (order by w.attended_min) filter (where w.attended_min >= 0))::float8
    from w;
end $$;

create or replace function public.analytics_attended_rate(p_days int default 30)
returns table (total int, attended int, rate float8)
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_start date;
begin
  perform public.admin_require();
  v_start := public.analytics_window_start(p_days);
  return query
    select count(*)::int,
           (count(*) filter (where b.status = 'attended'))::int,
           case when count(*) = 0 then 0::float8
                else (count(*) filter (where b.status = 'attended'))::float8 / count(*) end
    from public.blips b
    where (b.created_at at time zone 'utc')::date >= v_start
      and b.need <> 'lost';
end $$;

-- ---------------------------------------------------------------- purge old live-location rows
-- Rows older than the 15 minute TTL are invisible in public_live_helpers but would otherwise accumulate.
create or replace function public.purge_live_locations() returns int
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_count int;
begin
  delete from public.helper_live_locations where updated_at < now() - interval '15 minutes';
  get diagnostics v_count = row_count;
  return v_count;
end $$;

revoke execute on function public.purge_live_locations() from public, anon, authenticated;
grant execute on function public.purge_live_locations() to service_role;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('purge-live-locations', '*/10 * * * *', 'select public.purge_live_locations()');
  else
    raise notice 'pg_cron is not available: purge_live_locations is not scheduled';
  end if;
exception when others then
  raise notice 'pg_cron scheduling skipped: %', sqlerrm;
end $$;
