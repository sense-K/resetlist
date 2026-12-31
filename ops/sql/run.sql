\i ops/sql/check-chat-project.sql
-- resetlist_internal_chat_buyer_transfer_reports
begin;
set local lock_timeout='1500ms';
set local statement_timeout='8s';
\i ops/sql/prepare-chat.sql
select count(*) filter(where status='active') as active, count(*) filter(where "chatLocked") as locked from public."Listing" \gset
select count(*) as legacy from public."Trade" where status in ('active','seller_confirmed') and "dealPrice" is null \gset
select 1/(:locked=0)::int;
set local role anon;
select 1/(count(id)=:active)::int from public."Listing" where status='active';
reset role;
select 1/(count(*)=2)::int from cron.job where jobname in ('rl-expire-before-bank','rl-unread-alerts') and active;
commit;
\echo ::notice::resetlist_internal_chat_buyer_transfer_reports applied. Public :active legacy :legacy
