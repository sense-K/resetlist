\i ops/sql/check-chat-project.sql
create temporary table smoke(path text,needle text,id bigint);
insert into smoke(path,needle) values
 ('/','guild-latest'),('/css/home.css','sky.webp'),('/css/style.css','guild.woff2'),
 ('/js/home.js','renderLatestListings'),('/js/config.js','guild-account'),
 ('/trade/','내 계정 판매하기'),('/trade/bulk/','bulk-heading'),('/chat/chat.js','updateChatUrl'),
 ('/shop/shop0152','shop-chat-count'),('/chat/chat.css','34dvh'),('/trade/register/','sell-heading');
update smoke set id=net.http_get(url:='https://resetlist.kr'||path,params:=jsonb_build_object('release','deed3d4'),timeout_milliseconds:=10000);
\set public_key `node ops/sql/chat-public-key.cjs`
insert into smoke values('PostgREST','[',net.http_get(url:='https://ltcibadxwkupwjikqzik.supabase.co/rest/v1/Listing',
 params:=jsonb_build_object('select','id,price,game:Game(nameKo,imageUrl),server:Server(nameKo),characters:ListingCharacter(character:Character(nameKo)),currencies:ListingCurrency(amount,currency:Currency(nameKo))','status','eq.active','stock','gt.0','order','createdAt.desc','limit','1'),
 headers:=jsonb_build_object('apikey',:'public_key'),timeout_milliseconds:=10000));
select pg_sleep(12);
select string_agg(s.path||' '||coalesce(r.status_code::text,'timeout')||' '||case when r.status_code=200 and position(s.needle in r.content)>0 then 'OK' else 'FAIL' end,', ' order by s.path) as result from smoke s left join net._http_response r on r.id=s.id \gset
\echo ::notice::Live :result
select 1/(count(*)=12)::int from smoke s join net._http_response r on r.id=s.id where r.status_code=200 and position(s.needle in r.content)>0;
