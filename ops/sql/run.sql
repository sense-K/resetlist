\i ops/sql/check-chat-project.sql
create temporary table live_check(path text,needle text,id bigint);
insert into live_check(path,needle) values
('/','캐릭터별 시세 비교'),('/guide/','data-original-guide'),('/trade/price/','market-filter'),
('/trade/price/nikke/','market-results'),('/trade/price/genshin/','market-game'),
('/trade/register/','price-compare'),('/js/market.js','rl_market'),('/css/market.css','market-banner'),
('/privacy/','완료가'),('/js/config.js','data-analysis-ready'),('/sitemap.xml','https://resetlist.kr/guide/'),
('/ads.txt','google.com, pub-2411291444354261, DIRECT, f08c47fec0942fa0');
insert into live_check(path,needle)
select '/game/'||g.slug||'/characters/'||c.slug||'/','data-market-character'
from public."Character" c join public."Game" g on c."gameId"=g.id
where g.slug in ('genshin','nikke') and c.kind='character' and c."isActive" and c.slug~'^[a-z0-9-]+$' order by g.slug,c.slug limit 1;
update live_check set id=net.http_get(url:='https://resetlist.kr'||path,params:=jsonb_build_object('release','5c67ff1'),timeout_milliseconds:=12000)
where path<>'/ads.txt';
update live_check set id=net.http_get(url:='https://resetlist.kr/ads.txt',timeout_milliseconds:=12000)
where path='/ads.txt';
\set public_key `node ops/sql/chat-public-key.cjs`
insert into live_check values('RPC','"median"',net.http_post(url:='https://ltcibadxwkupwjikqzik.supabase.co/rest/v1/rpc/rl_market',
 body:='{"p_slug":"genshin","p_ids":[],"p_server":null}'::jsonb,
 headers:=jsonb_build_object('Content-Type','application/json','apikey',:'public_key','Authorization','Bearer '||:'public_key'),timeout_milliseconds:=12000));
select pg_sleep(14);
create temporary table checked as select s.path,r.status_code,coalesce(r.status_code=200 and position(s.needle in r.content)>0,false) ok,r.headers->>'content-type' mime,
 case when s.path='/ads.txt' then trim(both E' \r\n' from r.content)=s.needle end exact,
 case when s.path like '/game/%' then position('data-snapshot="null"' in r.content)=0 end rendered
 from live_check s left join net._http_response r on r.id=s.id;
select string_agg(path||' '||coalesce(status_code::text,'timeout')||case when ok then ' OK' else ' FAIL' end,', ' order by path) as result from checked \gset
\echo ::notice::Live :result
select coalesce((select mime from checked where path='/ads.txt'),'-') as mime,coalesce((select exact from checked where path='/ads.txt'),false) as exact,
coalesce((select rendered from checked where path like '/game/%'),false) as rendered \gset
\echo ::notice::Ads.txt content type :mime exact :exact SSR :rendered
select 1/(count(*)=14 and bool_and(ok) and bool_or(exact) and bool_or(rendered))::int from checked;
