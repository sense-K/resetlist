-- Transaction-only test in an isolated schema with fake data (see test-sql.mjs).
create schema fixture;
create table fixture."Listing"(id text primary key,"userId" text, "gameId" text,"serverId" text,"updatedAt" timestamptz,images jsonb,description text,type text,"isAlwaysOn" boolean,stock int,status text default 'active',price int,"kakaoOpenChatUrl" text,"contactInfo" text);
create table fixture."User"(id text primary key,nickname text,"tradeCount" int default 0);
create table fixture."Game"(id text,"nameKo" text);
create table fixture."Server"(id text,"gameId" text,"nameKo" text);
create table fixture."Trade"(id text primary key,"listingId" text,"buyerId" text,"sellerId" text,type text,status text,"createdAt" timestamptz,"completedAt" timestamptz);
create table fixture."Review"("listingId" text,"sellerId" text,rating int);
create table fixture."ListingCharacter"("listingId" text,"characterId" text,count int);
create table fixture."ListingCurrency"("listingId" text,"currencyId" text,amount bigint);
create table fixture.objects(name text,bucket_id text);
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
 perform fixture.reject('x',x,'receive'); perform fixture.act('s',x,'deliver'); perform fixture.act('x',x,'receive');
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
select 'ok' as flow, count(*) as events from rltest.messages;
