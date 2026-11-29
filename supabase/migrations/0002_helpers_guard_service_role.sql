-- Let trusted server-side writers (service_role key, postgres, supabase_admin)
-- change helper status. Their JWT has no app_metadata, so is_admin() is false.
create or replace function public.helpers_guard_status() returns trigger
language plpgsql as $$
begin
  if new.status is distinct from old.status
     and not public.is_admin()
     and coalesce(auth.role(), '') <> 'service_role'
     and current_user not in ('postgres', 'supabase_admin', 'service_role') then
    raise exception 'only admins can change helper status' using errcode = '42501';
  end if;
  return new;
end $$;
