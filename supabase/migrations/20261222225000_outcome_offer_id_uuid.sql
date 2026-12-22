-- Offer ids are uuids. As a bigint this column rejected every forecast that was followed by a real offer. It holds no values yet.
alter table public.recommendation_logs alter column outcome_offer_id type uuid using null::uuid;
