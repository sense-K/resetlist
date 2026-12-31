\i ops/sql/check-chat-project.sql
select net.http_get(url:='https://resetlist.kr/css/home.css',params:='{"release":"5313f99"}',timeout_milliseconds:=10000) as req \gset
select pg_sleep(11);
select 1/(count(*)=1)::int from net._http_response where id=:req and status_code=200 and content like '%.guild-tiles i { width:44px; }%' and content like '%width:48px; aspect-ratio:1%' and content like '%.guild-tiles img { position:absolute; inset:0; margin:auto; max-width:100%; max-height:100%;%';
\echo ::notice::Verified live home CSS icons
