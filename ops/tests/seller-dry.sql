-- Only for a future release check. No changes persist.
\i ops/sql/check-chat-project.sql
begin;
\i ops/sql/prepare-seller.sql
select gen_random_uuid()::text as seller \gset
insert into public."User"(id,nickname) values(:'seller','QA'||left(:'seller',8));
select id as server,"gameId" as game from public."Server" limit 1 \gset
set local role authenticated;
select set_config('request.jwt.claim.sub',:'seller',true);
select (public.rl_publish(jsonb_build_array(jsonb_build_object('game',:'game','server',:'server','price',23000,'stock',1,'request',gen_random_uuid()))))[1] as listing \gset
select 1/(public.rl_manage(array[:'listing'],'pause')=1)::int;
select 1/(exists(select from public."Listing" where id=:'listing' and status::text='paused'))::int;
select 1/(public.rl_manage(array[:'listing'],'resume')=1)::int;
select 1/(public.rl_manage(array[:'listing'],'note','QA')=1)::int;
select 1/(public.rl_inventory()->:'listing'->>'note'='QA')::int;
select count(*) from public.rl_inbox();
rollback;
