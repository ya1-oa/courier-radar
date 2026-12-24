-- "Next" went from accepted straight to finished. It now goes accepted, picked up, finished, one step a run. A stack from
-- one restaurant is picked up whole; a stack from several is picked up one restaurant at a time.
do $do$
declare d text:=pg_get_functiondef('public.radar_order(text,text,jsonb,uuid)'::regprocedure);n text;
begin
 n:=replace(d,$a$when prev in ('accepted','arrived','picked_up') then 'delivered' else null end$a$,$a$when prev in ('accepted','arrived') then 'picked_up' when prev='picked_up' then 'delivered' else null end$a$);
 if n=d then raise exception 'Next step not found'; end if;d:=n;
 n:=replace(d,$a$case when target='delivered' then 'dropoff' else target end,null,p_offer)$a$,$a$case when target='delivered' then 'dropoff' else target end,null,p_offer||case when a='next' and target='picked_up' and o.merchants is null then '{"all":true}'::jsonb else '{}'::jsonb end)$a$);
 if n=d then raise exception 'Stack step not found'; end if;d:=n;
 n:=replace(d,$a$case when target in ('accepted','picked_up') then 'FINISHED' else null end$a$,$a$case target when 'accepted' then 'PICKED UP' when 'picked_up' then 'FINISHED' else null end$a$);
 n:=replace(n,$a$case when prev in ('accepted','arrived','picked_up') then 'FINISHED' else null end$a$,$a$case when prev in ('accepted','arrived') then 'PICKED UP' when prev='picked_up' then 'FINISHED' else null end$a$);
 if n=d then raise exception 'Next label not found'; end if;
 execute n;
end $do$;
