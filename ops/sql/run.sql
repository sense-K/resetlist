set transaction read only;
select :'USER'='postgres.ltcibadxwkupwjikqzik' or :'HOST'='db.ltcibadxwkupwjikqzik.supabase.co' as correct_project \gset
\if :correct_project
\else
  select 1/0;
\endif
set local statement_timeout='8s';
select string_agg(table_name||'.'||column_name||':'||udt_name||case when is_nullable='NO' and column_default is null then '!' else '' end,',') as cols from information_schema.columns where table_schema='public' and table_name in ('Listing','Trade','Review','ListingCharacter','ListingCurrency') \gset
\echo ::notice::columns :cols
select string_agg(tablename||'.'||cmd||':'||coalesce(qual,'')||coalesce(with_check,''),' | ') as policies from pg_policies where schemaname='public' and tablename in ('Listing','Trade','Review','ListingCharacter','ListingCurrency') and policyname not like 'admin%' \gset
\echo ::notice::RLS :policies
select string_agg(conname||':'||pg_get_constraintdef(oid),' | ') as constraints from pg_constraint where conrelid in ('public."Listing"'::regclass,'public."Trade"'::regclass,'public."Review"'::regclass) and contype in ('c','u') \gset
\echo ::notice::constraints :constraints
select string_agg(indexname,',') as indexes from pg_indexes where schemaname='public' and tablename in ('Trade','Review') and indexdef like '%UNIQUE%' \gset
\echo ::notice::indexes :indexes
select string_agg(table_name||'.'||column_name,',') as deps from information_schema.view_column_usage where table_schema='public' and table_name='Listing' and column_name in ('contactInfo','kakaoOpenChatUrl') \gset
\echo ::notice::views :deps
select string_agg(tgname||':'||tgtype,',') as tg from pg_trigger where not tgisinternal and tgrelid in ('public."Listing"'::regclass,'public."Trade"'::regclass) \gset
\echo ::notice::triggerTypes :tg
