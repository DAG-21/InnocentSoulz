-- Admin console support: stale flagging, rate-limit purge, moderation and directory RPCs.
--
-- STALE_AFTER_HOURS (48, packages/shared) is the default of flag_stale_blips(p_hours). The job passes no
-- argument, so changing the policy means changing this default in a new migration.

-- Flags blips that are not attended, are older than p_hours and have no response. Returns the number
-- newly flagged; idempotent. Service role / postgres (pg_cron) only; there is no RPC for admins.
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
    and b.status <> 'attended'
    and b.created_at < now() - make_interval(hours => p_hours)
    and not exists (select 1 from public.blip_responses r where r.blip_id = b.id);
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- Rate-limit windows are one hour long; two days of history is more than enough.
create or replace function public.purge_rate_limits() returns int
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_count int;
begin
  delete from public.rate_limits where window_start < now() - interval '2 days';
  get diagnostics v_count = row_count;
  return v_count;
end $$;

revoke execute on function public.flag_stale_blips(int), public.purge_rate_limits() from public, anon, authenticated;
grant execute on function public.flag_stale_blips(int), public.purge_rate_limits() to service_role;

-- ---------------------------------------------------------------- pg_cron
-- Scheduled only where pg_cron is available (Supabase: enable the extension under Database > Extensions,
-- then re-run the two cron.schedule calls below). Elsewhere the migration still applies and only logs a notice.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('flag-stale-blips', '0 * * * *', 'select public.flag_stale_blips()');
    perform cron.schedule('purge-rate-limits', '17 3 * * *', 'select public.purge_rate_limits()');
  else
    raise notice 'pg_cron is not available: flag_stale_blips and purge_rate_limits are not scheduled';
  end if;
exception when others then
  raise notice 'pg_cron scheduling skipped: %', sqlerrm;
end $$;

-- ---------------------------------------------------------------- admin RPCs
-- All of these check is_admin() themselves (security definer bypasses RLS) and are not callable by anon.
create or replace function public.admin_require() returns void
language plpgsql stable
set search_path = public, pg_temp
as $$
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
end $$;
revoke execute on function public.admin_require() from public, anon;
grant execute on function public.admin_require() to authenticated;

-- Deletes a blip with its dependents (photos, responses, alerts, merged reports cascade) and returns the
-- storage paths of its photos so the caller can delete the objects.
create or replace function public.admin_remove_blip(p_blip_id uuid) returns text[]
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_paths text[];
begin
  perform public.admin_require();
  perform 1 from public.blips where id = p_blip_id for update;
  if not found then
    raise exception 'blip not found' using errcode = 'P0002';
  end if;
  select coalesce(array_agg(path order by path), '{}') into v_paths from public.blip_photos where blip_id = p_blip_id;
  delete from public.blips where id = p_blip_id;
  return v_paths;
end $$;

create or replace function public.admin_resolve_alert(p_alert_id uuid) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  perform public.admin_require();
  update public.admin_alerts set resolved = true where id = p_alert_id;
  if not found then
    raise exception 'alert not found' using errcode = 'P0002';
  end if;
end $$;

-- p_filter: 'active' (not attended), 'stale' (flagged and not attended), 'attended', 'all'.
create or replace function public.admin_list_blips(p_filter text default 'active', p_limit int default 200)
returns table (
  id uuid, lat float8, lng float8, animal_type text, need text, description text, contact_phone text,
  status text, created_at timestamptz, report_count int, flagged_stale boolean, attended_at timestamptz,
  attended_note text, photo_paths text[], response_count int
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
           (select count(*)::int from public.blip_responses r where r.blip_id = b.id)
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

-- Helpers for the read-only admin list. Deliberately omits status (verification is deferred).
create or replace function public.admin_list_helpers(p_limit int default 500)
returns table (id uuid, type text, name text, phone text, services text[], created_at timestamptz, lat float8, lng float8)
language plpgsql stable security definer
set search_path = public, extensions, pg_temp
as $$
begin
  perform public.admin_require();
  return query
    select h.id, h.type, h.name, h.phone, h.services, h.created_at,
           st_y(h.base_location::geometry), st_x(h.base_location::geometry)
    from public.helpers h
    order by h.created_at desc
    limit least(greatest(p_limit, 1), 1000);
end $$;

create or replace function public.admin_list_resources(p_limit int default 500)
returns table (id uuid, type text, name text, phone text, address text, lat float8, lng float8, source text)
language plpgsql stable security definer
set search_path = public, extensions, pg_temp
as $$
begin
  perform public.admin_require();
  return query
    select r.id, r.type, r.name, r.phone, r.address, st_y(r.location::geometry), st_x(r.location::geometry), r.source
    from public.resources r
    order by r.name, r.id
    limit least(greatest(p_limit, 1), 1000);
end $$;

-- Imports already-validated directory rows: [{type,name,phone,address,lat,lng}, ...]. Rows with the same
-- name and coordinates as an existing (or earlier) row are skipped. Re-checks the invariants and aborts the
-- whole call on a violation. Returns {"inserted": n, "duplicates": n}.
create or replace function public.admin_import_resources(p_rows jsonb) returns jsonb
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  r jsonb;
  v_lat float8;
  v_lng float8;
  v_name text;
  v_ins int := 0;
  v_dup int := 0;
begin
  perform public.admin_require();
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 1000 then
    raise exception 'rows must be an array of at most 1000 items' using errcode = '22023';
  end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    v_lat := (r ->> 'lat')::float8;
    v_lng := (r ->> 'lng')::float8;
    v_name := btrim(r ->> 'name');
    if (r ->> 'type') not in ('volunteer', 'clinic', 'doctor', 'ambulance', 'ngo')
       or v_name is null or v_name = '' or length(v_name) > 200
       or v_lat is null or v_lat not between -90 and 90
       or v_lng is null or v_lng not between -180 and 180 then
      raise exception 'invalid resource row' using errcode = '22023';
    end if;
    if exists (
      select 1 from public.resources x
      where x.name = v_name
        and st_y(x.location::geometry) = v_lat and st_x(x.location::geometry) = v_lng
    ) then
      v_dup := v_dup + 1;
    else
      insert into public.resources (type, name, phone, address, location, source)
      values (r ->> 'type', v_name, nullif(r ->> 'phone', ''), nullif(r ->> 'address', ''),
              st_setsrid(st_makepoint(v_lng, v_lat), 4326)::geography, 'admin_csv');
      v_ins := v_ins + 1;
    end if;
  end loop;
  return jsonb_build_object('inserted', v_ins, 'duplicates', v_dup);
end $$;

revoke execute on function
  public.admin_remove_blip(uuid), public.admin_resolve_alert(uuid), public.admin_list_blips(text, int),
  public.admin_list_helpers(int), public.admin_list_resources(int), public.admin_import_resources(jsonb)
  from public, anon;
grant execute on function
  public.admin_remove_blip(uuid), public.admin_resolve_alert(uuid), public.admin_list_blips(text, int),
  public.admin_list_helpers(int), public.admin_list_resources(int), public.admin_import_resources(jsonb)
  to authenticated;
