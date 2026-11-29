-- Push tokens: validate the format on register, and let a helper unregister their own device.

-- Same behaviour as 0008, plus a length cap and an Expo token shape check (push_tokens is a shared
-- global table, so arbitrary strings must not get in).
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
  if length(p_token) > 200 or p_token !~ '^Expo(nent)?PushToken\[[^\]\s]+\]$' then
    raise exception 'invalid push token' using errcode = '22023';
  end if;
  insert into public.push_tokens (helper_id, token) values (v_helper, p_token)
    on conflict (token) do update set helper_id = excluded.helper_id;
end $$;

revoke execute on function public.register_push_token(text) from public, anon;
grant execute on function public.register_push_token(text) to authenticated;

-- Removes the calling helper's own row for this token (sign-out). Another helper's token, or an
-- unknown one, is left untouched and is not an error.
create or replace function public.unregister_push_token(p_token text) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_helper uuid := public.current_helper_id();
begin
  delete from public.push_tokens where token = p_token and helper_id = v_helper;
end $$;

revoke execute on function public.unregister_push_token(text) from public, anon;
grant execute on function public.unregister_push_token(text) to authenticated;
