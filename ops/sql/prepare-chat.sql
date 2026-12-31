-- Run only inside the release transaction or a rollback test.
\i ops/sql/check-chat-project.sql
set local lock_timeout='1500ms';
set local statement_timeout='8s';
do $$
begin
 if to_regnamespace('rl') is not null or to_regclass('public.rl_pulse') is not null
    or exists(select from storage.buckets where id='rl-images')
    or exists(select from cron.job where jobname in ('rl-expire-before-bank','rl-unread-alerts'))
    or exists(select from pg_proc where pronamespace='public'::regnamespace and left(proname,3)='rl_')
 then raise exception 'Existing chat installation detected. Inspect before proceeding.'; end if;
end $$;
\set public_key `node ops/sql/chat-public-key.cjs`
\i ops/sql/direct-chat.sql
comment on schema rl is 'resetlist_internal_chat_buyer_transfer_reports';
-- Only the already public anon JWT is used. Never send admin credentials to pg_net.
select 1/(length(:'public_key')>100)::int;
select replace(pg_get_functiondef('rl.post_alert(text)'::regprocedure),'__PUBLIC_ANON_JWT__',:'public_key') \gexec
select 1/(position('__PUBLIC_ANON_JWT__' in pg_get_functiondef('rl.post_alert(text)'::regprocedure))=0)::int;
select 1/(not has_column_privilege('anon','public."Listing"','accountUid','select') and not has_column_privilege('authenticated','public."Listing"','kakaoOpenChatUrl','select')
 and not has_function_privilege('anon','public.rl_act(uuid,text,integer,text,uuid)','execute')
 and not has_function_privilege('authenticated','public.rl_dispatch(text,jsonb)','execute')
 and exists(select from pg_publication_tables where pubname='supabase_realtime' and tablename='rl_pulse')
 and exists(select from storage.buckets where id='rl-images' and not public))::int;
notify pgrst, 'reload schema';
