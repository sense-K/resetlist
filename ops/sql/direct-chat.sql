-- playsense / resetlist. Apply as a single migration. Legacy Trade rows stay intact.
create schema rl;
revoke all on schema rl from public, anon, authenticated;
create table rl.rooms(
 id uuid primary key default gen_random_uuid(), listing text not null, buyer text not null, seller text not null, check(buyer<>seller),
 title text not null, price int not null, amount int check(amount>0),
 stage text not null default 'chat' check(stage in ('chat','offer','reserved','waiting','sent','delivered','hold','done','cancelled')),
 rev int not null default 0, slot int, bank text, until_at timestamptz, sent_at timestamptz, delivered_at timestamptz,
 prior text, cancel_by text, resume_by text, returned boolean default false, refunded boolean default false,
 offer_version timestamptz, reserved_at timestamptz, trade_id text, opened timestamptz default now(), changed timestamptz default now(),
 check ((slot is not null)=(stage in ('reserved','waiting','sent','delivered','hold','done')))
);
create unique index rl_thread on rl.rooms(listing,buyer) where stage not in ('done','cancelled');
create unique index rl_unit on rl.rooms(listing,slot) where slot is not null;
create index on rl.rooms(seller,changed desc);
create index on rl.rooms(buyer,changed desc);
create table rl.messages(
 seq bigint generated always as identity primary key, room uuid not null references rl.rooms on delete cascade,
 author text not null, kind text not null, body text not null, stamp timestamptz default clock_timestamp(),
 nonce uuid, unique(room,author,nonce)
);
create index on rl.messages(room,seq);
create table rl.blocks(owner_id text, peer text, primary key(owner_id,peer));
create table rl.reports(id bigint generated always as identity primary key,room uuid, reporter text, reason text,
 stamp timestamptz default now(), resolved_at timestamptz, note text);
create table public.rl_pulse(
 owner_id text not null, room uuid not null, latest bigint not null default 0, seen bigint not null default 0,
 unread int not null default 0, stamp timestamptz default now(), primary key(owner_id,room)
);
alter table public.rl_pulse enable row level security;
revoke all on public.rl_pulse from public, anon, authenticated;
grant select on public.rl_pulse to authenticated;
create policy rl_own_updates on public.rl_pulse for select to authenticated using (owner_id=(select auth.uid())::text);
alter publication supabase_realtime add table public.rl_pulse;

create policy rl_retire_old_checkout on public."Trade" as restrictive for insert to authenticated,anon with check(false);
create policy rl_final_locked on public."Trade" as restrictive for update to authenticated,anon using (status in ('active','seller_confirmed')) with check (status in ('active','seller_confirmed','cancelled','completed'));
create policy rl_review_after_receipt on public."Review" as restrictive for insert to authenticated
 with check ("reviewerId"=auth.uid()::text and exists(select 1 from public."Trade" t where t."buyerId"=auth.uid()::text and t."sellerId"="Review"."sellerId"
 and t."listingId"="Review"."listingId" and t.status='completed') and rating between 1 and 5);

alter table public."Listing" add column "chatCapacity" integer, add column "accountUid" text check ("accountUid" is null or ("accountUid" ~ '^[0-9]{6,12}$' and coalesce("chatCapacity",stock)=1)), add column "chatLocked" boolean not null default false;
create unique index rl_seller_uid on public."Listing" ("userId","gameId","accountUid") where "accountUid" is not null;
alter table public."Trade" add column "dealPrice" int;
create policy rl_private_deal on public."Trade" as restrictive for select to anon,authenticated
 using ("dealPrice" is null or auth.uid()::text in ("sellerId","buyerId"));
create policy rl_keep_deals on public."Trade" as restrictive for delete to anon,authenticated
 using ("dealPrice" is null);
-- A browser keeps this random request id until registration succeeds, including retries after a lost response.
alter table public."Listing" add column "publishRequest" uuid;
create unique index rl_publish_once on public."Listing" ("userId","publishRequest") where "publishRequest" is not null;
create policy rl_participant_edit on public."Listing" as restrictive for update to anon,authenticated
 using ("userId"=auth.uid()::text or (status in ('trading','seller_confirmed') and not "chatLocked" and exists(
  select from public."Trade" t where t."listingId"="Listing".id and t."buyerId"=auth.uid()::text and t."dealPrice" is null))) with check (true);

revoke select on public."Listing" from public,anon,authenticated;
revoke select ("kakaoOpenChatUrl","contactInfo","accountUid") on public."Listing" from public,anon,authenticated;
grant select (id,"userId","gameId","serverId",price,"discountAmount",description,screenshots,status,"isBulkListing","viewCount","createdAt","updatedAt",type,stock,"isAlwaysOn","bumpedAt","recentViewCount","isHot",images,"autoCompletedAt","chatLocked","chatCapacity") on public."Listing" to anon,authenticated;
create function public.rl_legacy_contact(p_listing text) returns text language sql stable security definer set search_path='' as $$
 select l."kakaoOpenChatUrl" from public."Listing" l where l.id=p_listing and exists(
 select 1 from public."Trade" t where t."listingId"=l.id and t."sellerId"=l."userId" and t."buyerId"=auth.uid()::text and t.status in ('active','seller_confirmed') and t."dealPrice" is null)
$$;

create function rl.guard() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_table_name='Listing' and tg_op='UPDATE' then
   if new.status='active' and new.stock=0 and old."chatCapacity" is not null then raise exception '판매 가능한 재고가 없어요'; end if;
   if old."accountUid" is not null and (new."accountUid" is distinct from old."accountUid" or new."gameId"<>old."gameId") then raise exception 'UID 등록 후 게임과 UID를 바꿀 수 없어요'; end if;
 end if;
 if current_user in ('anon','authenticated') then
   if tg_table_name='Trade' then
     if new.id<>old.id or new."buyerId"<>old."buyerId" or new."sellerId"<>old."sellerId" or new."listingId"<>old."listingId"
       or new."dealPrice" is distinct from old."dealPrice" then raise exception '고정된 거래 정보입니다'; end if;
   elsif tg_op='INSERT' then
     if new."userId" is distinct from auth.uid()::text or new.status is distinct from 'active' or new.stock is null or new.stock not between 1 and 99 or new."chatLocked" or new."chatCapacity" is not null then raise exception '재고와 상태를 확인해 주세요'; end if;
   elsif tg_op='DELETE' then
     if old."chatCapacity" is not null or old."chatLocked" or old.status in ('trading','seller_confirmed') then raise exception '거래 중에는 삭제할 수 없어요'; end if;
   elsif new.status is null or new.stock is null or new."publishRequest" is distinct from old."publishRequest"
       or new."accountUid" is distinct from old."accountUid" or (new."autoCompletedAt" is not null and new."autoCompletedAt" is distinct from old."autoCompletedAt")
       or (old."userId" is distinct from auth.uid()::text and
           (to_jsonb(new)-array['status','updatedAt']) is distinct from (to_jsonb(old)-array['status','updatedAt']))
       or new.id<>old.id or new."userId"<>old."userId" or new."chatLocked"<>old."chatLocked" or new."chatCapacity" is distinct from old."chatCapacity"
       or (old."chatLocked" and (to_jsonb(new)-array['bumpedAt','updatedAt','viewCount','recentViewCount','isHot']) is distinct from (to_jsonb(old)-array['bumpedAt','updatedAt','viewCount','recentViewCount','isHot']))
       or (old.status in ('active','sold') and new.status<>old.status)
       or (new.stock<>old.stock and (old."chatCapacity" is not null or new.stock not between 1 and 99))
       then raise exception '거래 중이거나 변경할 수 없는 판매 정보예요';
   end if;
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
create trigger rl_guard_listing before insert or update or delete on public."Listing" for each row execute function rl.guard();
create trigger rl_guard_trade before update on public."Trade" for each row execute function rl.guard();
create function rl.guard_items() returns trigger language plpgsql security definer set search_path='' as $$
declare k text;
begin
 if tg_op='UPDATE' and new."listingId" is distinct from old."listingId" then raise exception '다른 판매글로 옮길 수 없어요'; end if;
 if tg_op='DELETE' then k:=old."listingId"; else k:=new."listingId"; end if;
 perform 1 from public."Listing" where id=k for update;
 if exists(select 1 from public."Listing" where id=k and
   ("chatLocked" or ("userId" is distinct from auth.uid()::text and auth.email() is distinct from 'zzabhm@gmail.com'))) then
   raise exception '거래 중이거나 권한이 없어요';
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
create trigger rl_guard_char before insert or update or delete on public."ListingCharacter" for each row execute function rl.guard_items();
create trigger rl_guard_currency before insert or update or delete on public."ListingCurrency" for each row execute function rl.guard_items();

-- Keep inventory, characters and currencies atomic even on a failed bulk import.
create function public.rl_remove(p_listing text) returns void language plpgsql security invoker set search_path='' as $$
begin
 perform 1 from public."Listing" where id=p_listing and "userId"=auth.uid()::text and status='active'
   and "chatCapacity" is null and not "chatLocked" for update;
 if not found or exists(select from public."Trade" where "listingId"=p_listing) then
   raise exception '거래 기록이 있는 판매글은 삭제할 수 없어요';
 end if;
 delete from public."ListingCharacter" where "listingId"=p_listing;
 delete from public."ListingCurrency" where "listingId"=p_listing;
 delete from public."Listing" where id=p_listing;
 if not found then raise exception '판매글을 삭제할 수 없어요'; end if;
end $$;

create function public.rl_publish(p_posts jsonb) returns text[] language plpgsql security invoker set search_path='' as $$
declare me text:=auth.uid()::text; post jsonb; k text; ids text[]:='{}'; kind text; qty int; cost int;
begin
 if me is null or coalesce(jsonb_array_length(p_posts),0)=0 then raise exception '로그인과 등록 내용을 확인해 주세요'; end if;
 for post in select value from jsonb_array_elements(p_posts) loop
   qty:=coalesce((post->>'stock')::int,1); cost:=(post->>'price')::int;
   if cost is null or cost not between 1 and 999999999 or qty not between 1 and 99 or not exists(
     select 1 from public."Server" where id=post->>'server' and "gameId"=post->>'game') then raise exception '서버·수량·가격을 확인해 주세요'; end if;
   kind:=case when jsonb_array_length(post->'chars')=0 and jsonb_array_length(post->'currencies')>0 then 'currency' else 'reroll' end;
   if post->>'edit' is null then
     k:='c'||replace(gen_random_uuid()::text,'-','');
     insert into public."Listing"(id,"userId","gameId","serverId",type,stock,price,description,images,"updatedAt","accountUid","publishRequest")
     values(k,me,post->>'game',post->>'server',kind,qty,cost,post->>'description',coalesce(post->'images','[]'),now(),post->>'uid',(post->>'request')::uuid);
   else
     k:=post->>'edit';
     update public."Listing" set "gameId"=post->>'game',"serverId"=post->>'server',type=kind,stock=qty,
        "isAlwaysOn"=false,price=cost,description=post->>'description',images=coalesce(post->'images','[]'),"updatedAt"=now()
        where id=k and "userId"=me and status='active' and not "chatLocked";
     if not found then raise exception '이 판매글은 현재 수정할 수 없어요'; end if;
     delete from public."ListingCharacter" where "listingId"=k;
     delete from public."ListingCurrency" where "listingId"=k;
   end if;
   insert into public."ListingCharacter"("listingId","characterId",count)
     select k,x->>'id',(x->>'count')::int from jsonb_array_elements(post->'chars') x;
   insert into public."ListingCurrency"("listingId","currencyId",amount)
     select k,x->>'id',(x->>'amount')::bigint from jsonb_array_elements(post->'currencies') x;
   ids:=array_append(ids,k);
 end loop;
 return ids;
end $$;

create function rl.sync_stock(k text) returns void language plpgsql set search_path='' as $$
declare busy int; sold int; capacity int;
begin
 select coalesce("chatCapacity",stock) into capacity from public."Listing" where id=k for update;
 select count(*) filter(where stage<>'done'),count(*) filter(where stage='done') into busy,sold
 from rl.rooms where listing=k and slot is not null;
 update public."Listing" set "chatLocked"=busy>0, "chatCapacity"=case when busy+sold>0 then capacity end,
 stock=capacity-busy-sold, status=case when sold=capacity then 'sold' when sold+busy=capacity then 'trading' else 'active' end
 where id=k;
end $$;

create function rl.emit(r rl.rooms,who text,typ text,msg text,p_key uuid default null) returns void
language plpgsql set search_path='' as $$
declare n bigint;
begin
 insert into rl.messages(room,author,kind,body,nonce) values(r.id,who,typ,msg,p_key) returning seq into n;
 insert into public.rl_pulse(owner_id,room,latest,unread,stamp)
 select a,r.id,n,case when a=who then 0 else 1 end,clock_timestamp() from unnest(array[r.seller,r.buyer]) as a
 on conflict(owner_id,room) do update set latest=excluded.latest, unread=rl_pulse.unread+excluded.unread,stamp=excluded.stamp;
end $$;

create function public.rl_open(p_listing text) returns uuid language plpgsql security definer set search_path='' as $$
declare me text:=auth.uid()::text; l public."Listing"%rowtype; key uuid;
begin
 select * into l from public."Listing" where id=p_listing for update;
 if me is null or l.id is null or l."userId"=me or not exists(select 1 from public."User" where id=me) then raise exception '로그인과 판매 정보를 확인해 주세요'; end if;
 select id into key from rl.rooms where listing=l.id and buyer=me and stage not in ('done','cancelled');
 if found then return key; end if;
 if l.status<>'active' or l.stock<1 or exists(select 1 from public."Trade" where "listingId"=l.id and status in ('active','seller_confirmed')) or exists(select 1 from rl.blocks where (owner_id,peer) in ((me,l."userId"),(l."userId",me))) then raise exception '지금은 문의할 수 없어요'; end if;
 if (select count(*) from rl.rooms where buyer=me and opened>now()-interval '10 minutes')>=25 then raise exception '잠시 후 다시 시도해 주세요'; end if;
 insert into rl.rooms(listing,buyer,seller,title,price) values(l.id,me,l."userId",
 concat_ws(' · ',(select "nameKo" from public."Game" where id=l."gameId"),(select "nameKo" from public."Server" where id=l."serverId")),l.price) returning id into key;
 return key;
end $$;

create function public.rl_act(p_room uuid,p_action text,p_rev int,p_value text default '',p_nonce uuid default null)
returns void language plpgsql security definer set search_path='' as $$
declare
 me text:=auth.uid()::text; r rl.rooms%rowtype; l public."Listing"%rowtype; b boolean; s boolean;
 prev text; msg text; val text:=btrim(coalesce(p_value,'')); n int; partner text; k text; other rl.rooms%rowtype;
begin
 select listing into k from rl.rooms where id=p_room and me in (buyer,seller);
 if k is null then raise exception '이 채팅에 접근할 수 없어요'; end if;
 -- Always lock the listing before the room.
 select * into l from public."Listing" where id=k for update;
 select * into r from rl.rooms where id=p_room for update;
 if r.id is null then raise exception '채팅이 종료됐어요'; end if;
 b:=me=r.buyer; s:=me=r.seller; partner:=case when b then r.seller else r.buyer end;
 prev:=r.stage;
 if p_nonce is not null and exists(select 1 from rl.messages where room=r.id and author=me and nonce=p_nonce) then return; end if;
 if p_action='report' and length(val) between 2 and 500 then
   if not exists(select 1 from rl.reports where reporter=me and room=r.id and resolved_at is null) then
     insert into rl.reports(room,reporter,reason) values(r.id,me,val);
   end if;
   if r.stage not in ('waiting','sent','delivered') then return; end if;
   r.prior:=prev; r.stage:='hold'; r.resume_by:=null; msg:='거래 문제 접수 · 처리 보류';
 elsif p_action in ('block','unblock') then
   if p_action='unblock' then delete from rl.blocks where owner_id=me and peer=partner;
   else
     if exists(select 1 from rl.rooms x where (x.buyer,x.seller) in ((me,partner),(partner,me)) and x.slot is not null and x.stage<>'done') then raise exception '진행 중인 거래는 문제 신고를 이용해 주세요'; end if;
     insert into rl.blocks values(me,partner) on conflict do nothing;
   end if;
   return;
 elsif p_action in ('message','photo','offer','accept') and exists(select 1 from rl.blocks x where (x.owner_id,x.peer) in ((me,partner),(partner,me))) then
   raise exception '대화가 제한된 상대예요';
 elsif p_action in ('message','photo') then
   if length(val) not between 1 and 1500 or p_nonce is null then raise exception '메시지를 확인해 주세요'; end if;
   if (select count(*) from rl.messages where room=p_room and author=me and stamp>now()-interval '1 minute')>=40 then raise exception '잠시 후 다시 보내 주세요'; end if;
   if p_action='photo' and (val not like r.id::text||'/'||me||'/%' or not exists(select 1 from storage.objects where bucket_id='rl-images' and name=val)) then raise exception '사진 업로드를 확인해 주세요'; end if;
   perform rl.emit(r,me,p_action,val,p_nonce); return;
 elsif p_rev is distinct from r.rev and not (p_action='sent' and b and prev='hold' and r.prior='waiting') then raise exception '상태가 변경됐어요. 다시 확인해 주세요';
 elsif p_action='offer' and b and prev='chat' and val ~ '^[1-9][0-9]{0,8}$' then
   if l.id is null or l."userId"<>r.seller or l.status<>'active' or l.stock<1 then raise exception '남은 재고가 없어요'; end if;
   r.offer_version:=l."updatedAt"; r.amount:=val::int; r.price:=l.price; r.stage:='offer'; r.until_at:=now()+interval '10 minutes';
   msg:='구매자가 '||r.amount||'원에 거래를 제안했어요';
 elsif p_action='accept' and s and prev='offer' and r.until_at>clock_timestamp() then
   if l.id is null or l."userId"<>r.seller or l.status<>'active' or l.stock<1 or exists(select 1 from public."Trade" where "listingId"=k and status in ('active','seller_confirmed')) or l."updatedAt" is distinct from r.offer_version or l.price<>r.price or l."userId"<>me then raise exception '판매 정보가 변경됐거나 재고가 없어요'; end if;
   if length(val) not between 5 and 92 or val !~ '^[가-힣a-zA-Z0-9 ()·*-]+$' or val !~ '^[^0-9]+ [0-9][0-9 -]{3,28}[0-9] [^0-9]+$' then raise exception '은행, 계좌번호, 예금주를 확인해 주세요'; end if;
   select i into n from generate_series(1,coalesce(l."chatCapacity",l.stock)) i where not exists(select 1 from rl.rooms x where x.listing=k and x.slot=i) order by i limit 1;
   if n is null then raise exception '이미 거래 중이에요'; end if;
   r.slot:=n; r.stage:='reserved'; r.bank:=val; r.reserved_at:=now(); r.until_at:=now()+interval '10 minutes';
   msg:='판매자가 제안을 수락했어요. 10분 안에 입금 정보를 확인하세요';
 elsif p_action='cancel' and prev in ('offer','reserved') then
   r.stage:='chat'; r.slot:=null; r.bank:=null; r.until_at:=null; r.amount:=null;
   msg:='입금 정보 공개 전 거래가 취소됐어요';
 elsif p_action='reveal' and b and prev='reserved' and r.until_at>clock_timestamp() then
   r.stage:='waiting'; r.until_at:=now()+interval '15 minutes'; msg:='구매자가 입금 정보를 열었어요. 15분 뒤에도 자동 취소되지 않아요';
 elsif p_action='sent' and b and (prev='waiting' or (prev='hold' and r.prior='waiting')) and r.sent_at is null then
   r.sent_at:=clock_timestamp(); r.until_at:=null; r.cancel_by:=null; r.resume_by:=null;
   if prev='hold' and exists(select 1 from rl.reports where room=r.id and reporter is not null and resolved_at is null) then
     r.prior:='sent';
   else r.stage:='sent'; r.prior:=null; end if;
   msg:='구매자 송금 신고 · '||r.amount||'원. 판매자는 은행 앱에서 실제 입금 내역과 금액을 직접 확인하세요';
 elsif p_action='deliver' and s and prev='sent' then
   r.stage:='delivered'; r.delivered_at:=clock_timestamp(); msg:='판매자가 계정 전달을 마쳤어요. 로그인과 연동 상태를 확인하세요';
 elsif p_action='receive' and b and prev='delivered' then
   r.stage:='done'; r.bank:=null; r.trade_id:='d'||replace(r.id::text,'-','');
   perform 1 from public."User" where id=r.seller for update;
   if not exists(select 1 from public."Trade" where "buyerId"=me and "sellerId"=r.seller and status='completed') then
     update public."User" set "tradeCount"=coalesce("tradeCount",0)+1 where id=r.seller;
   end if;
   insert into public."Trade"(id,"listingId","buyerId","sellerId",type,status,"createdAt","completedAt","dealPrice")
     values(r.trade_id,r.listing,me,r.seller,'normal','completed',r.reserved_at,now(),r.amount);
   msg:='구매자가 인수를 확인했어요. 거래가 완료됐어요';
 elsif p_action='hold' and prev in ('waiting','sent','delivered') then
   r.prior:=prev; r.stage:='hold'; r.resume_by:=null; msg:='취소 요청 · 양측 확인 전까지 재판매할 수 없어요';
 elsif p_action='resume' and prev='hold' and not r.refunded and not r.returned then
   r.cancel_by:=null;
   if r.resume_by=partner then r.stage:=r.prior; r.resume_by:=null; r.prior:=null; msg:='양측 동의로 거래가 재개됐어요';
   elsif r.resume_by is null then r.resume_by:=me; msg:='상대방에게 거래 재개를 요청했어요';
   else raise exception '상대방의 확인을 기다려 주세요'; end if;
 elsif p_action='unpaid' and prev='hold' and r.sent_at is null then
   r.resume_by:=null;
   if r.cancel_by=partner then r.stage:='cancelled'; msg:='양측이 미입금을 확인해 거래가 취소됐어요';
   elsif r.cancel_by is null then r.cancel_by:=me; msg:='미송금·미입금 확인 요청';
   else raise exception '상대방의 확인을 기다려 주세요'; end if;
 elsif p_action='return' and s and prev='hold' and r.sent_at is not null and not r.returned then
   r.returned:=true; r.resume_by:=null; msg:='판매자가 계정 보유 또는 반환을 확인했어요';
 elsif p_action='refund' and s and prev='hold' and r.returned and not r.refunded then
   r.refunded:=true; msg:='판매자가 환불 송금을 알렸어요. 구매자는 실제 입금을 확인하세요';
 elsif p_action='refunded' and b and prev='hold' and r.refunded then
   r.stage:='cancelled'; msg:='구매자가 환불 수령을 확인해 거래가 취소됐어요';
 else raise exception '지금 할 수 없는 요청이에요. 상태와 입력값을 확인해 주세요'; end if;
 if r.stage='cancelled' then r.slot:=null; r.bank:=null; r.until_at:=null; end if;
 update rl.rooms set stage=r.stage,rev=rev+1,offer_version=r.offer_version,changed=clock_timestamp(),price=r.price,amount=r.amount,slot=r.slot,bank=r.bank,until_at=r.until_at,
 sent_at=r.sent_at,delivered_at=r.delivered_at,prior=r.prior,cancel_by=r.cancel_by,resume_by=r.resume_by,
 refunded=r.refunded,returned=r.returned,reserved_at=r.reserved_at,trade_id=r.trade_id where id=r.id;
 perform rl.emit(r,me,'event',msg,p_nonce);
 if r.stage in ('reserved','done','cancelled') or (prev='reserved' and r.stage='chat') then
   perform rl.sync_stock(k);
   if l.stock=0 and r.slot is null then
     for other in select * from rl.rooms where listing=k and stage in ('offer','chat') and id<>r.id loop
       perform rl.emit(other,'system','event','판매 가능한 재고가 다시 생겼어요');
     end loop;
   end if;
 end if;
end $$;

create function public.rl_inbox(p_room uuid default null) returns setof jsonb language sql security definer stable set search_path='' as $$
 select (to_jsonb(r)-'bank')||jsonb_build_object(
   'bank',case when p_room=r.id and r.stage='waiting' and auth.uid()::text=r.buyer then r.bank end,
   'stock',case when l.status='active' then l.stock else 0 end, 'status',l.status,
   'nickname',u.nickname,'unread',coalesce(p.unread,0),'seen',coalesce(q.seen,0),'stamp',coalesce(p.stamp,r.opened),
   'preview',case when m.kind='photo' then '사진' else left(m.body,80) end,
   'blocked',exists(select 1 from rl.blocks x where x.owner_id=auth.uid()::text and x.peer=u.id))
 from rl.rooms r left join public."Listing" l on l.id=r.listing
 left join public."User" u on u.id=case when r.buyer=auth.uid()::text then r.seller else r.buyer end
 left join public.rl_pulse p on p.room=r.id and p.owner_id=auth.uid()::text
 left join public.rl_pulse q on q.room=r.id and q.owner_id=u.id
 left join rl.messages m on m.seq=p.latest
 where auth.uid()::text in (r.seller,r.buyer) and (p_room is null or r.id=p_room)
 and (r.buyer=auth.uid()::text or p.latest>0)
 order by coalesce(p.stamp,r.opened) desc
$$;
create function public.rl_log(p_room uuid,p_before bigint default null) returns setof jsonb language sql stable security definer set search_path='' as $$
 select to_jsonb(m)-'nonce' from rl.messages m join rl.rooms r on r.id=m.room
 where m.room=p_room and auth.uid()::text in (r.seller,r.buyer) and (p_before is null or m.seq<p_before)
 order by m.seq desc limit 80
$$;
create function public.rl_read(p_room uuid,p_seq bigint) returns void language sql security definer set search_path='' as $$
 update public.rl_pulse set unread=0,seen=latest where room=p_room and owner_id=auth.uid()::text and latest=p_seq and seen<latest
$$;
create function public.rl_cases(p_case bigint default null,p_note text default null) returns setof jsonb language plpgsql security definer set search_path='' as $$
begin
 if auth.email() is distinct from 'zzabhm@gmail.com' then raise exception '권한 없음'; end if;
 if p_case is not null and length(trim(p_note)) between 2 and 500 then
   update rl.reports set resolved_at=now(),note=p_note where id=p_case and resolved_at is null;
 end if;
 return query select to_jsonb(x)||jsonb_build_object('listing',r.listing,'stage',r.stage,'amount',r.amount,'sent_at',r.sent_at)
 from rl.reports x join rl.rooms r on r.id=x.room where resolved_at is null order by x.id;
end $$;

create function rl.nag() returns void language plpgsql set search_path='' as $$
declare x record; r rl.rooms%rowtype;
begin
 insert into rl.reports(room,reason)
 select a.id,'계좌 공개 후 거래가 24시간 이상 진행되지 않음' from rl.rooms a
 where a.stage in ('waiting','sent','delivered','hold') and a.changed<now()-interval '24 hours'
 and not exists(select 1 from rl.reports c where c.room=a.id and (c.resolved_at is null or c.stamp>=a.changed));
 for x in select id,listing from rl.rooms where until_at<=now() and stage in ('offer','reserved','waiting') order by listing loop
   perform 1 from public."Listing" where id=x.listing for update skip locked;
   if not found and exists(select 1 from public."Listing" where id=x.listing) then continue; end if;
   select * into r from rl.rooms where id=x.id and until_at<=now() and stage in ('offer','reserved','waiting') for update;
   if not found then continue; end if;
   if r.stage='waiting' then
     update rl.rooms set until_at=null where id=r.id;
     perform rl.emit(r,'system','event','입금 예정 시간이 지났어요. 송금 여부를 확인해 주세요. 재고는 계속 확보돼요');
   else
     update rl.rooms set rev=rev+1,slot=null,stage='chat',bank=null,amount=null,until_at=null,changed=now() where id=r.id;
     perform rl.emit(r,'system','event','입금 정보 공개 전 10분이 지나 제안 또는 예약이 만료됐어요');
     if r.stage='reserved' then perform rl.sync_stock(x.listing); end if;
   end if;
 end loop;
end $$;
select cron.schedule('rl-expire-before-bank','* * * * *','select rl.nag()');

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('rl-images','rl-images',false,5242880,array['image/jpeg','image/png','image/webp']);
create function public.rl_photo_allowed(p_name text,writing boolean) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from rl.rooms r where r.id::text=split_part(p_name,'/',1)
 and auth.uid()::text in (r.buyer,r.seller) and (not writing or
 (split_part(p_name,'/',2)=auth.uid()::text and not exists(select from rl.blocks x
 where (x.owner_id,x.peer) in ((r.seller,r.buyer),(r.buyer,r.seller))))))
$$;
-- Other permissive bucket policies must never widen chat access.
create policy rl_picture_guest on storage.objects as restrictive for all to anon
 using (bucket_id<>'rl-images') with check (bucket_id<>'rl-images');
create policy rl_picture_isolation on storage.objects as restrictive for all to authenticated
 using (bucket_id<>'rl-images' or public.rl_photo_allowed(name,false))
 with check (bucket_id<>'rl-images' or public.rl_photo_allowed(name,true));
create policy rl_picture_write on storage.objects for insert to authenticated with check(bucket_id='rl-images' and public.rl_photo_allowed(name,true));
create policy rl_picture_read on storage.objects for select to authenticated using(bucket_id='rl-images' and public.rl_photo_allowed(name,false));
do $$
declare fn regprocedure;
begin
 for fn in select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace and proname in
 ('rl_remove','rl_publish','rl_open','rl_act','rl_inbox','rl_log','rl_read','rl_cases','rl_legacy_contact','rl_photo_allowed') loop
   execute format('revoke all on function %s from public,anon',fn);
   execute format('grant execute on function %s to authenticated',fn);
 end loop;
end $$;

-- Notifications: one private queue, no messages, payment details or emails in client push payload.
-- One request per channel lets the v1 Edge Function's aggregate result acknowledge
-- exactly one delivery. Keep a stable sequence for Resend idempotency across retries.
create table rl.delivery(
 owner_id text,room uuid,channel text check(channel in ('push','email')),latest bigint not null,
 due timestamptz not null, attempts integer not null default 0, request_id bigint,
 ticket text unique, claimed boolean not null default false, done boolean not null default false,
 primary key(owner_id,room,channel)
);
create table rl.prefs(owner_id text primary key, email boolean default false, subscription jsonb);
create table rl.server(id boolean primary key default true check(id), vapid jsonb, token text default gen_random_uuid()::text);
insert into rl.server(id) values(true);
create function rl.queue() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.unread=0 then delete from rl.delivery where owner_id=new.owner_id and room=new.room;
 elsif tg_op='INSERT' or new.unread>old.unread then
   insert into rl.delivery(owner_id,room,channel,latest,due)
   select new.owner_id,new.room,'push',new.latest,now() from rl.prefs where owner_id=new.owner_id and subscription is not null
   union all
   select new.owner_id,new.room,'email',new.latest,now()+interval '5 minutes' from rl.prefs where owner_id=new.owner_id and email
   on conflict do nothing;
 end if;
 return new;
end $$;
create trigger rl_enqueue after insert or update on public.rl_pulse for each row execute function rl.queue();

create function public.rl_preferences(p_email boolean default null,p_sub jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me text:=auth.uid()::text;
begin
 if me is null then raise exception '로그인이 필요해요'; end if;
 if p_sub is not null and p_sub <> '{}'::jsonb and
 (jsonb_typeof(p_sub->'endpoint') is distinct from 'string' or jsonb_typeof(p_sub->'keys') is distinct from 'object' or length(p_sub::text)>4096 or coalesce(p_sub->>'endpoint','') !~ '^https://(fcm[.]googleapis[.]com|updates[.]push[.]services[.]mozilla[.]com|web[.]push[.]apple[.]com|[a-z0-9-]+[.]notify[.]windows[.]com)/') then raise exception '지원되지 않는 알림 주소입니다'; end if;
 if p_sub->>'endpoint' is not null then
   update rl.prefs set subscription=null where owner_id<>me and subscription->>'endpoint'=p_sub->>'endpoint';
 end if;
 insert into rl.prefs(owner_id,email,subscription) values(me,coalesce(p_email,false),nullif(p_sub,'{}'::jsonb))
 on conflict(owner_id) do update set email=coalesce(p_email,rl.prefs.email), subscription=case when p_sub is null then rl.prefs.subscription else nullif(p_sub,'{}'::jsonb) end;
 return (select jsonb_build_object('email',email,'push',subscription is not null,'key',vapid->>'publicKey') from rl.prefs cross join rl.server where owner_id=me);
end $$;
revoke all on function public.rl_preferences(boolean,jsonb) from public,anon;
grant execute on function public.rl_preferences(boolean,jsonb) to authenticated;

create function public.rl_dispatch(p_token text,p_keys jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare keys jsonb; jobs jsonb:='[]'; j record;
begin
 -- The bootstrap ticket is invalidated as soon as the Edge Function initializes VAPID.
 update rl.server set vapid=p_keys,token=gen_random_uuid()::text where token=p_token and vapid is null returning vapid into keys;
 if not found then
   update rl.delivery set claimed=true where ticket=p_token and not claimed and not done and due>now() returning * into j;
   if not found then raise exception 'unauthorized'; end if;
   select vapid into keys from rl.server;
   select jsonb_build_array(jsonb_build_object('room',j.room,'user',j.owner_id,
     'sub',case when j.channel='push' then subscription end,'email',j.channel='email','seq',j.latest))
   into jobs from rl.prefs where owner_id=j.owner_id and
     ((j.channel='push' and subscription is not null) or (j.channel='email' and email));
   jobs:=coalesce(jobs,'[]');
 end if;
 return jsonb_build_object('keys',keys,'jobs',jobs);
end $$;
revoke all on function public.rl_dispatch(text,jsonb) from public,anon,authenticated;
grant execute on function public.rl_dispatch(text,jsonb) to service_role;

create function rl.post_alert(ticket text) returns bigint language sql security definer set search_path='' as $$
 select net.http_post(url:='https://ltcibadxwkupwjikqzik.supabase.co/functions/v1/chat-alerts',
   headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||'__PUBLIC_ANON_JWT__'),
   body:=jsonb_build_object('token',ticket),timeout_milliseconds:=25000)
$$;
create function rl.wake() returns void language plpgsql security definer set search_path='' as $$
declare d rl.delivery; k text; response record; success boolean;
begin
 select token into k from rl.server where vapid is null;
 if found then perform rl.post_alert(k); return; end if;
 for d in select * from rl.delivery where not done and due<=now() order by due limit 30 for update skip locked loop
   if d.request_id is not null then
     select status_code,content into response from net._http_response where id=d.request_id;
     success:=false;
     if response.status_code=200 then
       begin
         success:=response.content::jsonb @> '{"attempts":1,"failed":0}'::jsonb;
       exception when invalid_text_representation then success:=false; end;
     end if;
     if success or d.attempts>=3 then
       update rl.delivery set done=true,ticket=null where request_id=d.request_id;
       if not coalesce(success,false) then raise warning 'chat notification failed after 3 attempts (%)',d.channel; end if;
       continue;
     end if;
   end if;
   k:=gen_random_uuid()::text;
   update rl.delivery set ticket=k,claimed=false,request_id=rl.post_alert(k),attempts=attempts+1,
     due=now()+interval '2 minutes'*(attempts+1)
     where owner_id=d.owner_id and room=d.room and channel=d.channel;
 end loop;
end $$;
select cron.schedule('rl-unread-alerts','* * * * *','select rl.wake()');
