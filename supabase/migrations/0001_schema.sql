-- InnocentSoulz v1 schema and row-level security.

create extension if not exists postgis with schema extensions;

-- ---------------------------------------------------------------- helpers
-- Admins carry app_metadata.role = 'admin' in their JWT. The top-level "role"
-- claim is the Postgres role and cannot be used for this.
create or replace function public.is_admin() returns boolean
language sql stable as $$
  select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
$$;

-- ---------------------------------------------------------------- tables
create table public.helpers (
  id uuid primary key references auth.users (id) on delete cascade,
  type text not null check (type in ('volunteer', 'clinic', 'doctor', 'ambulance', 'ngo')),
  name text not null,
  phone text not null,
  base_location extensions.geography(Point, 4326),
  services text[] not null default '{}',
  hours text,
  -- Verification is deferred: helpers default to 'verified' in v1.
  status text not null default 'verified' check (status in ('pending', 'verified', 'rejected')),
  created_at timestamptz not null default now()
);

create table public.blips (
  id uuid primary key default gen_random_uuid(),
  location extensions.geography(Point, 4326) not null,
  animal_type text not null,
  need text not null check (need in ('injured', 'sick', 'trapped', 'abandoned', 'other')),
  description text,
  contact_phone text,
  status text not null default 'open' check (status in ('open', 'responding', 'attended')),
  -- One hash per reporter, including reporters merged into an existing blip.
  tracking_token_hashes text[] not null default '{}',
  idempotency_key text unique,
  created_at timestamptz not null default now(),
  attended_by uuid references public.helpers (id),
  attended_at timestamptz,
  attended_note text,
  flagged_stale boolean not null default false,
  report_count int not null default 1
);

create table public.blip_photos (
  id uuid primary key default gen_random_uuid(),
  blip_id uuid not null references public.blips (id) on delete cascade,
  path text not null,
  kind text not null check (kind in ('animal', 'surroundings'))
);

create table public.blip_responses (
  blip_id uuid not null references public.blips (id) on delete cascade,
  helper_id uuid not null references public.helpers (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (blip_id, helper_id)
);

create table public.push_tokens (
  id uuid primary key default gen_random_uuid(),
  helper_id uuid not null references public.helpers (id) on delete cascade,
  token text not null unique
);

create table public.resources (
  id uuid primary key default gen_random_uuid(),
  type text not null,
  name text not null,
  phone text,
  address text,
  location extensions.geography(Point, 4326),
  source text
);

create table public.admin_alerts (
  id uuid primary key default gen_random_uuid(),
  blip_id uuid references public.blips (id) on delete cascade,
  kind text not null,
  created_at timestamptz not null default now(),
  resolved boolean not null default false
);

create table public.settings (
  key text primary key,
  value jsonb not null
);

insert into public.settings (key, value) values
  ('alert_radius_m', '3000'),
  ('duplicate_radius_m', '50');

-- ---------------------------------------------------------------- indexes
create index helpers_base_location_gix on public.helpers using gist (base_location);
create index blips_location_gix on public.blips using gist (location);
create index resources_location_gix on public.resources using gist (location);
create index blip_photos_blip_id_idx on public.blip_photos (blip_id);
create index blip_responses_helper_id_idx on public.blip_responses (helper_id);
create index push_tokens_helper_id_idx on public.push_tokens (helper_id);

-- ---------------------------------------------------------------- public view
-- Runs with owner rights so anon never needs access to the blips table.
-- Deliberately omits contact_phone, tracking_token_hashes and idempotency_key.
create view public.public_blips as
select
  b.id,
  extensions.st_y(b.location::extensions.geometry) as lat,
  extensions.st_x(b.location::extensions.geometry) as lng,
  b.animal_type,
  b.need,
  b.description,
  b.status,
  b.created_at,
  coalesce(
    (select array_agg(p.path order by p.path) from public.blip_photos p where p.blip_id = b.id),
    '{}'::text[]
  ) as photo_paths
from public.blips b;

-- ---------------------------------------------------------------- grants
-- Start from nothing: new tables are exposed to API roles by default.
revoke all on all tables in schema public from anon, authenticated;

grant select on public.public_blips, public.resources, public.settings to anon, authenticated;

grant select, insert, update on public.helpers to authenticated;
grant select, insert on public.blip_responses to authenticated;
grant select, insert, delete on public.push_tokens to authenticated;
-- Admin-only access, enforced by is_admin() policies below.
grant select, insert, update, delete on public.blips, public.blip_photos, public.admin_alerts
  to authenticated;
grant update, delete on public.blip_responses to authenticated;
grant delete on public.helpers to authenticated;
grant insert, update, delete on public.resources, public.settings to authenticated;

-- ---------------------------------------------------------------- RLS
alter table public.helpers enable row level security;
alter table public.blips enable row level security;
alter table public.blip_photos enable row level security;
alter table public.blip_responses enable row level security;
alter table public.push_tokens enable row level security;
alter table public.resources enable row level security;
alter table public.admin_alerts enable row level security;
alter table public.settings enable row level security;

-- helpers: own row only; admins everything
create policy helpers_select on public.helpers for select to authenticated
  using (id = auth.uid() or public.is_admin());
create policy helpers_insert on public.helpers for insert to authenticated
  with check (public.is_admin() or (id = auth.uid() and status = 'verified'));
create policy helpers_update on public.helpers for update to authenticated
  using (id = auth.uid() or public.is_admin())
  with check (id = auth.uid() or public.is_admin());
create policy helpers_delete on public.helpers for delete to authenticated
  using (public.is_admin());

-- a helper may never change their own status; only admins may
create function public.helpers_guard_status() returns trigger
language plpgsql as $$
begin
  if new.status is distinct from old.status and not public.is_admin() then
    raise exception 'only admins can change helper status' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger helpers_guard_status before update on public.helpers
  for each row execute function public.helpers_guard_status();

-- blips, photos, alerts: admin only for direct table access
create policy blips_admin on public.blips for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy blip_photos_admin on public.blip_photos for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy admin_alerts_admin on public.admin_alerts for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- blip_responses: helpers read and create their own; admins everything
create policy blip_responses_select on public.blip_responses for select to authenticated
  using (helper_id = auth.uid() or public.is_admin());
create policy blip_responses_insert on public.blip_responses for insert to authenticated
  with check (helper_id = auth.uid() or public.is_admin());
create policy blip_responses_admin_update on public.blip_responses for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy blip_responses_admin_delete on public.blip_responses for delete to authenticated
  using (public.is_admin());

-- push_tokens: own tokens only
create policy push_tokens_own on public.push_tokens for all to authenticated
  using (helper_id = auth.uid() or public.is_admin())
  with check (helper_id = auth.uid() or public.is_admin());

-- resources and settings: readable by anyone, writable by admins
create policy resources_read on public.resources for select to anon, authenticated
  using (true);
create policy resources_admin_insert on public.resources for insert to authenticated
  with check (public.is_admin());
create policy resources_admin_update on public.resources for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy resources_admin_delete on public.resources for delete to authenticated
  using (public.is_admin());

create policy settings_read on public.settings for select to anon, authenticated
  using (true);
create policy settings_admin_insert on public.settings for insert to authenticated
  with check (public.is_admin());
create policy settings_admin_update on public.settings for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy settings_admin_delete on public.settings for delete to authenticated
  using (public.is_admin());

-- ---------------------------------------------------------------- storage
-- Public read so the map can show photos by path. Uploads go through edge
-- functions with the service role; there are no client write policies.
insert into storage.buckets (id, name, public)
values ('blip-photos', 'blip-photos', true)
on conflict (id) do nothing;
