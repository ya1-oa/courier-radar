-- Two ways an order used to be lost: taken in Uber after Radar's one-minute Accept button went, and never captured at all.
create or replace function public.radar_took(p_driver text,p_id uuid) returns jsonb language plpgsql set search_path to '' as $f$
declare o public.offers%rowtype;t timestamptz:=clock_timestamp();b uuid;old uuid;
begin
 if p_driver is null or length(p_driver)<8 then raise exception 'Invalid driver'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_driver,0));
 select * into o from public.offers where driver_id=p_driver and id=p_id;
 if not found then return jsonb_build_object('error','That offer is not here','persisted',false); end if;
 if o.state in ('accepted','arrived','picked_up') then return jsonb_build_object('id',o.id,'state',o.state,'duplicate',true,'persisted',true); end if;
 if o.state not in ('observed','passed') or o.captured_at<t-interval '12 hours' then return jsonb_build_object('error','That offer can no longer be added','currentState',o.state,'persisted',false); end if;
 -- Radar marked it passed by itself when the next offer came. It was taken, so that mark goes.
 delete from public.offer_events where offer_id=o.id and event='passed';
 old:=o.batch_id;
 select x.batch_id into b from public.offers x where x.driver_id=p_driver and x.id<>o.id and x.state in ('accepted','arrived','picked_up') and x.batch_id is not null order by x.captured_at desc limit 1;
 if o.offer_kind='addon' and b is not null and b is distinct from old then o.batch_id:=b; else b:=null; end if;
 update public.offers set state='accepted',batch_id=o.batch_id where id=o.id;
 if b is not null then update public.batches set state='cancelled' where id=old and driver_id=p_driver; end if;
 -- Uber gives under a minute to answer, so it was taken just after it appeared, not when this button was tapped.
 insert into public.offer_events(offer_id,driver_id,event,captured_at) values(o.id,p_driver,'accepted',least(t,o.captured_at+interval '10 seconds'));
 update public.batches set state='active',completed_at=null,
  offered_payout=(select sum(x.payout) from public.offers x where x.batch_id=o.batch_id),
  offered_miles=(select sum(x.miles) from public.offers x where x.batch_id=o.batch_id),
  order_count=(select sum(x.stack_count) from public.offers x where x.batch_id=o.batch_id) where id=o.batch_id and driver_id=p_driver;
 return jsonb_build_object('id',o.id,'state','accepted','event','accepted','persisted',true,'batchId',o.batch_id);
end $f$;
create or replace function public.radar_missed(p_driver text,p_payout numeric,p_merchant text default null) returns jsonb language plpgsql set search_path to '' as $f$
declare t timestamptz:=clock_timestamp();s timestamptz;b uuid;i uuid;
begin
 if p_driver is null or length(p_driver)<8 then raise exception 'Invalid driver'; end if;
 if p_payout is null or p_payout<=0 or p_payout>300 then return jsonb_build_object('error','Enter what it paid','persisted',false); end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_driver,0));
 -- With orders in hand, the one Radar never saw came first. Otherwise it is new.
 select min(x.captured_at)-interval '1 minute' into s from public.offers x where x.driver_id=p_driver and x.state in ('accepted','arrived','picked_up') and x.captured_at>t-interval '12 hours';
 s:=greatest(coalesce(s,t),coalesce((select max(started_at) from public.shifts where driver_id=p_driver and ended_at is null),t-interval '12 hours'));
 insert into public.batches(driver_id,state,offered_payout,order_count,started_at) values(p_driver,'active',p_payout,1,s) returning id into b;
 -- No miles or minutes: it counts as pay and as busy time, and teaches the networks nothing false.
 insert into public.offers(driver_id,source,captured_at,payout,merchant,batch_id,state) values(p_driver,'manual',s,p_payout,coalesce(nullif(left(trim(p_merchant),60),''),'Missed order'),b,'accepted') returning id into i;
 insert into public.offer_events(offer_id,driver_id,event,captured_at) values(i,p_driver,'accepted',s);
 return jsonb_build_object('id',i,'state','accepted','event','accepted','persisted',true,'batchId',b);
end $f$;
revoke all on function public.radar_took(text,uuid) from public,anon,authenticated;
revoke all on function public.radar_missed(text,numeric,text) from public,anon,authenticated;
grant execute on function public.radar_took(text,uuid) to service_role;
grant execute on function public.radar_missed(text,numeric,text) to service_role;
