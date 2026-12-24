-- Street corners around the rider, so a drop-off is found before the verdict. They show where the rider works, so they stay private.
create table if not exists public.street_corners(driver_id text not null, a text not null, b text not null, lat double precision not null, lng double precision not null, primary key(driver_id,a,b,lat,lng));
create table if not exists public.street_squares(driver_id text not null, square text not null, corners integer not null default 0, loaded_at timestamptz not null default now(), primary key(driver_id,square));
alter table public.street_corners enable row level security;
alter table public.street_squares enable row level security;
revoke all on public.street_corners, public.street_squares from public,anon,authenticated;
grant select,insert,update on public.street_corners, public.street_squares to service_role;
