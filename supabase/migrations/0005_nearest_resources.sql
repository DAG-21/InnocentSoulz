-- Nearest public resources (clinics, ambulances, ...) to a point. No radius limit.
-- Security invoker: the resources table is already publicly readable via RLS, so
-- anon and authenticated callers see exactly what they could select directly.
create or replace function public.nearest_resources(
  p_lat float8,
  p_lng float8,
  p_max int default 10
)
returns table (
  id uuid,
  type text,
  name text,
  phone text,
  address text,
  lat float8,
  lng float8,
  distance_m float8
)
language plpgsql stable
set search_path = public, extensions
as $$
declare
  v_point geography;
begin
  if p_lat is null or p_lng is null
     or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'coordinates out of range' using errcode = '22023';
  end if;
  v_point := st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography;
  return query
    select r.id, r.type, r.name, r.phone, r.address,
           st_y(r.location::geometry), st_x(r.location::geometry),
           st_distance(r.location, v_point)
    from public.resources r
    where r.location is not null
    order by r.location <-> v_point
    limit greatest(1, least(coalesce(p_max, 10), 50));
end
$$;

revoke execute on function public.nearest_resources(float8, float8, int) from public;
grant execute on function public.nearest_resources(float8, float8, int) to anon, authenticated, service_role;
