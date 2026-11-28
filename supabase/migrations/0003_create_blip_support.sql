-- Support tables for the create-blip edge function. Service-role / postgres only.

-- Fixed-window rate limiting. ip_hash is a salted hash; raw IPs are never stored.
create table public.rate_limits (
  ip_hash text not null,
  window_start timestamptz not null,
  count int not null default 0,
  primary key (ip_hash, window_start)
);

-- Idempotency record for reports merged into an existing blip (new blips carry
-- their key in blips.idempotency_key).
create table public.blip_merged_reports (
  idempotency_key text primary key,
  blip_id uuid not null references public.blips (id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.rate_limits enable row level security;
alter table public.blip_merged_reports enable row level security;
revoke all on public.rate_limits, public.blip_merged_reports from anon, authenticated;
