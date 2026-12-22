-- One Uber offer can hold several orders. Each gets its own pickup and drop-off, with its own time and place.
alter table public.offers add column if not exists picked_stops smallint[] not null default '{}',add column if not exists dropped_stops smallint[] not null default '{}',add column if not exists merchants text[];
alter table public.offer_events add column if not exists stop smallint;
alter table public.offer_events drop constraint if exists offer_events_event_check;
alter table public.offer_events add constraint offer_events_event_check check (event in ('observed','accepted','arrived','picked_up','dropoff','delivered','passed','rejected','cancelled','undo_delivered','undo_accepted','undo_rejected','undo_picked_up','undo_dropoff'));
-- Stacks already under way when this lands had one shared pickup tap.
update public.offers o set picked_stops=(select array_agg(g::smallint) from generate_series(1,o.stack_count) g) where o.stack_count>1 and o.state='picked_up';

create or replace function public.radar_stop(p_driver text,p_id uuid,p_action text,p_stop integer default null,p_offer jsonb default '{}'::jsonb) returns jsonb language plpgsql security invoker set search_path='' as $fn$
declare o public.offers%rowtype;n integer;t timestamptz:=clock_timestamp();e record;ev text[]:='{}';st smallint[]:='{}';k integer;done smallint[];todo smallint[];r jsonb;whole boolean:=coalesce((p_offer->>'all')::boolean,false);glat double precision;glng double precision;
begin
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_driver,0));
 select * into o from public.offers where driver_id=p_driver and id=p_id;
 if not found then return jsonb_build_object('error','Select an order','persisted',false); end if;
 n:=least(9,greatest(1,coalesce(o.stack_count,1)));
 if jsonb_typeof(p_offer->'lat')='number' and jsonb_typeof(p_offer->'lng')='number' then glat:=(p_offer->>'lat')::double precision;glng:=(p_offer->>'lng')::double precision; end if;
 if p_action='undo' then
  -- Replay the steps, so undo always takes back the last one still standing.
  for e in select x.event,x.stop from public.offer_events x where x.offer_id=o.id order by x.captured_at loop
   if e.event in ('accepted','rejected','picked_up','dropoff','delivered','completed','cancelled') then ev:=ev||e.event;st:=array_append(st,e.stop);
   elsif e.event like 'undo\_%' and cardinality(ev)>0 then ev:=ev[1:cardinality(ev)-1];st:=st[1:cardinality(st)-1]; end if;
  end loop;
  k:=cardinality(ev);
  if o.state in ('accepted','arrived','picked_up') and k>0 and ev[k] in ('picked_up','dropoff') then
   if ev[k]='dropoff' then update public.offers set dropped_stops=array_remove(dropped_stops,st[k]) where id=o.id returning * into o;
   else update public.offers set picked_stops=case when st[k] is null then '{}' else array_remove(picked_stops,st[k]) end,state='accepted' where id=o.id returning * into o; end if;
   insert into public.offer_events(offer_id,driver_id,event,captured_at,lat,lng,stop) values(o.id,p_driver,'undo_'||ev[k],t,glat,glng,st[k]);
   return jsonb_build_object('id',o.id,'state',o.state,'event','undo_'||ev[k],'persisted',true,'stops',n,'picked',o.picked_stops,'dropped',o.dropped_stops);
  end if;
  r:=public.radar_order(p_driver,'undo',p_offer,p_id);
  if (r->>'persisted')::boolean and n>1 and r->>'state' in ('accepted','picked_up') then
   select coalesce(array_agg(st[i]),'{}') into done from generate_series(1,k) i where ev[i]='dropoff' and st[i] is not null;
   update public.offers set dropped_stops=done,state=case when cardinality(picked_stops)>=n then 'picked_up' else 'accepted' end where id=o.id returning * into o;
   r:=r||jsonb_build_object('state',o.state,'stops',n,'picked',o.picked_stops,'dropped',o.dropped_stops);
  end if;
  return r;
 end if;
 if p_action not in ('picked_up','dropoff') then return jsonb_build_object('error','Unknown action','persisted',false); end if;
 if o.state not in ('accepted','arrived','picked_up') then return jsonb_build_object('error','This order is not active','currentState',o.state,'persisted',false); end if;
 if p_stop is not null and p_stop not between 1 and n then return jsonb_build_object('error','No such order in this stack','persisted',false); end if;
 done:=case when p_action='picked_up' then o.picked_stops else o.dropped_stops end;
 select array_agg(g::smallint order by g) into todo from generate_series(1,n) g where g<>all(done);
 -- The Shortcut names no order. Two quick runs are one tap.
 if p_stop is null and not whole and exists(select 1 from public.offer_events x where x.offer_id=o.id and x.event in ('dropoff','picked_up') and x.captured_at>t-interval '5 seconds') then todo:=null; end if;
 if not whole and todo is not null then todo:=case when p_stop is null then todo[1:1] when p_stop=any(todo) then array[p_stop::smallint] else null end; end if;
 if todo is null then return jsonb_build_object('id',o.id,'state',o.state,'duplicate',true,'persisted',true,'stops',n,'picked',o.picked_stops,'dropped',o.dropped_stops); end if;
 if p_action='picked_up' then
  update public.offers set picked_stops=picked_stops||todo,state=case when cardinality(picked_stops||todo)>=n then 'picked_up' else 'accepted' end where id=o.id returning * into o;
 elsif cardinality(done||todo)>=n then
  -- The last drop-off finishes the offer through the usual path, which settles pay and the batch.
  for k in 1..cardinality(todo)-1 loop insert into public.offer_events(offer_id,driver_id,event,captured_at,lat,lng,stop) values(o.id,p_driver,'dropoff',clock_timestamp(),glat,glng,todo[k]); end loop;
  r:=public.radar_order(p_driver,'delivered',p_offer||'{"whole":true}'::jsonb,p_id);
  if (r->>'persisted')::boolean then
   update public.offers set dropped_stops=done||todo where id=o.id returning * into o;
   update public.offer_events set stop=todo[cardinality(todo)] where id=(select x.id from public.offer_events x where x.offer_id=o.id and x.event='delivered' order by x.captured_at desc limit 1);
  end if;
  return r||jsonb_build_object('stops',n,'picked',o.picked_stops,'dropped',o.dropped_stops);
 else update public.offers set dropped_stops=dropped_stops||todo where id=o.id returning * into o; end if;
 for k in 1..cardinality(todo) loop insert into public.offer_events(offer_id,driver_id,event,captured_at,lat,lng,stop) values(o.id,p_driver,p_action,clock_timestamp(),glat,glng,todo[k]); end loop;
 return jsonb_build_object('id',o.id,'state',o.state,'event',p_action,'persisted',true,'capturedAt',t,'stops',n,'picked',o.picked_stops,'dropped',o.dropped_stops,'nextAction','FINISHED');
end $fn$;
revoke execute on function public.radar_stop(text,uuid,text,integer,jsonb) from public,anon,authenticated;
grant execute on function public.radar_stop(text,uuid,text,integer,jsonb) to service_role;

-- Any path that does not name an order in the stack (the Shortcut, a screenshot, an older screen) now counts one at a time.
do $do$
declare d text:=pg_get_functiondef('public.radar_order(text,text,jsonb,uuid)'::regprocedure);p text[];
begin
 if position('public.radar_stop(' in d)>0 then return; end if;
 foreach p slice 1 in array array[
  [$q$ if target='accepted' and o.offer_kind='addon' then$q$,$q$ if o.stack_count>1 and target in ('picked_up','delivered') and not coalesce((p_offer->>'whole')::boolean,false) then return public.radar_stop(p_driver,o.id,case when target='delivered' then 'dropoff' else target end,null,p_offer); end if;
 if target='accepted' and o.offer_kind='addon' then$q$],
  [$q$if target='delivered' and prev='picked_up' and exists($q$,$q$if target='delivered' and prev='picked_up' and not coalesce((p_offer->>'whole')::boolean,false) and exists($q$]
 ] loop
  if (length(d)-length(replace(d,p[1],'')))<>length(p[1]) then raise exception 'No single match: %',p[1]; end if;
  d:=replace(d,p[1],p[2]);
 end loop;
 execute d;
end $do$;
