\i ops/sql/check-chat-project.sql
select (select count(*) from public."CharacterSync" where enabled) as feeds,
 (select count(*) from public."CharacterSync" where request='preview') as previews,
 exists(select from public."RadarStatus" where checked is null) as waiting,
 exists(select from cron.job where jobname='rl-receipt-reminder' and active) as reminders,
 not has_function_privilege('anon','public.rl_inventory()','execute') and
 not has_function_privilege('anon','public.rl_catalog_create(jsonb,text[],text[],boolean)','execute') and
 not has_table_privilege('anon','public."GameRadar"','select') as restricted \gset
\echo ::notice::Feeds :feeds previews :previews waiting :waiting reminders :reminders restricted :restricted
create temporary table smoke(path text,needle text,id bigint);
insert into smoke(path,needle) values
 ('/','리세리스트'),('/chat/chat.js','confirm_payment'),('/admin/','catalog-connection'),
 ('/admin/catalog.js','rl_catalog_create'),('/admin/radar.js','GameRadar'),
 ('/js/shop-sales.js','rl_inventory'),('/trade/register/','/js/sell.js'),('/trade/bulk/','/js/import-sales.js'),
 ('/game/bluearchive/students/','metadata?.schaleId'),('/js/config.js','/trade/register/?game='),
 ('/trade/','거래소'),('/listing/','rl_legacy_contact');
insert into smoke(path,needle) select '/shop/'||username,'game?.artImageUrl' from public."User" where username ~ '^[a-z0-9-]{3,20}$' order by (username='zzabhm') desc limit 1;
update smoke set id=net.http_get(url:='https://resetlist.kr'||path,params:=jsonb_build_object('release','65c3c55'),timeout_milliseconds:=10000);
\set public_key `node ops/sql/chat-public-key.cjs`
insert into smoke values('PostgREST','"chatLocked"',net.http_get(url:='https://ltcibadxwkupwjikqzik.supabase.co/rest/v1/Listing',
 params:=jsonb_build_object('select','id,chatLocked,stock,game:Game(nameKo),server:Server(nameKo)','status','eq.active','limit','1'),
 headers:=jsonb_build_object('apikey',:'public_key'),timeout_milliseconds:=10000));
select pg_sleep(12);
select string_agg((case when s.path like '/shop/%' then '/shop/' else s.path end)||' '||coalesce(r.status_code::text,'timeout')||' '||case when r.status_code=200 and position(s.needle in r.content)>0 then 'OK' else 'FAIL' end,', ' order by s.path) as result from smoke s left join net._http_response r on r.id=s.id \gset
\echo ::notice::Live :result
select 1/(count(*)=14)::int from smoke s join net._http_response r on r.id=s.id where r.status_code=200 and position(s.needle in r.content)>0;
