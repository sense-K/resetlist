-- Install after queue.sql. No backfill: legacy games opt in via a manual
-- currency request or an explicit roster search. No cron or HTTP secret added.
create table if not exists rl.currency_jobs (
 game_id text primary key references public."Game"(id) on delete cascade,
 due timestamptz not null default now(), request_id bigint, sent timestamptz,
 checked timestamptz, attempts int not null default 0, found_count int,
 candidates jsonb not null default '{}', dismissed text[] not null default '{}'
);
revoke all on rl.currency_jobs from public,anon,authenticated;

create or replace function rl.currency_enqueue() returns trigger language plpgsql
security definer set search_path=pg_catalog as $$
begin
 if tg_table_name='Game' then
   -- A changed identity invalidates even an in-flight response.
   update rl.currency_jobs set due=now(), request_id=null,sent=null,checked=null,
     attempts=0,found_count=null,candidates='{}',dismissed='{}' where game_id=new.id;
 else
   insert into rl.currency_jobs(game_id) values(new.game_id)
   on conflict(game_id) do update set due=now(),attempts=0 where rl.currency_jobs.request_id is null;
 end if;
 return new;
end $$;
revoke all on function rl.currency_enqueue() from public,anon,authenticated;
create or replace trigger currency_search after insert or update of request on public."CharacterSync"
 for each row when (new.kind='character' and new.request='preview' and new.result='{}'::jsonb) execute function rl.currency_enqueue();
create or replace trigger currency_change after update of slug,"nameKo","nameEn" on public."Game"
 for each row when (row(new.slug,new."nameKo",new."nameEn") is distinct from row(old.slug,old."nameKo",old."nameEn"))
 execute function rl.currency_enqueue();

create or replace function rl.currency_key(n text) returns text language sql immutable strict
set search_path=pg_catalog as $$select lower(regexp_replace(normalize(n,NFKC),'[[:space:]]','','g'))$$;
create or replace function rl.currency_tick() returns void language plpgsql set search_path=pg_catalog as $$
declare j rl.currency_jobs; reply record; req bigint; info jsonb; seen text[]:='{}'; rows0 jsonb; item jsonb; k text; n text;
begin
 select * into j from rl.currency_jobs where due<=now() order by due,game_id limit 1 for update skip locked;
 if not found then return; end if;
 if j.request_id is null then
   select jsonb_build_object('nameKo',"nameKo",'nameEn',"nameEn",'slug',slug) into info
    from public."Game" where id=j.game_id;
   select net.http_post(url:=endpoint,headers:=jsonb_build_object('Content-Type','application/json','x-catalog-token',token),
     body:=jsonb_build_object('op','currency','game',info),timeout_milliseconds:=90000)
     into req from rl.catalog_http where id=1 and live;
   if req is not null then
     update rl.currency_jobs set request_id=req,sent=now(),due=now()+interval '15 seconds' where game_id=j.game_id;
   end if;
   return;
 end if;
 select status_code,content into reply from net._http_response where id=j.request_id;
 if not found and j.sent>now()-interval '4 minutes' then
   update rl.currency_jobs set due=now()+interval '15 seconds' where game_id=j.game_id;
   return;
 end if;
 begin
   if reply.status_code=200 and octet_length(reply.content)<65536 then
     rows0:=reply.content::jsonb->'candidates';
   end if;
 exception when invalid_text_representation then rows0:=null;
 end;
 if jsonb_typeof(rows0)='array' then
   for item in select value from jsonb_array_elements(rows0) limit 12 loop
     n:=trim(item->>'nameKo');
     k:=rl.currency_key(n);
     if coalesce(n,'') !~ '^[가-힣a-zA-Z0-9· ()_.:-]{1,30}$' or k='' or k=any(j.dismissed) or k=any(seen)
       or coalesce(item->>'kind','') not in ('currency','free','paid','ticket')
       or coalesce(item->>'source','') !~ '^https://[a-z0-9.-]+/[^[:space:]<>"]+$'
       or length(item->>'source')>2048
       or (item->>'imageUrl' is not null and (item->>'imageUrl' !~ '^https://[a-z0-9.-]+/[^[:space:]<>"]+$' or length(item->>'imageUrl')>2048))
       or (item->>'ratePerUnit' is not null and item->>'ratePerUnit' !~ '^[1-9][0-9]{0,8}$')
       or exists(select from public."Currency" c where c."gameId"=j.game_id and rl.currency_key(c."nameKo")=k)
       then continue; end if;
     seen:=array_append(seen,k);
     j.candidates:=j.candidates || jsonb_build_object(k,jsonb_build_object('key',k,'nameKo',n,'kind',item->>'kind',
       'source',item->>'source','ratePerUnit',(item->>'ratePerUnit')::int,'imageUrl',item->>'imageUrl'));
   end loop;
   update rl.currency_jobs set request_id=null,sent=null,checked=now(),attempts=0,candidates=j.candidates,
     found_count=jsonb_array_length(rows0),due=now()+case when jsonb_array_length(rows0)=0 then interval '1 day' else interval '7 days' end
     where game_id=j.game_id;
 else
   update rl.currency_jobs set request_id=null,sent=null,checked=now(),attempts=attempts+1,
     due=now()+case when attempts=0 then interval '30 minutes' when attempts=1 then interval '6 hours' else interval '1 day' end
     where game_id=j.game_id;
 end if;
end $$;
revoke all on function rl.currency_tick(),rl.currency_key(text) from public,anon,authenticated;

create or replace function rl.currency_rows(g text) returns jsonb language sql stable set search_path=pg_catalog as $$
 select coalesce(jsonb_agg(to_jsonb(c) order by c."sortOrder",c."nameKo",c.id),'[]') from
 (select id,"nameKo","imageUrl","sortOrder","ratePerUnit","isActive" from public."Currency" where "gameId"=g) c
$$;
revoke all on function rl.currency_rows(text) from public,anon,authenticated;

create or replace function public.rl_currency_admin(g text, action text default 'list', payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare cid text:=payload->>'id'; n text:=trim(payload->>'nameKo'); img text:=nullif(trim(payload->>'imageUrl'),'');
 rate int; ids text[]; k text:=payload->>'key'; records jsonb; choices jsonb; games jsonb; live boolean;
begin
 if public.rl_catalog_admin() is not true then raise exception '관리자 전용'; end if;
 if action<>'list' then
   perform from public."Game" where id=g for update;
   if not found then raise exception '게임을 찾을 수 없어요.'; end if;
   perform from rl.currency_jobs where game_id=g for update;
   if action='retry' then
     insert into rl.currency_jobs(game_id) values(g)
       on conflict(game_id) do update set due=now(),attempts=0 where rl.currency_jobs.request_id is null;
   else
     if payload->>'version' is distinct from md5(rl.currency_rows(g)::text) then
       raise exception '목록이 바뀌었어요. 새로고침 후 다시 확인해 주세요.';
     end if;
     if action in ('approve','ignore') then
       update rl.currency_jobs set candidates=candidates-k,dismissed=array_append(dismissed,k)
         where game_id=g and candidates ? k and candidates->k=payload->'candidate';
       if not found then raise exception '후보가 바뀌었어요. 새로고침해 주세요.'; end if;
     end if;
     if action in ('save','approve') then
       if coalesce(rl.currency_key(n),'')='' or length(n)>60 or n ~ '[[:cntrl:]<>"'']' or strpos(n,chr(92))>0
         then raise exception '재화 이름을 확인해 주세요.'; end if;
       if img is not null and (length(img)>2048 or img !~ '^(https://[a-zA-Z0-9.-]+/|/[^/])[^[:space:]<>"'']*$' or strpos(img,chr(92))>0)
         then raise exception '이미지 주소를 확인해 주세요.'; end if;
       if payload->>'ratePerUnit' is not null and payload->>'ratePerUnit' !~ '^[1-9][0-9]{0,8}$'
         then raise exception '뽑기 비용은 양의 정수로 입력해 주세요.'; end if;
       rate:=(payload->>'ratePerUnit')::int;
       if action='approve' then cid:=null; end if;
       if exists(select from public."Currency" c where c."gameId"=g and c.id is distinct from cid
         and rl.currency_key(c."nameKo")=rl.currency_key(n)) then raise exception '숨김을 포함해 이미 등록된 이름이에요.'; end if;
       if cid is null then
         insert into public."Currency"(id,"gameId","nameKo","imageUrl","ratePerUnit","isActive","sortOrder")
           select gen_random_uuid()::text,g,n,img,rate,true,coalesce(max("sortOrder"),-1)+1 from public."Currency" where "gameId"=g;
       else
         update public."Currency" set "nameKo"=n,"imageUrl"=img,"ratePerUnit"=rate where "gameId"=g and id=cid;
         if not found then raise exception '재화를 찾을 수 없어요.'; end if;
       end if;
       update rl.currency_jobs set candidates=candidates-rl.currency_key(n) where game_id=g;
     elsif action='toggle' then
       update public."Currency" set "isActive"=not "isActive" where "gameId"=g and id=cid;
       if not found then raise exception '재화를 찾을 수 없어요.'; end if;
     elsif action='order' then
       ids:=array(select jsonb_array_elements_text(payload->'ids'));
       if cardinality(ids)<>(select count(*) from public."Currency" where "gameId"=g)
         or cardinality(ids)<>(select count(*) from public."Currency" where "gameId"=g and id=any(ids))
         then raise exception '순서가 바뀌었어요. 다시 확인해 주세요.'; end if;
       update public."Currency" c set "sortOrder"=a.pos-1 from unnest(ids) with ordinality a(id,pos)
         where c."gameId"=g and c.id=a.id;
     elsif action<>'ignore' then raise exception '지원하지 않는 작업'; end if;
   end if;
 end if;
 select coalesce(jsonb_agg(to_jsonb(t) order by t."nameKo",t.id),'[]') into games from (
   select a.id,a."nameKo",a."nameEn",a.slug,a."isActive",a."imageUrl",j.checked,j.due,
    (select count(*) from public."Currency" c where c."gameId"=a.id) as registered,
    (select count(*) from jsonb_object_keys(j.candidates)) as pending,
    case when j.game_id is null then 'idle' when j.request_id is not null then 'running'
      when j.due<=now() then 'queued' when j.attempts>0 then 'failed'
      when j.found_count=0 then 'empty' else 'done' end as state
    from public."Game" a left join rl.currency_jobs j on j.game_id=a.id
 ) t;
 if not exists(select from public."Game" where id=g) then g:=games->0->>'id'; end if;
 records:=rl.currency_rows(g);
 select coalesce(jsonb_agg(value order by key),'[]') into choices from rl.currency_jobs j,
   lateral jsonb_each(j.candidates) where j.game_id=g;
 select h.live into live from rl.catalog_http h where h.id=1;
 return jsonb_build_object('games',games,'selected',g,'rows',records,'version',md5(records::text),'candidates',choices,'live',coalesce(live,false));
end $$;
revoke all on function public.rl_currency_admin(text,text,jsonb) from public,anon;
grant execute on function public.rl_currency_admin(text,text,jsonb) to authenticated;
