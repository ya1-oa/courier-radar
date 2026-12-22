-- Accept, picked up, finished. Picked up is its own step again; finishing without it stays valid.
-- 'next' (the iPhone Shortcut) is unchanged: accept, then finish.
alter table public.offer_events drop constraint if exists offer_events_event_check;
alter table public.offer_events add constraint offer_events_event_check check (event in ('observed','accepted','arrived','picked_up','dropoff','delivered','passed','rejected','cancelled','undo_delivered','undo_accepted','undo_rejected','undo_picked_up'));
CREATE OR REPLACE FUNCTION public.radar_order(p_driver text, p_action text, p_offer jsonb DEFAULT '{}'::jsonb, p_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare o public.offers%rowtype; b uuid; t timestamptz:=clock_timestamp(); a text:=lower(p_action); prev text; dup boolean:=false; target text; recent_accept timestamptz; glat double precision; glng double precision;
begin
 if p_driver is null or length(p_driver)<8 then raise exception 'Invalid driver'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_driver,0));
 if jsonb_typeof(p_offer->'lat')='number' and jsonb_typeof(p_offer->'lng')='number' then
 glat:=(p_offer->>'lat')::double precision; glng:=(p_offer->>'lng')::double precision;
 if not (glat between -90 and 90 and glng between -180 and 180) or (glat=0 and glng=0) then glat:=null; glng:=null; end if;
 end if;
 if a='undo' then
 select * into o from public.offers where driver_id=p_driver and id=p_id;
 if not found then return jsonb_build_object('error','Select an order to undo'); end if;
 prev:=o.state;
 target:=case when prev in ('delivered','completed') then case when (select event from public.offer_events where offer_id=o.id and event in ('picked_up','undo_picked_up') order by captured_at desc limit 1)='picked_up' then 'picked_up' else 'accepted' end when prev='picked_up' then 'accepted' when prev in ('accepted','rejected') then 'observed' else null end;
 if target is null then return jsonb_build_object('error','Nothing to undo'); end if;
 if target='observed' and exists(select 1 from public.offers where driver_id=p_driver and state='observed' and id<>o.id and captured_at>o.captured_at) then return jsonb_build_object('error','A newer offer is pending'); end if;
 update public.offers set state=target,final_payout=null where id=o.id;
 insert into public.offer_events(offer_id,driver_id,event,captured_at,lat,lng) values(o.id,p_driver,case when prev='picked_up' then 'undo_picked_up' when target<>'observed' then 'undo_delivered' when prev='rejected' then 'undo_rejected' else 'undo_accepted' end,t,glat,glng);
 update public.batches set state=case when target<>'observed' then 'active' else 'observed' end,completed_at=null,final_payout=null where id=o.batch_id and driver_id=p_driver;
 return jsonb_build_object('id',o.id,'state',target,'previousState',prev,'persisted',true);
 end if;
 if a='capture' then
   if coalesce((p_offer->>'payout')::numeric,0)<=0 or coalesce((p_offer->>'eta_minutes')::integer,0)<=0 then raise exception 'Invalid offer'; end if;
   select * into o from public.offers where driver_id=p_driver and captured_at>=t-interval '90 seconds' and state in ('observed','accepted') and payout=(p_offer->>'payout')::numeric and eta_minutes=(p_offer->>'eta_minutes')::integer and miles is not distinct from (p_offer->>'miles')::numeric and lower(coalesce(merchant,''))=lower(coalesce(p_offer->>'merchant','')) order by captured_at desc limit 1;
   if found then dup:=true;
   else
     -- A newer capture supersedes unconfirmed offers, not a confirmed rejection.
     with superseded as (update public.offers set state='passed' where driver_id=p_driver and state='observed' returning id)
     insert into public.offer_events(offer_id,driver_id,event,captured_at) select id,p_driver,'passed',t from superseded;
     insert into public.batches(driver_id,state,offered_payout,offered_miles,order_count,started_at) values(p_driver,'observed',(p_offer->>'payout')::numeric,(p_offer->>'miles')::numeric,greatest(1,coalesce((p_offer->>'stack_count')::integer,1)),t) returning id into b;
     insert into public.offers(driver_id,source,captured_at,payout,miles,eta_minutes,merchant,is_shop,item_count,parser_confidence,raw_text,vehicle,offer_kind,stack_count,batch_id,state,lat,lng)
     values(p_driver,'uber_eats',t,(p_offer->>'payout')::numeric,(p_offer->>'miles')::numeric,(p_offer->>'eta_minutes')::integer,p_offer->>'merchant',coalesce((p_offer->>'is_shop')::boolean,false),(p_offer->>'item_count')::integer,(p_offer->>'parser_confidence')::numeric,p_offer->>'raw_text',coalesce(p_offer->>'vehicle','ebike'),coalesce(p_offer->>'offer_kind','single'),greatest(1,coalesce((p_offer->>'stack_count')::integer,1)),b,'observed',glat,glng) returning * into o;
     insert into public.offer_events(offer_id,driver_id,event,captured_at,lat,lng) values(o.id,p_driver,'observed',t,glat,glng);
   end if;
   return jsonb_build_object('id',o.id,'state',o.state,'duplicate',dup,'persisted',true,'capturedAt',o.captured_at,'batchId',o.batch_id);
 end if;
 if a in ('finished','finish','completed') then a:='delivered'; end if;
 if a='pickup' then a:='picked_up'; end if;
 if a in ('accept','arrived') then a:='accepted'; end if;
 if a in ('skip','decline','passed') then a:='rejected'; end if;
 if a not in ('next','accepted','picked_up','delivered','rejected','cancelled') then return jsonb_build_object('error','Unknown action'); end if;
 if p_id is not null then select * into o from public.offers where driver_id=p_driver and id=p_id;
 elsif a in ('accepted','rejected') then select * into o from public.offers where driver_id=p_driver and state='observed' and captured_at>=t-interval '60 seconds' order by captured_at desc limit 1;
 elsif a='picked_up' then select * into o from public.offers where driver_id=p_driver and state in ('accepted','arrived') and captured_at>=t-interval '12 hours' order by captured_at asc limit 1;
 elsif a in ('delivered','cancelled') then select * into o from public.offers where driver_id=p_driver and state in ('accepted','arrived','picked_up') and captured_at>=t-interval '12 hours' order by captured_at asc limit 1;
 else select * into o from public.offers where driver_id=p_driver and ((state='observed' and captured_at>=t-interval '60 seconds') or (state in ('accepted','arrived','picked_up') and captured_at>=t-interval '12 hours')) order by case when state='observed' then 0 else 1 end,captured_at desc limit 1;
 end if;
 if o.id is null then return jsonb_build_object('error','No matching order. Scan an offer or open Radar first.'); end if;
 prev:=o.state;
 -- A screenshot/Shortcut cannot identify which of two separate accepted offers was delivered.
 if p_id is null and a in ('next','picked_up','delivered','cancelled') and prev in ('accepted','arrived','picked_up') and exists(
   select 1 from public.offers x where x.driver_id=p_driver and x.id<>o.id
   and x.state in ('accepted','arrived','picked_up') and x.captured_at>=t-interval '12 hours'
 ) then return jsonb_build_object('error','Multiple deliveries. Select the order in Radar.','label','SELECT ORDER','persisted',false); end if;
 if prev='observed' and a in ('next','accepted') and o.captured_at<t-interval '60 seconds' then return jsonb_build_object('error','Offer expired; retained in history'); end if;
 target:=case when a='next' then case when prev='observed' then 'accepted' when prev in ('accepted','arrived','picked_up') then 'delivered' else null end else a end;
 if p_id is null and a='next' and prev in ('accepted','arrived','picked_up') and exists(
   select 1 from public.offer_events where driver_id=p_driver and event in ('delivered','undo_delivered') and captured_at>t-interval '5 seconds'
 ) then return jsonb_build_object('error','Recent correction or finish. Check the active order.','label','CHECK ORDER','persisted',false); end if;
 if a='next' and prev='accepted' then
   select max(captured_at) into recent_accept from public.offer_events where offer_id=o.id and event='accepted';
   if recent_accept>t-interval '5 seconds' then target:='accepted'; end if;
 end if;
 -- A double tap on Picked up must not also finish the order.
 if target='delivered' and prev='picked_up' and exists(select 1 from public.offer_events where offer_id=o.id and event='picked_up' and captured_at>t-interval '4 seconds') then target:='picked_up'; end if;
 if target=prev or (target='accepted' and prev in ('arrived','picked_up')) or (target='delivered' and prev='completed') then return jsonb_build_object('id',o.id,'state',prev,'duplicate',true,'persisted',true,'nextAction',case when prev in ('accepted','arrived','picked_up') then 'FINISHED' else null end); end if;
 if not ((prev='observed' and target in ('accepted','rejected')) or (prev in ('accepted','arrived') and target='picked_up') or (prev in ('accepted','arrived','picked_up') and target in ('delivered','cancelled'))) then return jsonb_build_object('error','Action does not match this order','currentState',prev); end if;
 if target='accepted' and o.offer_kind='addon' then
 select x.batch_id into b from public.offers x where x.driver_id=p_driver and x.id<>o.id and x.state in ('accepted','arrived','picked_up') and x.batch_id is not null order by x.captured_at desc limit 1;
 if b is not null and b<>o.batch_id then
 update public.offers set batch_id=b where id=o.id;
 update public.batches set state='cancelled' where id=o.batch_id and driver_id=p_driver;
 o.batch_id:=b;
 end if;
 end if;
 update public.offers set state=target,final_payout=case when target='delivered' then coalesce(final_payout,payout) else final_payout end where id=o.id;
 insert into public.offer_events(offer_id,driver_id,event,captured_at,lat,lng) values(o.id,p_driver,target,t,glat,glng);
 if o.batch_id is not null then
 update public.batches set state=case when exists(select 1 from public.offers x where x.batch_id=o.batch_id and x.state in ('accepted','arrived','picked_up')) then 'active' when target='delivered' then 'completed' else target end,
 completed_at=case when target='delivered' and not exists(select 1 from public.offers x where x.batch_id=o.batch_id and x.state in ('accepted','arrived','picked_up')) then t else null end,
 final_payout=(select sum(x.final_payout) from public.offers x where x.batch_id=o.batch_id and x.state='delivered'),
 offered_payout=(select sum(x.payout) from public.offers x where x.batch_id=o.batch_id),
 offered_miles=(select sum(x.miles) from public.offers x where x.batch_id=o.batch_id),
 order_count=(select sum(x.stack_count) from public.offers x where x.batch_id=o.batch_id)
 where id=o.batch_id and driver_id=p_driver;
 end if;
 return jsonb_build_object('id',o.id,'state',target,'previousState',prev,'event',target,'persisted',true,'capturedAt',t,'batchId',o.batch_id,'nextAction',case when target in ('accepted','picked_up') then 'FINISHED' else null end);
end $function$
;
