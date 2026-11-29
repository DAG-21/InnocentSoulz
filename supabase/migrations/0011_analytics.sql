-- Admin analytics, as admin-only security definer functions (not views).
--
-- Why functions: the source tables are RLS-protected, the outputs are aggregates, and the helper distribution
-- must round base locations to a coarse grid before anything leaves the database. A function can check
-- is_admin() first, validate the window, and expose only aggregate columns. Every function raises 42501 for anon
-- and for any authenticated non-admin, and returns no contact data, token hashes or exact coordinates.
-- "Area" is always a 0.1 degree grid cell (~11 km), never a point.
--
-- Days are UTC. The window is the last p_days UTC days including today (1..365).

-- Internal: validates p_days and returns the first UTC day of the window. Not callable through the API.
create or replace function public.analytics_window_start(p_days int) returns date
language plpgsql stable
set search_path = public, pg_temp
as $$
begin
  if p_days is null or p_days < 1 or p_days > 365 then
    raise exception 'p_days must be between 1 and 365' using errcode = '22023';
  end if;
  return (now() at time zone 'utc')::date - (p_days - 1);
end $$;
revoke execute on function public.analytics_window_start(int) from public, anon, authenticated;

-- Blips created per UTC day, zero-filled.
create or replace function public.analytics_blips_per_day(p_days int default 30)
returns table (day date, blips int)
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_start date;
begin
  perform public.admin_require();
  v_start := public.analytics_window_start(p_days);
  return query
    select d::date, count(b.id)::int
    from generate_series(v_start, (now() at time zone 'utc')::date, interval '1 day') d
    left join public.blips b on (b.created_at at time zone 'utc')::date = d::date
    group by d
    order by d;
end $$;

-- Median minutes from creation to first response and to attended, over blips created in the window.
-- Blips without a response (or not attended) are excluded from the respective median (null when none).
create or replace function public.analytics_response_time(p_days int default 30)
returns table (
  blips int, responded int, attended int,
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
      select b.created_at, b.attended_at,
             (select min(r.created_at) from public.blip_responses r where r.blip_id = b.id) as first_response_at
      from public.blips b
      where (b.created_at at time zone 'utc')::date >= v_start
    )
    select count(*)::int,
           count(w.first_response_at)::int,
           count(w.attended_at)::int,
           (percentile_cont(0.5) within group (order by extract(epoch from w.first_response_at - w.created_at) / 60.0))::float8,
           (percentile_cont(0.5) within group (order by extract(epoch from w.attended_at - w.created_at) / 60.0))::float8
    from w;
end $$;

-- attended / total as 0..1, plus the raw counts. 0 when there are no blips.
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
    where (b.created_at at time zone 'utc')::date >= v_start;
end $$;

-- Blips (by creation day, zero-filled) that have a no_helper_in_range admin alert. A blip counts once
-- however many alerts it has.
create or replace function public.analytics_no_helper_blips(p_days int default 30)
returns table (day date, blips int)
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_start date;
begin
  perform public.admin_require();
  v_start := public.analytics_window_start(p_days);
  return query
    select d::date, count(b.id)::int
    from generate_series(v_start, (now() at time zone 'utc')::date, interval '1 day') d
    left join public.blips b
      on (b.created_at at time zone 'utc')::date = d::date
     and exists (select 1 from public.admin_alerts a where a.blip_id = b.id and a.kind = 'no_helper_in_range')
    group by d
    order by d;
end $$;

-- Helpers by type and coarse area (0.1 degree cell). Helpers without a base location have a null area.
-- Never returns names, phones or exact coordinates; helper verification status is not read.
create or replace function public.analytics_helpers_by_type_area()
returns table (type text, area_lat float8, area_lng float8, helpers int)
language plpgsql stable security definer
set search_path = public, extensions, pg_temp
as $$
begin
  perform public.admin_require();
  return query
    select c.type, c.alat, c.alng, count(*)::int
    from (
      select h.type,
             round(st_y(h.base_location::geometry)::numeric, 1)::float8 as alat,
             round(st_x(h.base_location::geometry)::numeric, 1)::float8 as alng
      from public.helpers h
    ) c
    group by c.type, c.alat, c.alng
    order by count(*) desc, c.type, c.alat, c.alng;
end $$;

revoke execute on function
  public.analytics_blips_per_day(int), public.analytics_response_time(int), public.analytics_attended_rate(int),
  public.analytics_no_helper_blips(int), public.analytics_helpers_by_type_area()
  from public, anon;
grant execute on function
  public.analytics_blips_per_day(int), public.analytics_response_time(int), public.analytics_attended_rate(int),
  public.analytics_no_helper_blips(int), public.analytics_helpers_by_type_area()
  to authenticated;
