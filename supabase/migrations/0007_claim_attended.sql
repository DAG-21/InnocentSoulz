-- Claim and attended rules.

-- Single place that decides who may act on blips. Verification gating is deferred
-- (every signed-up helper acts in v1); add the status check here, and only here, later.
create or replace function public.current_helper_id() returns uuid
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  select h.id into v_id from public.helpers h where h.id = auth.uid();
  if v_id is null then
    raise exception 'only helpers can do this' using errcode = '42501';
  end if;
  return v_id;
end $$;

revoke execute on function public.current_helper_id() from public, anon, authenticated;
grant execute on function public.current_helper_id() to service_role;

-- Records that the calling helper is responding. Idempotent. Never reopens an attended blip.
create or replace function public.claim_blip(p_blip_id uuid) returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_helper uuid := public.current_helper_id();
  v_status text;
begin
  select status into v_status from public.blips where id = p_blip_id for update;
  if not found then
    raise exception 'blip not found' using errcode = 'P0002';
  end if;
  if v_status = 'attended' then
    return;
  end if;
  insert into public.blip_responses (blip_id, helper_id) values (p_blip_id, v_helper)
    on conflict (blip_id, helper_id) do nothing;
  update public.blips set status = 'responding' where id = p_blip_id and status = 'open';
end $$;

-- Marks a blip attended. The first call wins; later calls change nothing.
-- The row lock makes concurrent first calls end with one consistent record.
create or replace function public.mark_attended(p_blip_id uuid, p_note text default null) returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_helper uuid := public.current_helper_id();
  v_status text;
begin
  select status into v_status from public.blips where id = p_blip_id for update;
  if not found then
    raise exception 'blip not found' using errcode = 'P0002';
  end if;
  if v_status = 'attended' then
    return;
  end if;
  update public.blips
    set status = 'attended', attended_by = v_helper, attended_at = now(), attended_note = p_note
    where id = p_blip_id;
end $$;

revoke execute on function public.claim_blip(uuid) from public, anon;
revoke execute on function public.mark_attended(uuid, text) from public, anon;
grant execute on function public.claim_blip(uuid) to authenticated, service_role;
grant execute on function public.mark_attended(uuid, text) to authenticated, service_role;

-- Deleting a helper (or their auth user) must not fail because they attended a blip.
alter table public.blips drop constraint blips_attended_by_fkey;
alter table public.blips add constraint blips_attended_by_fkey
  foreign key (attended_by) references public.helpers (id) on delete set null;
