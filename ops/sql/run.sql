\i ops/sql/check-chat-project.sql
\echo ::notice::Project verified
begin;
set local lock_timeout='2s';
set local statement_timeout='15s';
\i ops/sql/market.sql
set local role anon;
select 1/(public.rl_market('genshin')->>'n' is not null)::int;
rollback;
\echo ::notice::Market rollback passed
begin;
set local lock_timeout='2s';
set local statement_timeout='15s';
\i ops/sql/market.sql
select 1/(not has_table_privilege('anon','rl.market_items','select') and not has_table_privilege('authenticated','rl.market_items','select')
 and has_function_privilege('anon','public.rl_market(text,text[],text)','execute')
 and exists(select from pg_trigger where tgname='rl_market_snapshot'))::int;
set local role anon;
select 1/((public.rl_market('genshin')->>'n')::int=(select count(*) from public."Listing" l join public."Game" g on l."gameId"=g.id where g.slug='genshin' and l.status='active' and l.stock>0 and l.price>0))::int;
commit;
\echo ::notice::Market applied, aggregate and permission checks passed
