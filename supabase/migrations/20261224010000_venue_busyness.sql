-- Usual busyness of the restaurants a rider picks up from, by hour of the week, from BestTime. Server access only.
create table if not exists public.venue_busyness (
  driver_id text not null, rank smallint not null, name text not null, address text not null,
  lat double precision not null, lng double precision not null,
  status text not null default 'waiting' check (status in ('waiting','done','failed')), note text,
  venue_id text, found_name text, found_lat double precision, found_lng double precision,
  week jsonb, fetched_at timestamptz, primary key (driver_id, rank));
alter table public.venue_busyness enable row level security;
revoke all on public.venue_busyness from anon, authenticated;
grant select, insert, update, delete on public.venue_busyness to service_role;
