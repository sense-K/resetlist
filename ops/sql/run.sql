\i ops/sql/check-chat-project.sql
select obj_description('rl'::regnamespace,'pg_namespace') as migration,
 exists(select from rl.server where vapid->>'publicKey' is not null) as vapid,
 (select count(*) from public."Listing" where status='active') as active,
 (select count(*) from public."Trade" where status in ('active','seller_confirmed') and "dealPrice" is null) as legacy,
 (select count(distinct j.jobname) from cron.job j join cron.job_run_details r on r.jobid=j.jobid where j.jobname in ('rl-expire-before-bank','rl-unread-alerts') and r.status='succeeded' and r.start_time>now()-interval '5 minutes') as jobs \gset
\echo ::notice::Migration :migration listings :active legacy :legacy VAPID :vapid cron :jobs
create temporary table smoke(path text,needle text,id bigint);
insert into smoke(path,needle) values
 ('/','리세리스트'),('/chat/','/chat/chat.js'),('/chat/chat.js','구매자 송금 신고'),('/chat/worker.js','showNotification'),
 ('/listing/','rl_legacy_contact'),('/trade/register/','rl_publish'),('/trade/bulk/','rl_publish'),('/trade/','거래소'),
 ('/js/config.js','rl_pulse'),('/review/','dealPrice'),('/privacy/','계좌번호');
update smoke set id=net.http_get(url:='https://resetlist.kr'||path,params:=jsonb_build_object('release','954c864'),timeout_milliseconds:=10000);
\set public_key `node ops/sql/chat-public-key.cjs`
insert into smoke values('PostgREST','"chatLocked"',net.http_get(url:='https://ltcibadxwkupwjikqzik.supabase.co/rest/v1/Listing',
 params:=jsonb_build_object('select','id,chatLocked,stock,game:Game(nameKo),server:Server(nameKo)','status','eq.active','limit','1'),
 headers:=jsonb_build_object('apikey',:'public_key'),timeout_milliseconds:=10000));
select pg_sleep(12);
select string_agg(s.path||' '||coalesce(r.status_code::text,'timeout')||' '||case when r.status_code=200 and position(s.needle in r.content)>0 then 'OK' else 'FAIL' end,', ' order by s.path) as result from smoke s left join net._http_response r on r.id=s.id \gset
\echo ::notice::Live :result
select 1/(count(*)=12)::int from smoke s join net._http_response r on r.id=s.id where r.status_code=200 and position(s.needle in r.content)>0;
