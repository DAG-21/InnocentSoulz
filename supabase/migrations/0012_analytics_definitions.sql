-- Analytics fixes: one definition of "attended" and guarded durations.
--
-- "Attended" always means status = 'attended' (the attended rate and the attended count). The time-to-attended
-- median additionally requires attended_at is not null, and the number of blips it used is attended_timed.
-- Negative durations (data errors: response or attended_at before created_at) are excluded from both medians
-- and from their counts. Blips without a response are excluded from the first-response median.

drop function if exists public.analytics_response_time(int);

create function public.analytics_response_time(p_days int default 30)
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
    )
    select count(*)::int,
           (count(*) filter (where w.first_min >= 0))::int,
           (count(*) filter (where w.status = 'attended'))::int,
           (count(*) filter (where w.attended_min >= 0))::int,
           (percentile_cont(0.5) within group (order by w.first_min) filter (where w.first_min >= 0))::float8,
           (percentile_cont(0.5) within group (order by w.attended_min) filter (where w.attended_min >= 0))::float8
    from w;
end $$;

revoke execute on function public.analytics_response_time(int) from public, anon;
grant execute on function public.analytics_response_time(int) to authenticated;
