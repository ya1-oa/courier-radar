-- The network that says how busy a moment is against the usual. Its weights come from the rider's own history, so they
-- stay here and never in the public repository.
create table if not exists public.when_models(
 driver_id text not null, version text not null, artifact jsonb not null, active boolean not null default false,
 notes jsonb, created_at timestamptz not null default now(), primary key(driver_id,version));
create unique index if not exists when_models_one_active on public.when_models(driver_id) where active;
alter table public.when_models enable row level security;
revoke all on public.when_models from public,anon,authenticated;
grant select,insert,update on public.when_models to service_role;
