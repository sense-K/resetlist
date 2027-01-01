-- Transaction-only test in an isolated schema with fake data (see test-sql.mjs).
create schema fixture;
create schema test_net;
create table test_net._http_response(id bigint,status_code int,content text);
create sequence test_net.requests;
create function test_net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds int) returns bigint language sql as $$select nextval('test_net.requests')$$;
create table fixture."Listing"(id text primary key,"createdAt" timestamptz default now(),"bumpedAt" timestamptz,"userId" text, "gameId" text,"serverId" text,"updatedAt" timestamptz,images jsonb,description text,type text,"isAlwaysOn" boolean,stock int,status text default 'active',price int,"kakaoOpenChatUrl" text,"contactInfo" text,"autoCompletedAt" timestamptz);
create table fixture."User"(id text primary key,nickname text,username text,"tradeCount" int default 0);
create table fixture."Game"(id text,"nameKo" text);
create table fixture."Server"(id text,"gameId" text,"nameKo" text);
create table fixture."Trade"(id text primary key,"listingId" text,"buyerId" text,"sellerId" text,type text,status text,"createdAt" timestamptz,"completedAt" timestamptz);
create table fixture."Review"("reviewerId" text,"listingId" text,"sellerId" text,rating int);
create table fixture."ListingCharacter"("listingId" text,"characterId" text,count int);
create table fixture."ListingCurrency"("listingId" text,"currencyId" text,amount bigint);
create table fixture.objects(name text,bucket_id text,updated_at timestamptz default now());
-- MIGRATION
insert into fixture."Listing"(id,"userId",stock,status,price) values('a','s',1,'active',30000),('b','s',2,'active',40000);
insert into fixture."User"(id,nickname) values('s','Seller'),('x','X'),('y','Y');
create function fixture.act(actor text,k uuid,a text,v text default '') returns void language plpgsql as $$
begin
 perform set_config('rltest.actor',actor,true);
 perform fixture.rl_act(k,a,(select rev from rltest.rooms where id=k),v,gen_random_uuid());
end $$;
create function fixture.reject(actor text,k uuid,a text,v text default '') returns void language plpgsql as $$
begin
 begin perform fixture.act(actor,k,a,v);
 exception when raise_exception then return; end;
 raise exception 'unexpected success % %',actor,a;
end $$;
do $$
declare x uuid; y uuid; t uuid; u uuid;
begin
 perform set_config('rltest.actor','x',true); x:=fixture.rl_open('a'); t:=fixture.rl_open('b');
 perform set_config('rltest.actor','y',true); y:=fixture.rl_open('a'); u:=fixture.rl_open('b');
 perform fixture.reject('s',x,'offer','30000');
 perform fixture.reject('y',x,'message','no');
 perform fixture.act('x',x,'message','hello');
 perform fixture.act('x',x,'offer','29000'); perform fixture.act('y',y,'offer','28000');
 perform fixture.act('s',x,'accept','테스트 123456 이름');
 perform fixture.reject('s',y,'accept','테스트 123456 이름');
 perform set_config('rltest.actor','x',true);
 assert (select j->>'bank' from fixture.rl_inbox(x) j) is null;
 perform fixture.act('x',x,'reveal');
 assert (select j->>'bank' from fixture.rl_inbox(x) j) is not null;
 perform fixture.reject('s',x,'sent');
 perform fixture.reject('s',x,'cancel');
 perform fixture.act('s',x,'hold'); perform fixture.act('s',x,'unpaid');
 perform fixture.act('x',x,'sent'); perform fixture.reject('x',x,'unpaid');
 assert (select stage='sent' and cancel_by is null from rltest.rooms where id=x);
 perform fixture.act('s',x,'hold'); perform fixture.act('s',x,'resume'); perform fixture.act('x',x,'resume');
 perform fixture.reject('x',x,'receive'); perform fixture.reject('s',x,'deliver');
 perform set_config('rltest.actor','s',true);
 perform fixture.rl_confirm_payment(x,(select rev from rltest.rooms where id=x));
 perform fixture.act('s',x,'deliver'); perform fixture.act('x',x,'receive');
 perform fixture.reject('x',x,'receive');
 assert (select status='sold' and stock=0 from fixture."Listing" where id='a');
 assert (select count(*)=1 from fixture."Trade");
 assert (select "tradeCount"=1 from fixture."User" where id='s');
 perform fixture.act('x',t,'offer','10000'); perform fixture.act('y',u,'offer','10000');
 perform fixture.act('s',t,'accept','은행 12345 이름'); perform fixture.act('s',u,'accept','은행 12345 이름');
 assert (select count(distinct slot)=2 from rltest.rooms where listing='b');
 perform fixture.act('x',t,'reveal'); perform fixture.act('x',t,'sent'); perform fixture.act('x',t,'report','테스트 신고');
 perform fixture.reject('x',t,'refunded'); perform fixture.act('s',t,'return'); perform fixture.act('s',t,'refund'); perform fixture.act('x',t,'refunded');
 assert (select stock=1 from fixture."Listing" where id='b');
 update rltest.rooms set until_at=now()-interval '1 hour' where id=u;
 perform rltest.nag();
 assert (select stock=2 and not "chatLocked" from fixture."Listing" where id='b');
 perform set_config('rltest.actor','y',true);
 assert not exists(select from fixture.rl_inbox(x));
 assert not exists(select from fixture.rl_log(x));
end $$;
insert into fixture."Server"(id,"gameId") values('server','game');
do $$
declare post jsonb:='{"game":"game","server":"server","price":45000,"uid":"123456","chars":[{"id":"c","count":2}],"currencies":[{"id":"coin","amount":3000}]}'; ids text[];
begin
 perform set_config('rltest.actor','s',true);
 begin
   perform fixture.rl_publish(jsonb_build_array(post,post));
   raise exception 'duplicate UID accepted';
 exception when unique_violation then null; end;
 assert not exists(select 1 from fixture."ListingCharacter");
 ids:=fixture.rl_publish(jsonb_build_array(post));
 assert (select count(*)=1 from fixture."ListingCurrency" where "listingId"=ids[1]);
 perform fixture.rl_publish(jsonb_build_array(post||jsonb_build_object('edit',ids[1],'price',5000)));
 assert (select price=5000 from fixture."Listing" where id=ids[1]);
end $$;
-- Expiry, message retries, storage isolation, mutual cancellation and post-delivery refund.
do $$
declare a uuid; b uuid; nonce uuid:=gen_random_uuid(); photo text; n bigint;
begin
 perform set_config('rltest.actor','x',true);
 a:=fixture.rl_open('b');
 assert fixture.rl_open('b')=a;
 perform fixture.rl_act(a,'message',0,'retry',nonce);
 perform fixture.rl_act(a,'message',0,'retry',nonce);
 assert (select count(*)=1 from rltest.messages where room=a and body='retry');
 photo:=a::text||'/x/image.jpg';
 assert fixture.rl_photo_allowed(photo,true);
 insert into fixture.objects(name,bucket_id) values(photo,'rl-images');
 perform fixture.act('x',a,'photo',photo);
 perform fixture.act('x',a,'block');
 perform fixture.reject('s',a,'message','blocked');
 perform fixture.act('x',a,'unblock');
 perform fixture.act('x',a,'offer','18000');
 update rltest.rooms set until_at=now()-interval '1 minute' where id=a;
 perform fixture.reject('s',a,'accept','은행 12345 이름');
 perform rltest.nag();
 assert (select stage='chat' from rltest.rooms where id=a);
 perform fixture.act('x',a,'offer','18000');
 perform fixture.act('s',a,'accept','은행 12345 이름');
 assert fixture.rl_photo_allowed(photo,false) and not fixture.rl_photo_allowed(photo,true);
 perform fixture.act('x',a,'reveal');
 assert (select j->>'bank' from fixture.rl_inbox() j where j->>'id'=a::text) is null;
 update rltest.rooms set until_at=now()-interval '1 minute',changed=now()-interval '25 hours' where id=a;
 perform rltest.nag();
 assert (select stage='waiting' and slot is not null and until_at is null from rltest.rooms where id=a);
 assert exists(select from rltest.reports where room=a);
 perform fixture.act('s',a,'hold'); perform fixture.act('s',a,'unpaid');
 perform fixture.reject('s',a,'unpaid'); perform fixture.act('x',a,'unpaid');
 assert (select stage='cancelled' and bank is null from rltest.rooms where id=a);
 b:=fixture.rl_open('b');
 perform fixture.act('x',b,'offer','18000'); perform fixture.act('s',b,'accept','은행 12345 이름');
 perform fixture.act('x',b,'reveal'); perform fixture.act('x',b,'sent');
 perform fixture.reject('s',b,'deliver');
 perform set_config('rltest.actor','s',true);
 perform fixture.rl_confirm_payment(b,(select rev from rltest.rooms where id=b));
 perform fixture.act('s',b,'deliver'); perform fixture.act('x',b,'hold');
 perform fixture.reject('s',b,'refund'); perform fixture.act('s',b,'return');
 perform fixture.act('s',b,'refund'); perform fixture.reject('s',b,'refunded');
 perform fixture.act('x',b,'refunded');
 assert (select stock=2 from fixture."Listing" where id='b');
 perform set_config('rltest.actor','y',true);
 assert not fixture.rl_photo_allowed(photo,false);
 select latest into n from fixture.rl_pulse where owner_id='s' and room=b;
 perform fixture.rl_read(b,n);
 assert (select unread>0 from fixture.rl_pulse where owner_id='s' and room=b);
 perform set_config('rltest.actor','s',true);
 perform fixture.rl_read(b,n);
 assert not exists(select from rltest.delivery where room=b and owner_id='s');
end $$;
grant usage on schema fixture to authenticated;
grant select,insert,update,delete on fixture."Listing",fixture."ListingCharacter",fixture."ListingCurrency",fixture."Trade" to authenticated;
grant select on fixture."Server" to authenticated;
set local role authenticated;
do $$
declare ids text[]; post jsonb:=jsonb_build_object('game','game','server','server','price',41000,'request',gen_random_uuid());
begin
 perform set_config('rltest.actor','s',true);
 ids:=fixture.rl_publish(jsonb_build_array(post));
 begin
   perform fixture.rl_publish(jsonb_build_array(post));
   raise exception 'retry created duplicate';
 exception when unique_violation then null; end;
 perform fixture.rl_remove(ids[1]);
 assert not exists(select from fixture."Listing" where id=ids[1]);
 begin
   update fixture."Listing" set status='active',stock=1 where id='a';
   assert false,'resold';
 exception when raise_exception then null; end;
end $$;
reset role;
do $$
declare t text; first_id bigint; r uuid:=gen_random_uuid(); job jsonb;
begin
 select token into t from rltest.server;
 perform fixture.rl_dispatch(t,'{"publicKey":"fixture"}');
 perform set_config('rltest.actor','x',true);
 perform fixture.rl_preferences(true,null);
 insert into fixture.rl_pulse(owner_id,room,latest,unread) values('x',r,1111,1);
 perform rltest.wake();
 assert (select request_id is null from rltest.delivery where room=r);
 update rltest.delivery set due=now()-interval '1 minute' where room=r;
 perform rltest.wake();
 select ticket,request_id into t,first_id from rltest.delivery where room=r;
 job:=fixture.rl_dispatch(t,'{}')->'jobs'->0;
 assert job->>'email'='true' and job->>'seq'='1111';
 begin
   perform fixture.rl_dispatch(t,'{}');
   assert false,'ticket reused';
 exception when raise_exception then null; end;
 insert into test_net._http_response values(first_id,200,'{"attempts":1,"failed":1}');
 update fixture.rl_pulse set latest=1112,unread=2 where room=r;
 update rltest.delivery set due=now()-interval '1 minute' where room=r;
 perform rltest.wake();
 select ticket into t from rltest.delivery where room=r;
 assert fixture.rl_dispatch(t,'{}')->'jobs'->0=job;
 insert into test_net._http_response select request_id,200,'{"attempts":1,"failed":0}' from rltest.delivery where room=r;
 update rltest.delivery set due=now()-interval '1 minute' where room=r;
 perform rltest.wake();
 assert (select done and attempts=2 and ticket is null from rltest.delivery where room=r);
 perform fixture.rl_read(r,1112);
 assert not exists(select from rltest.delivery where room=r);
end $$;


-- Seller-only metadata, bulk write rollback and sold-out competitors.
do $$
declare r uuid; code text;
begin
 perform set_config('rltest.actor','s',true);
 assert fixture.rl_manage(array['b'],'note','비공개 재고')=1;
 code:=fixture.rl_inventory()->'b'->>'number';
 assert code is not null;
 assert fixture.rl_inventory()->'b'->>'note'='비공개 재고';
 assert fixture.rl_manage(array['b'],'pause')=1;
 assert (select status='paused' from fixture."Listing" where id='b');
 assert fixture.rl_manage(array['b'],'resume')=1;
 assert fixture.rl_manage(array['b'],'price','31500')=1;
 begin
  perform fixture.rl_manage(array['b','unknown'],'price','20000');
  assert false;
 exception when raise_exception then null; end;
 assert (select price=31500 from fixture."Listing" where id='b');
 begin
  perform fixture.rl_manage(array['b'],'bump');
  assert false;
 exception when raise_exception then null; end;
 update fixture."Listing" set "createdAt"=now()-interval '6 minutes' where id='b';
 assert fixture.rl_manage(array['b'],'bump')=1;
 assert exists(select from jsonb_array_elements(fixture.rl_sales('a')) j where j->>'amount'='29000');
 assert (select stage='cancelled' from rltest.rooms where listing='a' and buyer='y' order by opened limit 1);
 perform set_config('rltest.actor','x',true);
 assert fixture.rl_inventory()='{}'::jsonb and fixture.rl_sales()='[]'::jsonb;
 assert not exists(select from fixture.rl_inbox() j where j?'note' or j?'number');
 begin
  perform fixture.rl_manage(array['b'],'note','forbidden');
  assert false;
 exception when raise_exception then null; end;
 r:=fixture.rl_open('b');
 perform fixture.act('x',r,'offer','25000');
 perform set_config('rltest.actor','s',true);
 assert exists(select from fixture.rl_inbox(r) j where j->>'note'='비공개 재고');
 perform fixture.act('s',r,'accept','은행 12345 이름');
 begin
  perform fixture.rl_manage(array['b'],'pause');
  assert false;
 exception when raise_exception then null; end;
 perform fixture.act('x',r,'reveal');
 perform fixture.act('x',r,'sent');
 begin
  perform fixture.rl_confirm_payment(r,(select rev from rltest.rooms where id=r));
  assert false;
 exception when raise_exception then null; end;
 perform set_config('rltest.actor','s',true);
 perform fixture.rl_confirm_payment(r,(select rev from rltest.rooms where id=r));
 perform fixture.act('s',r,'deliver');
 update rltest.rooms set delivered_at=now()-interval '25 hours' where id=r;
 perform rltest.remind_receipt(); perform rltest.remind_receipt();
 assert (select count(*)=1 from rltest.messages where room=r and body like '%24시간%');
 assert (select stage='delivered' from rltest.rooms where id=r);
 perform fixture.act('x',r,'receive');
end $$;
select 'ok' as flow, count(*) as events from rltest.messages;

-- Private costs are frozen on completion. Public shop visits can only be read by the seller.
do $$
declare item text;
begin
 update fixture."User" set username='sun' where id='s';
 perform set_config('rltest.actor','s',true);
 select id into item from fixture."Listing" where "userId"='s' limit 1;
 assert fixture.rl_set_cost(item,1000);
 assert fixture.rl_inventory()->item->>'cost'='1000';
 insert into fixture."Trade"(id,"sellerId","buyerId","listingId",status,"completedAt","dealPrice") values('test_cost','s','x',item,'completed',now(),4000);
 assert fixture.rl_set_cost(item,2000);
 assert exists(select from jsonb_array_elements(fixture.rl_sales()) t where t->>'id'='test_cost' and t->>'cost'='1000');
 assert fixture.rl_sale_cost('test_cost',1100);
 perform fixture.rl_visit_shop('sun');
 assert fixture.rl_shop_days()='{}';
 perform set_config('rltest.actor','x',true);
 assert not fixture.rl_set_cost(item,5);
 assert not fixture.rl_sale_cost('test_cost',0);
 assert not (fixture.rl_inventory() ? item);
 assert not exists(select from jsonb_array_elements(fixture.rl_sales()) t where t->>'id'='test_cost');
 perform fixture.rl_visit_shop('sun');
 assert fixture.rl_shop_days()='{}';
 perform set_config('rltest.actor','s',true);
 assert fixture.rl_shop_days()->>((now() at time zone 'Asia/Seoul')::date)::text='1';
 assert not has_function_privilege('anon','fixture.rl_shop_days()','execute');
 assert not has_function_privilege('anon','fixture.rl_set_cost(text,integer)','execute');
 assert not has_function_privilege('anon','fixture.rl_sale_cost(text,integer)','execute');
 assert fixture.rl_banner_version('s') is null;
 insert into fixture.objects(name,bucket_id) values('s/banner.webp','rl-banners');
 assert fixture.rl_banner_version('s')>0;
end $$;

-- Test bucket boundaries even with a permissive existing storage policy.
alter table fixture.objects enable row level security;
grant usage on schema fixture to authenticated,anon;
grant select,insert,update,delete on fixture.objects to authenticated,anon;
create policy legacy_open on fixture.objects using(true) with check(true);
set local role authenticated;
select set_config('rltest.actor','x',true);
do $$
begin
 assert not exists(select from fixture.objects where bucket_id='rl-banners' and name='s/banner.webp');
 begin
  insert into fixture.objects(name,bucket_id) values('s/banner.webp','rl-banners');
  assert false;
 exception when insufficient_privilege then null; end;
 insert into fixture.objects(name,bucket_id) values('x/banner.webp','rl-banners');
 update fixture.objects set updated_at=now() where name='x/banner.webp';
 assert found;
 delete from fixture.objects where name='x/banner.webp';
 assert found;
 delete from fixture.objects where name='s/banner.webp';
 assert not found;
end $$;
set local role anon;
do $$
begin
 begin
  insert into fixture.objects(name,bucket_id) values('x/banner.webp','rl-banners');
  assert false;
 exception when insufficient_privilege then null; end;
end $$;
reset role;
