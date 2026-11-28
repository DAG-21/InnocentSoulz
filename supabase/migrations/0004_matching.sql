-- Radius matching and helper alerts.

-- Helpers whose base location is within the alert radius of a blip.
-- p_radius_m null means "use settings.alert_radius_m" (the fallback only applies
-- if the setting row has been deleted). Service role only: this exposes helper rows.
create or replace function public.helpers_within(p_blip_id uuid, p_radius_m int default null)
returns setof public.helpers
language sql stable
set search_path = public, extensions
as $$
  select h.*
  from public.helpers h
  join public.blips b on b.id = p_blip_id
  where h.status = 'verified'
    and h.base_location is not null
    and st_dwithin(
      h.base_location,
      b.location,
      coalesce(
        p_radius_m,
        (select (s.value #>> '{}')::float8 from public.settings s where s.key = 'alert_radius_m'),
        3000
      )
    )
$$;

revoke execute on function public.helpers_within(uuid, int) from public, anon, authenticated;
grant execute on function public.helpers_within(uuid, int) to service_role;

-- At most one "no helper in range" alert per blip, so notify retries are idempotent.
create unique index admin_alerts_no_helper_once
  on public.admin_alerts (blip_id) where kind = 'no_helper_in_range';
