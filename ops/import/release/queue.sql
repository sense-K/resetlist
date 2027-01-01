-- Internal request state, never exposed through the REST API. The only credential
-- in this table authorizes stateless public-source reads, not database access.
create table if not exists rl.catalog_http(
 id integer primary key check(id=1), endpoint text not null check(endpoint ~ '^https://[a-z0-9-]+[.]pages[.]dev/tick$'),
 token text not null, request_id bigint, sent timestamptz, revision uuid, snapshot text,
 last_check timestamptz, last_result text, live boolean not null default false
);
create table if not exists rl.catalog_batch(
 revision uuid primary key, snapshot text, state jsonb not null, steps integer not null default 1, touched timestamptz default now()
);
revoke all on rl.catalog_http,rl.catalog_batch from public,anon,authenticated;
create or replace function rl.catalog_rows(g text,k text) returns jsonb language sql stable
set search_path=pg_catalog,public as $$
 select coalesce(jsonb_agg(to_jsonb(c) order by c.id),'[]') from
 (select id,"nameKo","nameEn","imageUrl",tier,element,"weaponType",slug,region,metadata,"updatedAt"
 from public."Character" where "gameId"=g and kind=k) c;
$$;

-- Keep the approved mapping separate from the latest preview so pause/resume
-- and an unsuccessful replacement never lose the last working configuration.
alter table public."CharacterSync" add column if not exists approved_recipe jsonb;
create or replace function rl.catalog_payload(r uuid) returns jsonb language sql stable
set search_path=pg_catalog,public as $$
 select jsonb_build_object('op','catalog','game',jsonb_build_object(
 'slug',g.slug,'nameKo',g."nameKo",'nameEn',g."nameEn",'kind',s.kind,'sources',s.sources,
 'request',s.request,'approved_sources',s.approved_sources,'approved_slug',s.approved_slug,
 'changed',s.changed,'fingerprint',s.fingerprint,'result',jsonb_build_object('audited',s.result->'audited','token',s.result->'token',
 'recipe',case when s.request in ('apply','preview') and s.result->'recipe' is not null then s.result->'recipe'
   when s.sources=s.approved_sources and s.approved_slug=g.slug then s.approved_recipe end)),
 'existing',rl.catalog_rows(s.game_id,s.kind))
 from public."CharacterSync" s join public."Game" g on g.id=s.game_id where revision=r;
$$;

create or replace function rl.catalog_finish(r uuid,snap text,answer jsonb) returns text
language plpgsql set search_path=pg_catalog,public as $$
declare s public."CharacterSync"; slug0 text; changes jsonb; res jsonb; fields jsonb;
 msg text; source_list text[]; enabled_now boolean; n integer; i record; note text;
 payload jsonb; next_revision uuid;
 reason text; retry_delay interval; next_request text; retries integer;
begin
 select * into s from public."CharacterSync" where revision=r for update;
 if not found then return 'cancelled'; end if;
 select slug into slug0 from public."Game" where id=s.game_id for share;
 msg:=left(answer->>'error',180);
 payload:=rl.catalog_payload(r);
 if md5(payload::text) is distinct from snap then
   delete from rl.catalog_batch where revision=r;
   update public."CharacterSync" set lease_until=null,revision=gen_random_uuid() where revision=r;
   return 'changed';
 end if;
 if msg is null and answer ? 'pending' then
   if octet_length((answer->'pending')::text)>6000000 or exists(select from rl.catalog_batch where revision=r and steps>=200)
   then msg:='수집 분할 한도 초과';
   else
     insert into rl.catalog_batch(revision,snapshot,state) values(r,snap,answer->'pending')
     on conflict(revision) do update set state=excluded.state,steps=rl.catalog_batch.steps+1,touched=now(),snapshot=snap;
     update public."CharacterSync" set lease_until=null,due=now() where revision=r;
     return 'pending';
   end if;
 end if;
 if msg is null then
   res:=answer->'result'; changes:=answer->'changes';
   if not coalesce(res->>'mode'=coalesce(s.request,'sync') or
    (s.request='apply' and res->>'mode'='preview') or
    (res->>'rediscovered'='true' and res->>'mode'='preview' and s.enabled and s.approved_recipe is not null),false) or
    jsonb_typeof(changes) is distinct from 'array' or (res->>'total')::int not between 1 and 3000 then raise exception 'invalid reply'; end if;
   if res ? 'recipe' and (jsonb_typeof(res->'recipe')<>'object' or octet_length((res->'recipe')::text)>4096
     or res#>>'{recipe,source}' is distinct from answer#>>'{sources,0}' or jsonb_array_length(answer->'sources')<>1)
     then raise exception 'invalid discovery method'; end if;
   if res->>'mode' in ('sync','audit') and (s.approved_recipe is not null or res ? 'recipe') and
     (s.approved_recipe is distinct from res->'recipe' or to_jsonb(s.approved_sources) is distinct from answer->'sources')
     then raise exception 'unapproved discovery method'; end if;
   if res->>'mode'='apply' and s.result->'recipe' is distinct from res->'recipe' then raise exception 'changed discovery method'; end if;
   if res->>'mode'='preview' and jsonb_array_length(changes)>0 then raise exception 'preview'; end if;
   if res->>'mode'='apply' and (s.result->>'token' is null or s.result->>'token' is distinct from res->>'token') then raise exception 'approval'; end if;
   if jsonb_array_length(changes)>0 then
     lock table public."Character" in share row exclusive mode;
     if md5(rl.catalog_payload(r)::text) is distinct from snap then raise exception 'stale';end if;
     for fields in select value from jsonb_array_elements(changes) loop
       if fields ? 'imageUrl' and (fields->>'imageUrl' !~ '^https://' or fields->>'imageUrl' ~ '[<>"''[:cntrl:]]') then raise exception 'invalid image';end if;
       select * into i from jsonb_populate_record(null::public."Character",fields);
       if i.id is null then
         if res->>'mode'='audit' or coalesce(i."nameKo",'')='' or i."imageUrl" is null then raise exception 'incomplete row';end if;
         insert into public."Character"(id,"gameId","nameKo","nameEn",tier,element,"weaponType",slug,region,metadata,"imageUrl",
         "sortOrder",kind,"createdAt","updatedAt","basePrice","isActive","isLimited")
         values(gen_random_uuid()::text,s.game_id,i."nameKo",i."nameEn",i.tier,i.element,i."weaponType",i.slug,i.region,i.metadata,i."imageUrl",
         (select coalesce(max("sortOrder"),0)+1 from public."Character" where "gameId"=s.game_id),s.kind,now(),now(),0,true,false);
       else
         update public."Character" c set "nameEn"=coalesce(i."nameEn",c."nameEn"),tier=coalesce(i.tier,c.tier),
           element=coalesce(i.element,c.element),"weaponType"=coalesce(i."weaponType",c."weaponType"),slug=coalesce(i.slug,c.slug),
           region=coalesce(i.region,c.region),metadata=coalesce(i.metadata,c.metadata),"imageUrl"=coalesce(i."imageUrl",c."imageUrl"),"updatedAt"=now()
           where c.id=i.id and c."gameId"=s.game_id and c.kind=s.kind;
         if not found then raise exception 'unknown row';end if;
       end if;
     end loop;
   end if;
   source_list:=array(select jsonb_array_elements_text(answer->'sources'));
   note:=answer->>'notice';
 else
   res:=jsonb_build_object('mode',coalesce(s.request,'sync'),'error',msg,'audited',s.result->'audited');
   if s.result ? 'recipe' then res:=res||jsonb_build_object('recipe',s.result->'recipe'); end if;
   note:='동기화 실패'; source_list:=s.sources;
 end if;
 n:=case when msg is null then 0 else s.failures+1 end;
 enabled_now:=msg is null and res->>'mode'='apply';
 -- Only the DB controls the retry budget. A failed approval is never replayed:
 -- refresh its preview and require the operator to approve the fresh token.
 if msg is not null then
   reason:=case
     when msg like '수집기 저장 오류%' then 'storage'
     when msg like '수집기 HTTP 40%' and msg not like '%408' then 'config'
     when msg like '수집기 HTTP %' then 'network'
     when answer->>'fault' in ('source','network','config','unknown') then answer->>'fault'
     when msg='수집 분할 한도 초과' then 'source' else 'unknown' end;
   retries:=n;
   if s.request='preview' and s.kind='character' and
      (answer->>'retryDiscovery'='true' or (cardinality(s.sources)=0 and reason='network' and n>2)) then
     retry_delay:=case when n<=3 then interval '1 day' else interval '7 days' end;
     next_request:='preview';
   elsif reason in ('network','unknown') and n<=2 then
     retry_delay:=case when n=1 then interval '5 minutes' else interval '30 minutes' end;
     next_request:=case when s.request='apply' then 'preview' else s.request end;
   end if;
 elsif coalesce((res->>'imageFailures')::int,0)>0 then
   reason:='images';
   retries:=case when s.result#>>'{recovery,reason}'='images'
      then coalesce((s.result#>>'{recovery,attempt}')::int,0)+1 else 1 end;
   -- Do not replace a valid preview while an operator is reviewing it.
   if retries=1 and (s.enabled or enabled_now or
      (res->>'mode'='preview' and res->>'token' is null)) then
     retry_delay:=interval '30 minutes';
     next_request:=case when res->>'mode'='preview' then 'preview' when s.request='audit' then 'audit' end;
   end if;
   -- An interrupted audit is not a clean bill of health. Check it on the next
   -- scheduled sync even after the short retry budget is exhausted.
   if res->>'mode' in ('sync','audit') then res:=res||jsonb_build_object('audited',null);end if;
 end if;
 if reason is not null then
   res:=res||jsonb_build_object('recovery',jsonb_build_object(
     'reason',reason,'attempt',retries,'state',case when retry_delay is not null then 'retry' else 'inspect' end));
   note:=case when retry_delay is not null then '자동 재시도 예정' else '수집기 점검 필요' end;
 elsif s.result ? 'recovery' or s.failures>0 then
   res:=res||jsonb_build_object('recovered',true);
 end if;
 update public."CharacterSync" set enabled=case when res->>'rediscovered'='true' then false else enabled or enabled_now end,
  approved_recipe=case when enabled_now then res->'recipe' else approved_recipe end,
  request=next_request,lease_until=null,
  revision=gen_random_uuid(), approved_sources=case when enabled_now then source_list else approved_sources end,
  approved_slug=case when enabled_now then slug0 else approved_slug end,
  failures=n,notice=note,result=res,checked=now(),sources=source_list,
  changed=case when msg is null and fingerprint is distinct from answer->>'fingerprint' then now() else changed end,
  fingerprint=coalesce(answer->>'fingerprint',fingerprint),
  due=case when retry_delay is not null then now()+retry_delay else
   (date_trunc('day',now() at time zone 'UTC'+interval '4 hours')+interval '20 hours') at time zone 'UTC' end
 where revision=r returning revision into next_revision;
 -- Only resume a trusted, unchanged automatic sync. A failed job clears
 -- the preview token, so derive the next snapshot from the ORIGINAL input
 -- (not a potentially edited roster). Dispatch verifies this hash again.
 if reason='network' and retry_delay is not null and s.enabled
    and coalesce(s.request,'sync')='sync' and s.approved_slug=slug0 and s.approved_sources=s.sources then
   update rl.catalog_batch set revision=next_revision,touched=now(),
     snapshot=md5(jsonb_set(payload,'{game,result,token}','null'::jsonb)::text)
     where revision=r and snapshot=snap;
 end if;
 delete from rl.catalog_batch where revision=r;
 insert into public."ImportLog"(id,"ranAt",game,added,updated,error,detail)
 values(gen_random_uuid()::text,now(),slug0||case when s.kind='support' then '-support' else '' end,
 coalesce(jsonb_array_length(res->'added'),0),coalesce((res->>'updated')::int,0),msg,
 jsonb_build_object('mode',res->'mode','added',coalesce(res->'added','[]'),'missing',coalesce(res->'missing','[]'),
 'deferred',array(select t->>'name' from jsonb_array_elements(res->'held') t),'notice',note,
 'recovery',res->'recovery','recovered',res->'recovered'));
 return case when msg is null then 'ok' else 'failed' end;
end$$;

create or replace function rl.catalog_radar(answer jsonb) returns text language plpgsql set search_path=pg_catalog,public as $$
declare ok boolean:=coalesce((answer->>'ok')::boolean,false);
begin
 if ok then
   insert into public."GameRadar"(key,item)
   select key,item from jsonb_to_recordset(answer->'items') as x(key text,item jsonb)
   where item->>'url' like 'https://%' limit 1000
   on conflict(key) do update set
     item=case when "GameRadar".item->>'released'='true' and excluded.item->>'released'='false'
       then "GameRadar".item else excluded.item end,
     seen=case when "GameRadar".item->>'released'='false' and excluded.item->>'released'='true' and not "GameRadar".hidden then false else "GameRadar".seen end,
     notified=case when "GameRadar".item->>'released'='false' and excluded.item->>'released'='true' and not "GameRadar".hidden then false else "GameRadar".notified end;
 end if;
 update public."RadarStatus" set checked=now(),errors=case when ok then array(select jsonb_array_elements_text(answer->'errors')) else array['신작 출처 응답 실패'] end,
 due=now()+case when ok then interval '12 hours' else interval '2 hours' end where id=1;
 return case when ok then 'radar' else 'radar error' end;
end$$;

-- Store icon work is independent of roster approval, including manually managed games.
create table if not exists rl.game_icon_jobs(
 game_id text primary key references public."Game"(id) on delete cascade,
 due timestamptz not null default now(), attempts int not null default 0,
 request_id bigint, requested jsonb
);
revoke all on rl.game_icon_jobs from public,anon,authenticated;
create or replace function rl.enqueue_icon() returns trigger language plpgsql security definer
set search_path=pg_catalog as $$
begin
 insert into rl.game_icon_jobs(game_id) values(new.id) on conflict do nothing;
 return new;
end$$;
revoke all on function rl.enqueue_icon() from public,anon,authenticated;
create or replace trigger rl_game_icon after insert on public."Game" for each row
 when (coalesce(new."imageUrl",'')='') execute function rl.enqueue_icon();

create or replace function rl.icon_tick() returns void language plpgsql
set search_path=pg_catalog as $$
declare job rl.game_icon_jobs; reply record; req bigint; img text; info jsonb;
begin
 select * into job from rl.game_icon_jobs where due<=now() order by due limit 1 for update skip locked;
 if not found then return; end if;
 select jsonb_build_object('nameKo',"nameKo",'nameEn',"nameEn",'slug',slug) into info
 from public."Game" where id=job.game_id and coalesce("imageUrl",'')='';
 if not found then
   delete from rl.game_icon_jobs where game_id=job.game_id;
   return;
 end if;
 if job.request_id is not null and info=job.requested then
   select status_code,content into reply from net._http_response where id=job.request_id;
   if not found and job.due>now()-interval '4 minutes' then return; end if;
   begin
     if reply.status_code=200 and octet_length(reply.content)<8192 then
       img:=reply.content::jsonb #>> '{icon,url}';
     end if;
   exception when invalid_text_representation then img:=null;
   end;
   if length(img)<=1024 and img ~ '^https://(is[1-9](-ssl)?[.]mzstatic[.]com|play-lh[.]googleusercontent[.]com|(cdn[.]cloudflare|shared[.]cloud|shared[.]akamai|cdn[.]akamai)[.]steamstatic[.]com)/[A-Za-z0-9_/.~+=-]+$' then
     update public."Game" set "imageUrl"=img where id=job.game_id and coalesce("imageUrl",'')=''
       and slug=info->>'slug' and "nameKo"=info->>'nameKo' and "nameEn" is not distinct from (info->>'nameEn');
     if found then
       delete from rl.game_icon_jobs where game_id=job.game_id;
       return;
     end if;
   end if;
   update rl.game_icon_jobs set attempts=attempts+1,request_id=null,requested=null,
    due=now()+case when attempts=0 then interval '30 minutes' when attempts<7 then interval '1 day' else interval '7 days' end
    where game_id=job.game_id;
   return;
 end if;
 select net.http_post(url:=endpoint,headers:=jsonb_build_object('Content-Type','application/json','x-catalog-token',token),
   body:=jsonb_build_object('op','icon','game',info),timeout_milliseconds:=90000)
   into req from rl.catalog_http where id=1 and live;
 if req is not null then
   update rl.game_icon_jobs set request_id=req,requested=info,due=now()+interval '15 seconds' where game_id=job.game_id;
 end if;
end$$;
revoke all on function rl.icon_tick() from public,anon,authenticated;

-- One in-flight request at a time. A queued response has no authority to choose
-- the game, approval token or DB operation. Never send user or listing data.
create or replace function rl.catalog_dispatch() returns void language plpgsql
set search_path=pg_catalog,public as $$
declare cfg rl.catalog_http; reply record; answer jsonb; result0 text; r uuid; payload jsonb; h text; cache jsonb; req bigint;
begin
 select * into cfg from rl.catalog_http where id=1 for update skip locked;
 if not found then return;end if;
 if cfg.live then
   begin
     perform rl.icon_tick();
   exception when others then
     raise warning 'Icon lookup deferred (%)',sqlstate;
   end;
   begin
     if to_regprocedure('rl.currency_tick()') is not null then perform rl.currency_tick(); end if;
   exception when others then
     raise warning 'Currency lookup deferred (%)',sqlstate;
   end;
   begin
     if to_regprocedure('rl.inventory_tick(text)') is not null then perform rl.inventory_tick('server'); end if;
   exception when others then
     raise warning 'Server lookup deferred (%)',sqlstate;
   end;
 end if;
 if cfg.request_id is not null then
   select status_code,content,timed_out,error_msg into reply from net._http_response where id=cfg.request_id;
   if not found and cfg.sent>now()-interval '4 minutes' then return; end if;
   begin
     if reply.status_code=200 and octet_length(reply.content)<8000000 then answer:=reply.content::jsonb;
     else answer:=jsonb_build_object('error','수집기 HTTP '||coalesce(reply.status_code::text,case
       when reply.timed_out or reply.error_msg ~* 'time(d ?out|out)' then 'timeout'
       when reply.error_msg ~* 'resolv' then 'DNS'
       when reply.error_msg ~* 'SSL|TLS' then 'TLS'
       when reply.error_msg ~* 'connect' then 'connection'
       else 'network' end)); end if;
     if cfg.revision is null then result0:=rl.catalog_radar(answer);
     else result0:=rl.catalog_finish(cfg.revision,cfg.snapshot,answer);end if;
   exception when others then
     answer:=jsonb_build_object('error','수집기 저장 오류 '||sqlstate);
     if cfg.revision is null then result0:=rl.catalog_radar(answer);
     else result0:=rl.catalog_finish(cfg.revision,cfg.snapshot,answer);end if;
   end;
   update rl.catalog_http set request_id=null,revision=null,snapshot=null,last_check=now(),last_result=result0 where id=1;
 end if;
 delete from rl.catalog_batch where touched<now()-interval '1 day';
 if exists(select from public."RadarStatus" where id=1 and due<=now()) then
   select jsonb_build_object('op','radar','games',coalesce(jsonb_agg(jsonb_build_object('nameKo',"nameKo",'nameEn',"nameEn")),'[]')) into payload from public."Game";
 elsif cfg.live then
   select revision into r from public."CharacterSync"
   where (request is not null or enabled) and due<=now() and (lease_until is null or lease_until<now())
   order by request nulls last,due,game_id,kind limit 1 for update skip locked;
   if not found then return; end if;
   payload:=rl.catalog_payload(r);
   h:=md5(payload::text);
   select state into cache from rl.catalog_batch where revision=r and snapshot=h;
   if cache is not null then payload:=payload||jsonb_build_object('state',cache);end if;
   update public."CharacterSync" set lease_until=now()+interval '5 minutes' where revision=r;
 else return; end if;
 select net.http_post(url:=cfg.endpoint,headers:=jsonb_build_object('Content-Type','application/json','x-catalog-token',cfg.token),
  body:=payload,timeout_milliseconds:=100000) into req;
 update rl.catalog_http set sent=now(),request_id=req,revision=r,snapshot=h where id=1;
end$$;
revoke all on function rl.catalog_rows(text,text),rl.catalog_payload(uuid),rl.catalog_finish(uuid,text,jsonb),rl.catalog_radar(jsonb),rl.catalog_dispatch() from public,anon,authenticated;
