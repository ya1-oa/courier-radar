-- Private model store. Artefacts describe where and when the rider works: service role only.
create table public.ml_models(
 version text primary key,
 driver_id text not null,
 dataset text not null,
 status text not null check (status in ('challenger','champion','retired')),
 passed boolean not null,
 artifact jsonb not null,
 created_at timestamptz not null default now(),
 promoted_at timestamptz,
 -- A model that failed validation can be watched in shadow mode. It can never decide anything.
 constraint ml_champion_passed check (status<>'champion' or passed)
);
create unique index ml_one_active on public.ml_models(driver_id,status) where status in ('champion','challenger');
alter table public.ml_models enable row level security;
revoke all on public.ml_models from public,anon,authenticated;
grant select,insert,update on public.ml_models to service_role;

create function public.ml_register(artifact jsonb) returns text language plpgsql security invoker set search_path='' as $$
declare d text;v text:=artifact->>'version';
begin
 select o.driver_id into strict d from (select distinct driver_id from public.offers) o;
 update public.ml_models set status='retired' where driver_id=d and status='challenger';
 insert into public.ml_models(version,driver_id,dataset,status,passed,artifact)
 values(v,d,artifact->>'dataset','challenger',jsonb_array_length(artifact->'reasons')=0,artifact);
 return v;
end $$;
create function public.ml_promote(model text) returns text language plpgsql security invoker set search_path='' as $$
declare d text;ok boolean;
begin
 select driver_id,passed into strict d,ok from public.ml_models where version=model for update;
 if not ok then raise exception 'Model % failed validation',model; end if;
 update public.ml_models set status='retired' where driver_id=d and status='champion';
 update public.ml_models set status='champion',promoted_at=now() where version=model;
 return model;
end $$;
-- Back to the previous champion, or to no champion, which means the statistical models decide alone.
create function public.ml_rollback() returns text language plpgsql security invoker set search_path='' as $$
declare cur public.ml_models;prev text;
begin
 select * into strict cur from public.ml_models where status='champion' for update;
 update public.ml_models set status='retired' where version=cur.version;
 select version into prev from public.ml_models where driver_id=cur.driver_id and status='retired' and passed and promoted_at<cur.promoted_at order by promoted_at desc limit 1;
 if prev is not null then update public.ml_models set status='champion' where version=prev; end if;
 return prev;
end $$;
revoke execute on function public.ml_register(jsonb),public.ml_promote(text),public.ml_rollback() from public,anon,authenticated;
grant execute on function public.ml_register(jsonb),public.ml_promote(text),public.ml_rollback() to service_role;
