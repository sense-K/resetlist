-- Run from the repository root with psql. This file always rolls back.
\i ops/sql/check-chat-project.sql
begin;
set local lock_timeout='1500ms';
set local statement_timeout='6s';
set local plpgsql.check_asserts=on;
select gen_random_uuid()::text as seller,gen_random_uuid()::text as buyer,gen_random_uuid()::text as peer,gen_random_uuid()::text as legacy \gset
insert into public."User"(id,nickname) select v,'QA'||left(v,8) from unnest(array[:'seller',:'buyer',:'peer']) v;
select id as server,"gameId" as game from public."Server" limit 1 \gset
insert into public."Listing"(id,"userId","serverId","gameId",price,status,stock,"updatedAt","kakaoOpenChatUrl")
values(:'legacy',:'seller',:'server',:'game',20000,'trading',1,now(),'test-only');
insert into public."Trade"(id,"listingId","buyerId","sellerId",type,status) values(:'legacy',:'legacy',:'buyer',:'seller','normal','active');
\echo ::notice::Synthetic accounts ready
\i ops/sql/prepare-chat.sql
select 1/(not has_column_privilege('anon','public."Listing"','accountUid','select') and not has_column_privilege('authenticated','public."Listing"','kakaoOpenChatUrl','select'))::int;
set local role anon;
select count(id) as public_count from public."Listing" where status='active' \gset
\echo ::notice::Anonymous listings :public_count
set local role authenticated;
select set_config('request.jwt.claim.sub',:'seller',true);
select (public.rl_publish(jsonb_build_array(jsonb_build_object('game',:'game','server',:'server','price',20000,'stock',1,'uid','123456789','request',gen_random_uuid()))))[1] as listing \gset
\echo ::notice::Seller published
select set_config('request.jwt.claim.sub',:'buyer',true);
select 1/(public.rl_legacy_contact(:'legacy') is not distinct from 'test-only')::int;
select public.rl_open(:'listing') as room \gset
select public.rl_act(:'room','offer',0,'19000',gen_random_uuid());
select 1/public.rl_photo_allowed(:'room'||'/'||:'buyer'||'/fixture.jpg',true)::int;
select 1/(exists(select from public.rl_pulse where room=:'room' and owner_id=:'buyer') and not exists(select from public.rl_pulse where owner_id<>auth.uid()::text))::int;
insert into storage.objects(bucket_id,name) values('rl-images',:'room'||'/'||:'buyer'||'/fixture.jpg');
select public.rl_act(:'room','photo',1,:'room'||'/'||:'buyer'||'/fixture.jpg',gen_random_uuid());
select set_config('request.jwt.claim.sub',:'peer',true);
select 1/(public.rl_legacy_contact(:'legacy') is null and not exists(select from public.rl_log(:'room')) and not public.rl_photo_allowed(:'room'||'/foo',false))::int;
select 1/(not exists(select from storage.objects where bucket_id='rl-images' and name=:'room'||'/'||:'buyer'||'/fixture.jpg')
 and not exists(select from public.rl_pulse where room=:'room'))::int;
select public.rl_open(:'listing') as room2 \gset
select public.rl_act(:'room2','offer',0,'18000',gen_random_uuid());
select set_config('request.jwt.claim.sub',:'seller',true);
select 1/(exists(select from storage.objects where bucket_id='rl-images' and name=:'room'||'/'||:'buyer'||'/fixture.jpg')
 and exists(select from public.rl_pulse where room=:'room' and unread=2))::int;
\echo ::notice::Private image metadata and Realtime RLS passed
select public.rl_act(:'room','accept',1,'테스트 123456 이름',gen_random_uuid());
select 1/(stock=0 and "chatLocked")::int from public."Listing" where id=:'listing';
\echo ::notice::Reservation and private access checks passed
select set_config('request.jwt.claim.sub',:'buyer',true);
select public.rl_act(:'room','reveal',2);
select public.rl_act(:'room','sent',3);
select set_config('request.jwt.claim.sub',:'seller',true);
select public.rl_act(:'room','deliver',4);
select set_config('request.jwt.claim.sub',:'buyer',true);
select public.rl_act(:'room','receive',5);
select 1/(exists(select from public."Trade" where "listingId"=:'listing' and status='completed' and "dealPrice"=19000))::int;
insert into public."Review"(id,"listingId","reviewerId","sellerId",rating,content)
values(gen_random_uuid()::text,:'listing',:'buyer',:'seller',5,'QA');
\echo ::notice::Buyer receipt and review passed
select set_config('request.jwt.claim.sub',:'seller',true);
update public."Trade" set status='seller_confirmed' where id=:'legacy';
update public."Listing" set status='seller_confirmed' where id=:'legacy';
select set_config('request.jwt.claim.sub',:'buyer',true);
update public."Trade" set status='completed',"completedAt"=now() where id=:'legacy';
update public."Listing" set status='sold' where id=:'legacy';
select 1/(exists(select from public."Listing" where id=:'legacy' and status='sold'))::int;
reset role;
select 1/(exists(select from rl.rooms where id=:'room' and stage='done' and bank is null and sent_at is not null))::int;
select rl.wake();
select 1/(exists(select from net.http_request_queue where url='https://ltcibadxwkupwjikqzik.supabase.co/functions/v1/chat-alerts'))::int;
\echo ::notice::Notification request queued for rollback
rollback;
\echo ::notice::Legacy completion and rollback passed
