-- Include inside the release transaction, once, after direct chat is installed.
\i ops/sql/check-chat-project.sql
set local lock_timeout='1500ms';
set local statement_timeout='20s';
do $$
begin
 if to_regprocedure('public.rl_inbox(uuid)') is null or to_regclass('rl.inventory') is not null
    or exists(select from cron.job where jobname='rl-receipt-reminder')
 then raise exception 'Check chat installation and seller migration status'; end if;
end $$;
\i ops/sql/seller.sql
select 1/(not has_function_privilege('anon','public.rl_manage(text[],text,text)','execute')
 and not has_function_privilege('anon','public.rl_sales(text)','execute')
 and not has_table_privilege('authenticated','rl.inventory','select')
 and not exists(select from public."Listing" l left join rl.inventory i on i.listing=l.id where i.listing is null))::int;
notify pgrst, 'reload schema';
