-- Apply once after direct-chat.sql, inside a transaction. Private inventory data never enters Listing.
create table rl.inventory (
 listing text primary key references public."Listing"(id) on delete cascade,
 number bigint generated always as identity unique,
 note text not null default '' check (length(note)<=200)
);
revoke all on rl.inventory from public,anon,authenticated;
create function rl.number_item() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into rl.inventory(listing) values(new.id);
 return new;
end $$;
create trigger rl_number after insert on public."Listing" for each row execute function rl.number_item();
insert into rl.inventory(listing) select id from public."Listing" order by "createdAt",id;

create function public.rl_inventory() returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_object_agg(i.listing,jsonb_build_object('number',i.number,'note',i.note)),'{}')
 from rl.inventory i join public."Listing" l on l.id=i.listing where l."userId"=auth.uid()::text
$$;
create function public.rl_sales(p_listing text default null) returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('listing',t."listingId",'time',t."completedAt",'amount',t."dealPrice",
  'game',g."nameKo",'server',s."nameKo",'number',i.number,'id',t.id) order by t."completedAt" desc),'[]')
 from public."Trade" t left join public."Listing" l on l.id=t."listingId" and l."userId"=t."sellerId"
 left join rl.inventory i on i.listing=l.id left join public."Game" g on g.id=l."gameId"
 left join public."Server" s on s.id=l."serverId"
 where t."sellerId"=auth.uid()::text and t.status='completed' and (p_listing is null or t."listingId"=p_listing)
$$;

-- Keep original inbox permissions and bank redaction. Only sellers get private fields.
alter function public.rl_inbox(uuid) set schema rl;
revoke all on function rl.rl_inbox(uuid) from public,anon,authenticated;
create function public.rl_inbox(p_room uuid default null) returns setof jsonb language sql stable security definer set search_path='' as $$
 select j || case when j->>'seller'=auth.uid()::text and i.number is not null
    then jsonb_build_object('number',i.number,'note',i.note) else '{}'::jsonb end
 from rl.rl_inbox(p_room) with ordinality as data(j,n)
 left join public."Listing" l on l.id=j->>'listing' and l."userId"=auth.uid()::text
 left join rl.inventory i on i.listing=l.id order by n
$$;

create function public.rl_manage(p_ids text[],p_action text,p_value text default '') returns integer
language plpgsql security definer set search_path='' as $$
declare me text:=auth.uid()::text; l public."Listing"%rowtype; n int:=0;
begin
 if me is null or coalesce(cardinality(p_ids),0) not between 1 and 200 or p_value is null then raise exception '선택한 판매글을 확인하세요'; end if;
 for l in select * from public."Listing" where id=any(p_ids) and "userId"=me order by id for update loop
  n:=n+1;
  if p_action='note' and cardinality(p_ids)=1 and length(p_value)<=200 then
   update rl.inventory set note=trim(p_value) where listing=l.id;
   continue;
  end if;
  if l."chatLocked" or l.stock<1 or l.status::text is distinct from (case when p_action='resume' then 'paused' else 'active' end)
    or exists(select from public."Trade" where "listingId"=l.id and status in ('active','seller_confirmed'))
    then raise exception '거래 중이거나 상태가 변경된 판매글이 있어요'; end if;
  if p_action='price' and p_value ~ '^[1-9][0-9]{0,8}$' then
    update public."Listing" set price=p_value::integer,"updatedAt"=clock_timestamp() where id=l.id and price<>p_value::integer;
  elsif p_action='bump' then
    if coalesce(l."bumpedAt",l."createdAt")>now()-interval '5 minutes' then raise exception '등록 또는 끌올 후 5분이 지나지 않은 글이 있어요'; end if;
    update public."Listing" set "bumpedAt"=clock_timestamp() where id=l.id;
  elsif p_action='pause' then
    update public."Listing" set status='paused',"updatedAt"=clock_timestamp() where id=l.id;
  elsif p_action='resume' then
    update public."Listing" set status='active',"updatedAt"=clock_timestamp() where id=l.id;
  else raise exception '작업과 입력값을 확인하세요'; end if;
 end loop;
 if n<>cardinality(p_ids) then raise exception '본인 판매글만 선택하세요'; end if;
 return n;
end $$;
revoke all on function public.rl_inventory(),public.rl_sales(text),public.rl_manage(text[],text,text),public.rl_inbox(uuid) from public,anon;
grant execute on function public.rl_inventory(),public.rl_sales(text),public.rl_manage(text[],text,text),public.rl_inbox(uuid) to authenticated;

-- Reservations may be released. Close competing offers only on final sale, pause or repricing.
create function rl.finish_offers() returns trigger language plpgsql security definer set search_path='' as $$
declare r rl.rooms%rowtype; msg text;
begin
 if new.status::text='sold' then msg:='판매 완료로 남은 제안이 종료됐어요. 송금하지 마세요.';
 elsif new.status::text='paused' then msg:='판매 중지로 제안이 종료됐어요. 송금하지 마세요.';
 elsif new.price is distinct from old.price then msg:='등록 가격이 바뀌었어요. 새 가격을 확인하고 다시 제안하세요.';
 else return new; end if;
 for r in update rl.rooms set stage=case when new.status::text='sold' then 'cancelled' else 'chat' end,
  amount=null,until_at=null,offer_version=null,rev=rev+1,changed=clock_timestamp(),price=new.price
  where listing=new.id and stage='offer' returning * loop
   perform rl.emit(r,'system','event',msg);
 end loop;
 return new;
end $$;
create trigger rl_finish_offers after update of status,price on public."Listing" for each row
 when(old.status is distinct from new.status or old.price is distinct from new.price) execute function rl.finish_offers();

alter table rl.rooms add column reminded_at timestamptz;
create function rl.remind_receipt() returns void language plpgsql set search_path='' as $$
declare r rl.rooms%rowtype;
begin
 for r in update rl.rooms set reminded_at=now() where stage='delivered' and delivered_at<=now()-interval '24 hours'
  and reminded_at is null returning * loop
  perform rl.emit(r,'system','event','계정 전달 후 24시간이 지났어요. 구매자는 로그인과 연동 상태를 확인한 뒤 인수 확인 또는 문제 발생을 선택하세요.');
 end loop;
end $$;
select cron.schedule('rl-receipt-reminder','*/15 * * * *','select rl.remind_receipt()');

-- Records only the seller's assertion, never represents a bank verification.
alter table rl.rooms add column checked_at timestamptz;
create function public.rl_confirm_payment(p_room uuid,p_rev int) returns void
language plpgsql security definer set search_path='' as $$
declare r rl.rooms%rowtype;
begin
 update rl.rooms set checked_at=clock_timestamp(),changed=clock_timestamp()
 where id=p_room and seller=auth.uid()::text and stage='sent' and rev=p_rev and checked_at is null returning * into r;
 if not found then raise exception '판매자와 거래 상태를 다시 확인하세요'; end if;
 perform rl.emit(r,r.seller,'event','판매자가 입금 내역을 확인했어요. 계정 인계를 진행하세요.');
end $$;
revoke all on function public.rl_confirm_payment(uuid,int) from public,anon;
grant execute on function public.rl_confirm_payment(uuid,int) to authenticated;
create function rl.check_delivery() returns trigger language plpgsql set search_path='' as $$
begin
 if old.stage='sent' and new.stage='delivered' and old.checked_at is null then
  raise exception '먼저 새로고침 후 은행 앱에서 입금을 확인해 주세요';
 end if;
 return new;
end $$;
create trigger rl_check_delivery before update of stage on rl.rooms for each row execute function rl.check_delivery();
