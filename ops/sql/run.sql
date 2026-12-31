\i ops/sql/check-chat-project.sql
create temporary table smoke(path text,needle text,id bigint);
insert into smoke(path,needle) values
 ('/','aria-hidden="true">✦'),('/css/home.css','.guild-tiles img'),('/js/config.js','game.imageUrl, game.artImageUrl'),
 ('/css/pages.css','.game-hub-hero-content'),('/game/wuwa/','<h1 class="game-hub-title">'),
 ('/game/wuwa/characters/','/css/pages.css'),('/game/epic7/rta/','draft-title'),('/game/bluearchive/students/','/css/pages.css'),
 ('/trade/price/nikke/','/css/pages.css'),('/trade/wuwa/','/css/pages.css'),('/trade/register/','/css/pages.css'),
 ('/shop/shop0152','/css/pages.css'),('/chat/','/css/pages.css'),('/admin/','/css/pages.css'),('/privacy/','/css/pages.css'),('/auth/','/css/pages.css');
update smoke set id=net.http_get(url:='https://resetlist.kr'||path,params:=jsonb_build_object('release','07362fe'),timeout_milliseconds:=10000);
\set public_key `node ops/sql/chat-public-key.cjs`
insert into smoke values('Game','slug',net.http_get(url:='https://ltcibadxwkupwjikqzik.supabase.co/rest/v1/Game',
 params:=jsonb_build_object('select','slug,imageUrl,artImageUrl','isActive','eq.true','slug','in.(bluearchive,wuwa,epicseven,nikke)'),
 headers:=jsonb_build_object('apikey',:'public_key'),timeout_milliseconds:=10000));
select pg_sleep(12);
select string_agg((g->>'slug')||' '||case when nullif(g->>'imageUrl','') is not null then 'icon' when nullif(g->>'artImageUrl','') is not null then 'art' else 'missing' end,', ') as icons
from smoke s join net._http_response r on r.id=s.id cross join lateral jsonb_array_elements(case when s.path='Game' then r.content::jsonb else '[]'::jsonb end) g where s.path='Game' \gset
\echo ::notice::Game :icons
select string_agg(s.path||' '||coalesce(r.status_code::text,'timeout')||' '||case when r.status_code=200 and position(s.needle in r.content)>0 then 'OK' else 'FAIL' end,', ' order by s.path) as result from smoke s left join net._http_response r on r.id=s.id \gset
\echo ::notice::Live :result
select 1/(count(*)=17)::int from smoke s join net._http_response r on r.id=s.id where r.status_code=200 and position(s.needle in r.content)>0;
