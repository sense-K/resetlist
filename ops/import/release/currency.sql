create table if not exists rl.inventory_jobs (
 game_id text references public."Game"(id) on delete cascade,
 resource text not null check(resource in ('currency','server')), primary key(game_id,resource),
 due timestamptz not null default now(), request_id bigint, sent timestamptz,
 checked timestamptz, attempts int not null default 0, found_count int,
 candidates jsonb not null default '{}', dismissed text[] not null default '{}'
);
alter table rl.inventory_jobs add column if not exists issue text;
revoke all on rl.inventory_jobs from public,anon,authenticated;

-- Existing games receive one server lookup on rollout. Currency remains opt-in.
insert into rl.inventory_jobs(game_id,resource) select id,'server' from public."Game" on conflict do nothing;
create or replace view rl.currency_jobs as select * from rl.inventory_jobs where resource='currency' with check option;
create or replace view rl.server_jobs as select * from rl.inventory_jobs where resource='server' with check option;
revoke all on rl.currency_jobs,rl.server_jobs from public,anon,authenticated;

create or replace function rl.currency_enqueue() returns trigger language plpgsql
security definer set search_path=pg_catalog as $$
begin
 if tg_table_name='Game' then
   -- A changed identity invalidates even an in-flight response.
   update rl.inventory_jobs set due=now(), request_id=null,sent=null,checked=null,
     attempts=0,issue=null,found_count=null,candidates='{}',dismissed='{}' where game_id=new.id;
 else
   insert into rl.inventory_jobs(game_id,resource) values(new.game_id,'server'),(new.game_id,'currency')
   on conflict(game_id,resource) do update set due=now(),attempts=0 where rl.inventory_jobs.request_id is null;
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
-- A shared normalization key prevents both duplicate imports and hidden aliases
-- returning as suggestions. The placeholder 통합 is not the Global server.
create or replace function rl.server_key(n text) returns text language sql immutable strict
set search_path=pg_catalog as $$
 select case
 when v in ('kr','korea','한국','한국서버','한국섭','한섭') then '한국'
 when v in ('jp','japan','일본','일본서버','일섭') then '일본'
 when v in ('global','글로벌','글로벌서버') then '글로벌'
 when v in ('cn','china','중국','중국서버') then '중국'
 when v in ('asia','아시아','아시아서버') then '아시아'
 when v in ('eu','europe','유럽','유럽서버') then '유럽'
 when v in ('na','america','americas','northamerica','북미','아메리카','미주') then '아메리카'
 when v in ('sea','southeastasia','동남아','동남아시아') then '동남아시아'
 when v in ('apac','아시아태평양') then '아시아태평양'
 when v in ('tw','taiwan','대만') then '대만'
 when v in ('darkcacao','다크카카오','다크카카오쿠키') then '다크카카오'
 when v in ('americaeurope','americaseurope','아메리카유럽','유럽아메리카') then '아메리카유럽'
 when v in ('twhkmo','twhkmacao','대만홍콩마카오') then '대만홍콩마카오'
 else v end from (select regexp_replace(rl.currency_key(n),'[,·_./-]','','g') v) t
$$;
revoke all on function rl.server_key(text) from public,anon,authenticated;
create or replace function rl.inventory_tick(target text) returns void language plpgsql set search_path=pg_catalog as $$
declare j rl.inventory_jobs; reply record; req bigint; info jsonb; problem text; seen text[]:='{}'; rows0 jsonb; item jsonb; k text; n text;
begin
 select * into j from rl.inventory_jobs where resource=target and due<=now() order by due,game_id limit 1 for update skip locked;
 if not found then return; end if;
 if j.request_id is null then
   select jsonb_build_object('nameKo',"nameKo",'nameEn',"nameEn",'slug',slug) into info
    from public."Game" where id=j.game_id;
   select net.http_post(url:=endpoint,headers:=jsonb_build_object('Content-Type','application/json','x-catalog-token',token),
     body:=jsonb_build_object('op',target,'game',info),timeout_milliseconds:=90000)
     into req from rl.catalog_http where id=1 and live;
   if req is not null then
     update rl.inventory_jobs set request_id=req,sent=now(),due=now()+interval '15 seconds' where game_id=j.game_id and resource=target;
   end if;
   return;
 end if;
 select status_code,content into reply from net._http_response where id=j.request_id;
 if not found and j.sent>now()-interval '4 minutes' then
   update rl.inventory_jobs set due=now()+interval '15 seconds' where game_id=j.game_id and resource=target;
   return;
 end if;
 begin
   if reply.status_code=200 and octet_length(reply.content)<65536 then
     rows0:=reply.content::jsonb->'candidates';
     problem:=reply.content::jsonb->>'issue';
   end if;
 exception when invalid_text_representation then rows0:=null;
 end;
 if jsonb_typeof(rows0)='array' then
   for item in select value from jsonb_array_elements(rows0) limit 64 loop
     n:=trim(item->>'nameKo');
     if target='server' then
       k:=rl.server_key(n);
       if coalesce(n,'') !~ '^[가-힣a-zA-Z0-9· (),_.:/-]{1,40}$' or k='' or k=any(j.dismissed) or k=any(seen)
         or coalesce(item->>'kind','') not in ('official','wiki','guide','data','edition')
         or coalesce(item->>'source','') !~ '^https://[a-z0-9.-]+/[^[:space:]<>"]*$'
         or length(item->>'source')>2048 or n ~* '(선택|테스트|종료|점검|베타|^통합$|^전체$|^test$)'
         or exists(select from public."Server" s where s."gameId"=j.game_id and (rl.server_key(s."nameKo")=k
           or (s."nameKo"<>'통합' and rl.server_key(s."nameEn")=k))) then continue; end if;
       -- A reset clock cannot replace an earlier, explicit server listing.
       if item->>'kind'='edition' and j.candidates->k->>'kind' <> 'edition' then continue; end if;
       seen:=array_append(seen,k);
       j.candidates:=j.candidates || jsonb_build_object(k,jsonb_build_object('key',k,'nameKo',n,
          'kind',item->>'kind','source',item->>'source'));
       continue;
     end if;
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
   update rl.inventory_jobs set request_id=null,sent=null,checked=now(),attempts=0,issue=null,candidates=j.candidates,
     found_count=jsonb_array_length(rows0),due=now()+case when jsonb_array_length(rows0)=0 then interval '1 day' else interval '7 days' end
     where game_id=j.game_id and resource=target;
 else
   update rl.inventory_jobs set request_id=null,sent=null,checked=now(),attempts=attempts+1,
     issue=case when problem in ('title','unavailable','format','missing') then problem else 'response' end,
     due=now()+case when attempts=0 then interval '30 minutes' when attempts=1 then interval '6 hours' else interval '1 day' end
     where game_id=j.game_id and resource=target;
 end if;
end $$;
create or replace function rl.currency_tick() returns void language sql set search_path=pg_catalog as $$select rl.inventory_tick('currency')$$;
revoke all on function rl.inventory_tick(text),rl.currency_tick(),rl.currency_key(text) from public,anon,authenticated;

create or replace function rl.currency_rows(g text) returns jsonb language sql stable set search_path=pg_catalog as $$
 select coalesce(jsonb_agg(to_jsonb(c) order by c."sortOrder",c."nameKo",c.id),'[]') from
 (select id,"nameKo","imageUrl","sortOrder","ratePerUnit","isActive" from public."Currency" where "gameId"=g) c
$$;
revoke all on function rl.currency_rows(text) from public,anon,authenticated;

create or replace function rl.server_rows(g text) returns jsonb language sql stable set search_path=pg_catalog as $$
 select coalesce(jsonb_agg(to_jsonb(s) order by s."sortOrder",s."nameKo",s.id),'[]') from
 (select id,"nameKo","nameEn","sortOrder","isActive",
    (select count(*) from public."Listing" l where l."serverId"=srv.id) as listings
    from public."Server" srv where srv."gameId"=g) s
$$;
revoke all on function rl.server_rows(text) from public,anon,authenticated;

create or replace function rl.inventory_admin(target text, g text, action text, payload jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare cid text:=payload->>'id'; n text:=trim(payload->>'nameKo'); img text:=nullif(trim(payload->>'imageUrl'),'');
 rate int; ids text[]; k text:=payload->>'key'; records jsonb; choices jsonb; games jsonb; live boolean;
begin
 if public.rl_catalog_admin() is not true then raise exception '관리자 전용'; end if;
 if target='server' and action='retry_all' then
   insert into rl.inventory_jobs(game_id,resource) select id,'server' from public."Game"
    on conflict(game_id,resource) do update set due=now(),attempts=0 where rl.inventory_jobs.request_id is null;
 elsif action<>'list' then
   perform from public."Game" where id=g for update;
   if not found then raise exception '게임을 찾을 수 없어요.'; end if;
   perform from rl.inventory_jobs where game_id=g and resource=target for update;
   if action='retry' then
     insert into rl.inventory_jobs(game_id,resource) values(g,target)
       on conflict(game_id,resource) do update set due=now(),attempts=0 where rl.inventory_jobs.request_id is null;
   else
     if payload->>'version' is distinct from md5((case when target='server' then rl.server_rows(g) else rl.currency_rows(g) end)::text) then
       raise exception '목록이 바뀌었어요. 새로고침 후 다시 확인해 주세요.';
     end if;
     if action in ('approve','ignore') then
       update rl.inventory_jobs set candidates=candidates-k,dismissed=array_append(dismissed,k)
         where game_id=g and resource=target and candidates ? k and candidates->k=payload->'candidate';
       if not found then raise exception '후보가 바뀌었어요. 새로고침해 주세요.'; end if;
     end if;
     if target='server' and action in ('save','approve') then
       if coalesce(rl.server_key(n),'')='' or n !~ '^[가-힣a-zA-Z0-9· (),_.:/-]{1,40}$'
         then raise exception '서버 이름을 확인해 주세요.'; end if;
       if action='approve' then cid:=null; end if;
       if exists(select from public."Server" s where s."gameId"=g and s.id is distinct from cid
         and (rl.server_key(s."nameKo")=rl.server_key(n) or
           (s."nameKo"<>'통합' and rl.server_key(s."nameEn")=rl.server_key(n)))) then raise exception '숨김을 포함해 이미 등록된 서버예요.'; end if;
       if cid is null then
         insert into public."Server"(id,"gameId","nameKo","nameEn","isActive","sortOrder")
           select gen_random_uuid()::text,g,n,n,true,coalesce(max("sortOrder"),-1)+1 from public."Server" where "gameId"=g;
         if payload->>'hideDefault'='true' and n<>'통합' then
           update public."Server" set "isActive"=false where "gameId"=g and "nameKo"='통합' and "nameEn"='Global';
         end if;
       else
         update public."Server" set "nameEn"=case when "nameEn"="nameKo" then n else "nameEn" end,"nameKo"=n
          where "gameId"=g and id=cid;
         if not found then raise exception '서버를 찾을 수 없어요.'; end if;
       end if;
       update rl.inventory_jobs set candidates=candidates-rl.server_key(n) where game_id=g and resource=target;
     elsif target='server' and action='toggle' then
       update public."Server" set "isActive"=not "isActive" where "gameId"=g and id=cid;
       if not found then raise exception '서버를 찾을 수 없어요.'; end if;
       if not exists(select from public."Server" where "gameId"=g and "isActive")
         then raise exception '새 판매글에 사용할 서버를 하나 이상 남겨 주세요.'; end if;
     elsif target='server' and action='order' then
       ids:=array(select jsonb_array_elements_text(payload->'ids'));
       if cardinality(ids)<>(select count(*) from public."Server" where "gameId"=g)
         or cardinality(ids)<>(select count(*) from public."Server" where "gameId"=g and id=any(ids))
         then raise exception '순서가 바뀌었어요. 다시 확인해 주세요.'; end if;
       update public."Server" s set "sortOrder"=a.pos-1 from unnest(ids) with ordinality a(id,pos)
         where s."gameId"=g and s.id=a.id;
     elsif action in ('save','approve') then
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
       update rl.inventory_jobs set candidates=candidates-rl.currency_key(n) where game_id=g and resource=target;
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
   select a.id,a."nameKo",a."nameEn",a.slug,a."isActive",a."imageUrl",j.checked,j.due,j.issue,
    case when target='server' then (select count(*) from public."Server" s where s."gameId"=a.id)
      else (select count(*) from public."Currency" c where c."gameId"=a.id) end as registered,
    (select count(*) from jsonb_object_keys(j.candidates)) as pending,
    case when j.game_id is null then 'idle' when j.request_id is not null then 'running'
      when j.due<=now() then 'queued' when j.attempts>0 then 'failed'
      when j.found_count=0 then 'empty' else 'done' end as state
    from public."Game" a left join rl.inventory_jobs j on j.game_id=a.id and j.resource=target
 ) t;
 if not exists(select from public."Game" where id=g) then g:=games->0->>'id'; end if;
 records:=case when target='server' then rl.server_rows(g) else rl.currency_rows(g) end;
 select coalesce(jsonb_agg(value order by key),'[]') into choices from rl.inventory_jobs j,
   lateral jsonb_each(j.candidates) where j.game_id=g and j.resource=target;
 select h.live into live from rl.catalog_http h where h.id=1;
 return jsonb_build_object('games',games,'selected',g,'rows',records,'version',md5(records::text),'candidates',choices,'live',coalesce(live,false));
end $$;
revoke all on function rl.inventory_admin(text,text,text,jsonb) from public,anon,authenticated;
create or replace function public.rl_currency_admin(g text, action text default 'list', payload jsonb default '{}')
returns jsonb language sql security definer set search_path=pg_catalog as $$select rl.inventory_admin('currency',g,action,payload)$$;
create or replace function public.rl_server_admin(g text, action text default 'list', payload jsonb default '{}')
returns jsonb language sql security definer set search_path=pg_catalog as $$select rl.inventory_admin('server',g,action,payload)$$;
revoke all on function public.rl_server_admin(text,text,jsonb) from public,anon;
grant execute on function public.rl_server_admin(text,text,jsonb) to authenticated;
revoke all on function public.rl_currency_admin(text,text,jsonb) from public,anon;
grant execute on function public.rl_currency_admin(text,text,jsonb) to authenticated;

-- Keep historical sales editable, but prevent new listings using hidden IDs.
create or replace function rl.check_listing_server() returns trigger language plpgsql
security definer set search_path=pg_catalog as $$
begin
 if tg_op='UPDATE' and new."serverId" is not distinct from old."serverId"
    and new."gameId" is not distinct from old."gameId" then return new; end if;
 if new."serverId" is not null and not exists(
    select from public."Server" where id=new."serverId" and "gameId"=new."gameId" and "isActive")
 then raise exception '판매 가능한 서버를 다시 선택해 주세요.'; end if;
 return new;
end $$;
revoke all on function rl.check_listing_server() from public,anon,authenticated;
create or replace trigger rl_check_listing_server before insert or update of "serverId","gameId" on public."Listing"
 for each row execute function rl.check_listing_server();

-- One small response for the game hub, with no catalog contents or HTTP fields.
create or replace function public.rl_inventory_summary() returns jsonb language plpgsql
security definer set search_path=pg_catalog as $$
begin
 if public.rl_catalog_admin() is not true then raise exception '관리자 전용'; end if;
 return (select coalesce(jsonb_object_agg(g.id,jsonb_build_object(
   'servers',coalesce(s.n,0),'characters',coalesce(c.n,0),'currencies',coalesce(m.n,0),
   'serverPending',coalesce((select count(*) from jsonb_object_keys(sj.candidates)),0),
   'currencyPending',coalesce((select count(*) from jsonb_object_keys(cj.candidates)),0),
   'serverBusy',coalesce(sj.request_id is not null or sj.due<=now(),false),
   'currencyBusy',coalesce(cj.request_id is not null or cj.due<=now(),false)
  )),'{}') from public."Game" g
  left join (select "gameId",count(*) n from public."Server" where "isActive" group by "gameId") s on g.id=s."gameId"
  left join (select "gameId",count(*) n from public."Currency" where "isActive" group by "gameId") m on g.id=m."gameId"
  left join (select "gameId",count(*) n from public."Character" where "isActive" group by "gameId") c on g.id=c."gameId"
  left join rl.server_jobs sj on g.id=sj.game_id left join rl.currency_jobs cj on g.id=cj.game_id);
end $$;
revoke all on function public.rl_inventory_summary() from public,anon;
grant execute on function public.rl_inventory_summary() to authenticated;
