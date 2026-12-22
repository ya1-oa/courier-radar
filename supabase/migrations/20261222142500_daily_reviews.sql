create table if not exists public.daily_reviews (
  driver_id text not null, day date not null, tier text, score integer,
  metrics jsonb not null default '{}'::jsonb, review jsonb not null default '{}'::jsonb,
  sessions jsonb not null default '{}'::jsonb, ai jsonb, adjustments jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (driver_id, day)
);
alter table public.daily_reviews enable row level security;
revoke all on public.daily_reviews from public,anon,authenticated;
grant select,insert,update on public.daily_reviews to service_role;
