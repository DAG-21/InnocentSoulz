-- Admin place management: add, edit and move places, and accept the hospital and adoption kinds.
-- The resources table has no type check, so only the admin functions need to know the new kinds.

-- Creates a place (p_id null) or updates one. Returns its id. Moving the pin by more than about a metre drops the
-- "(map pin is approximate)" note from the address, because the admin has now confirmed the location.
create or replace function public.admin_save_resource(
  p_id uuid, p_type text, p_name text, p_phone text, p_address text, p_lat float8, p_lng float8
) returns uuid
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_name text := btrim(p_name);
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
  v_addr text := nullif(btrim(coalesce(p_address, '')), '');
  v_point extensions.geography;
  v_old extensions.geography;
  v_id uuid;
begin
  perform public.admin_require();
  if p_type not in ('volunteer', 'clinic', 'doctor', 'ambulance', 'ngo', 'hospital', 'adoption')
     or v_name is null or v_name = '' or length(v_name) > 200
     or length(coalesce(v_phone, '')) > 30 or length(coalesce(v_addr, '')) > 500
     or p_lat is null or p_lat not between -90 and 90
     or p_lng is null or p_lng not between -180 and 180 then
    raise exception 'invalid resource' using errcode = '22023';
  end if;
  v_point := st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography;

  if p_id is null then
    insert into public.resources (type, name, phone, address, location, source)
    values (p_type, v_name, v_phone, v_addr, v_point, 'admin')
    returning id into v_id;
    return v_id;
  end if;

  select r.location into v_old from public.resources r where r.id = p_id for update;
  if not found then
    raise exception 'resource not found' using errcode = 'P0002';
  end if;
  if v_old is null
     or abs(st_y(v_old::geometry) - p_lat) > 0.00001 or abs(st_x(v_old::geometry) - p_lng) > 0.00001 then
    v_addr := nullif(btrim(regexp_replace(coalesce(v_addr, ''), '\s*\(map pin is approximate\)\s*$', '')), '');
  end if;
  update public.resources
     set type = p_type, name = v_name, phone = v_phone, address = v_addr, location = v_point
   where id = p_id;
  return p_id;
end $$;

-- Same as 0010, with the two new kinds accepted.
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
    if (r ->> 'type') not in ('volunteer', 'clinic', 'doctor', 'ambulance', 'ngo', 'hospital', 'adoption')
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

revoke execute on function public.admin_save_resource(uuid, text, text, text, text, float8, float8) from public, anon;
grant execute on function public.admin_save_resource(uuid, text, text, text, text, float8, float8) to authenticated;
