-- Only the server reads/writes the restaurant cache. Preserve existing driver data.
alter table public.restaurant_merchants enable row level security;
revoke all on public.restaurant_merchants, public.recommendation_logs from anon, authenticated;
grant select,insert,update on public.restaurant_merchants, public.recommendation_logs to service_role;
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
create schema if not exists radar_private;
revoke all on schema radar_private from public, anon, authenticated;
create table if not exists radar_private.tickets (
  ticket uuid primary key default gen_random_uuid(),
  issued timestamptz not null default clock_timestamp(),
  probe boolean not null
);
alter table radar_private.tickets enable row level security;
-- Single-use, short-lived scheduler tickets. No client credentials in cron or in the URL.
create or replace function public.radar_claim_tick(p_ticket uuid)
returns jsonb language sql security definer set search_path = '' as $$
 delete from radar_private.tickets where ticket=p_ticket and issued>now()-interval '90 seconds'
 returning jsonb_build_object('probe',probe)
$$;
revoke execute on function public.radar_claim_tick(uuid) from public, anon, authenticated;
grant execute on function public.radar_claim_tick(uuid) to service_role;
create or replace function radar_private.tick(probe_only boolean default false)
returns bigint language plpgsql security definer set search_path = '' as $$
declare token uuid; request_id bigint;
begin
 delete from radar_private.tickets where issued<now()-interval '2 minutes';
 if not probe_only and not exists(select 1 from public.shifts where ended_at is null) then return null; end if;
 insert into radar_private.tickets(probe) values(probe_only) returning ticket into token;
 select net.http_post(url:='https://delivery-intelligence-ten.vercel.app/api/settings?resource=minute',
  body:=jsonb_build_object('ticket',token),timeout_milliseconds:=25000) into request_id;
 return request_id;
end $$;
revoke execute on function radar_private.tick(boolean) from public,anon,authenticated;
create unique index if not exists minute_model_once on public.recommendation_logs
 (driver_id, (evidence->>'minuteKey')) where context='minute_model' and evidence ? 'minuteKey';
create index if not exists radar_history_time on public.recommendation_logs(driver_id,context,created_at desc);
