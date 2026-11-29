-- Helper app: push token registration and the alert inbox.

-- Registers (or re-registers) an Expo push token for the calling helper. push_tokens.token is
-- globally unique and RLS only lets a helper touch their own rows, so a device handed to another
-- helper could not otherwise re-register. The token moves to the caller; calling twice stores one row.
create or replace function public.register_push_token(p_token text) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_helper uuid := public.current_helper_id();
begin
  if p_token is null or length(btrim(p_token)) = 0 then
    raise exception 'token required' using errcode = '22023';
  end if;
  insert into public.push_tokens (helper_id, token) values (v_helper, p_token)
    on conflict (token) do update set helper_id = excluded.helper_id;
end $$;

revoke execute on function public.register_push_token(text) from public, anon;
grant execute on function public.register_push_token(text) to authenticated;

-- Open/responding blips within settings.alert_radius_m of the caller's own base location, newest
-- first. Same public fields as public_blips plus distance_m. Never exposes contact_phone or token
-- hashes. If the radius setting is missing (or the helper has no base location) nothing matches.
create or replace function public.blips_in_my_area()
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
  distance_m double precision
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
    st_distance(b.location, v_base)
  from public.blips b
  where b.status in ('open', 'responding')
    and st_dwithin(b.location, v_base, v_radius)
  order by b.created_at desc;
end $$;

revoke execute on function public.blips_in_my_area() from public, anon;
grant execute on function public.blips_in_my_area() to authenticated;
