select :'USER'='postgres.ltcibadxwkupwjikqzik' or :'HOST'='db.ltcibadxwkupwjikqzik.supabase.co' as correct_project \gset
\if :correct_project
\else
  select 1/0;
\endif
set local statement_timeout='8s';
set local lock_timeout='1500ms';
select string_agg(column_name||':'||udt_name,',') as needed from information_schema.columns where table_schema='public' and table_name='User' and is_nullable='NO' and column_default is null \gset
\echo ::notice::User columns :needed
select string_agg(pg_get_constraintdef(oid),'|') as fk from pg_constraint where conrelid='public."User"'::regclass and contype='f' \gset
\echo ::notice::User fk :fk
select regexp_replace(string_agg(tablename||'.'||cmd||':'||coalesce(qual,'')||coalesce(with_check,''),' | '),'[[:space:]]+',' ','g') as policies from pg_policies where schemaname='public' and tablename in ('Listing','Trade','Review','ListingCharacter','ListingCurrency') and policyname not like 'admin%' \gset
\echo ::notice::RLS :policies
\i ops/sql/direct-chat.sql
\echo ::notice::Migration compiled
set local role anon;
select count(id) as public_count from public."Listing" where status='active' \gset
\echo ::notice::Public listings :public_count
reset role;
set local role authenticated;
select count(id) as member_count from public."Listing" where status='active' \gset
select count(*) from public.rl_inbox();
select count(*) from public."Trade" where status='completed';
\echo ::notice::Authenticated listings :member_count
reset role;
select 1/(not has_column_privilege('anon','public."Listing"','accountUid','select') and not has_column_privilege('authenticated','public."Listing"','kakaoOpenChatUrl','select'))::int;
\echo ::notice::Private columns protected
