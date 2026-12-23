-- The rider's own Uber data export: deliveries, online time, extra pay, and one compact summary the model reads each minute.
create table public.uber_trips (
  driver_id text not null, accepted_at timestamptz not null, seq smallint not null default 0,
  requested_at timestamptz, arrived_pickup_at timestamptz, picked_up_at timestamptz, dropped_at timestamptz,
  accept_lat double precision, accept_lng double precision, pickup_lat double precision, pickup_lng double precision,
  to_pickup_miles numeric, delivery_miles numeric, base numeric, tip numeric, status text,
  imported_at timestamptz not null default now(), primary key (driver_id, accepted_at, seq));
create table public.uber_online (
  driver_id text not null, started_at timestamptz not null, ended_at timestamptz not null,
  state text not null check (state in ('open','enroute','ontrip')), primary key (driver_id, started_at, state));
create table public.uber_extra_pay (
  driver_id text not null, paid_on date not null, kind text not null, seq smallint not null default 0,
  amount numeric not null, period_start date, period_end date, primary key (driver_id, paid_on, kind, seq));
create table public.uber_profile (
  driver_id text primary key, summary jsonb not null, updated_at timestamptz not null default now());
alter table public.uber_trips enable row level security;
alter table public.uber_online enable row level security;
alter table public.uber_extra_pay enable row level security;
alter table public.uber_profile enable row level security;
revoke all on public.uber_trips, public.uber_online, public.uber_extra_pay, public.uber_profile from anon, authenticated;
grant select, insert, update, delete on public.uber_trips, public.uber_online, public.uber_extra_pay, public.uber_profile to service_role;
