set transaction read only;
select :'USER'='postgres.ltcibadxwkupwjikqzik' or :'HOST'='db.ltcibadxwkupwjikqzik.supabase.co' as correct_project \gset
\if :correct_project
\else
  select 1/0;
\endif
set local statement_timeout='8s';
select count(*) filter(where status='active') as active,count(*) filter(where status='active' and stock>1) as multi,
 count(*) filter(where status='active' and (stock is null or stock<1)) as invalid,
 (select count(*) from public."Trade" where status in ('active','seller_confirmed')) as legacy,
 to_regnamespace('rl') is not null as migrated,
 exists(select from storage.buckets where id='rl-images') as bucket,
 exists(select from pg_extension where extname='pg_net') as net,
 exists(select from pg_extension where extname='pg_cron') as cron
 from public."Listing" \gset
\echo ::notice::resetlist active :active multi :multi invalid :invalid legacy :legacy migrated :migrated bucket :bucket net :net cron :cron
select string_agg(relname||'='||relrowsecurity,',') as policies from pg_class where relnamespace='public'::regnamespace and relname in ('Listing','Trade','Review','ListingCharacter','ListingCurrency') \gset
\echo ::notice::RLS :policies
select string_agg(tgname,',') as triggers from pg_trigger where not tgisinternal and tgrelid in ('public."Listing"'::regclass,'public."Trade"'::regclass,'public."Review"'::regclass) \gset
\echo ::notice::Triggers :triggers
select string_agg(proname,',') as rpcs from pg_proc where pronamespace='public'::regnamespace and (prosrc ilike '%"Listing"%' or prosrc ilike '%"Trade"%' or proname like 'rl_%') \gset
\echo ::notice::RPCs :rpcs
select string_agg(tablename||'.'||policyname,',') as names from pg_policies where (schemaname='storage' and tablename='objects') or (schemaname='public' and tablename in ('Listing','Trade','Review')) \gset
\echo ::notice::Policies :names
