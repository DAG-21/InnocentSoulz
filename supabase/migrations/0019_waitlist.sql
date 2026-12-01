-- "Notify me" list for the coming-soon page at animalrescue.online.
-- Nobody can read or write the table directly (RLS on, no policies). Visitors sign up through join_waitlist(),
-- which checks the address, ignores bots that fill the hidden field, and stops accepting signups if more than
-- 300 arrive in an hour (a flood guard). Read the list as an admin in the Supabase SQL editor or via the CLI.

create table public.waitlist (
  id uuid primary key default gen_random_uuid(),
  email text not null check (length(email) between 5 and 254),
  created_at timestamptz not null default now()
);
create unique index waitlist_email_unique on public.waitlist (lower(email));
alter table public.waitlist enable row level security;
revoke all on public.waitlist from public, anon, authenticated;

create or replace function public.join_waitlist(p_email text, p_website text default '') returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
begin
  -- The hidden "website" field is for bots: pretend it worked and store nothing.
  if btrim(coalesce(p_website, '')) <> '' then
    return;
  end if;
  if length(v_email) not between 5 and 254 or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]{2,}$' then
    raise exception 'invalid email' using errcode = '22023';
  end if;
  if (select count(*) from public.waitlist where created_at > now() - interval '1 hour') >= 300 then
    raise exception 'busy' using errcode = '53400';
  end if;
  insert into public.waitlist (email) values (v_email) on conflict (lower(email)) do nothing;
end $$;

revoke execute on function public.join_waitlist(text, text) from public;
grant execute on function public.join_waitlist(text, text) to anon, authenticated;
