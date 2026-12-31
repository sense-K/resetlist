-- Apply inside a transaction. Preserve the composition even if a seller edits a listing later.
create table if not exists rl.market_items (
 trade text primary key references public."Trade"(id) on delete cascade,
 game text not null, chars text[] not null
);
revoke all on rl.market_items from public,anon,authenticated;
create index if not exists market_game on rl.market_items(game);
create or replace function rl.market_snapshot() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.status='completed' and new."dealPrice">0 then
   insert into rl.market_items
    select new.id,l."gameId",array(select distinct x."characterId" from public."ListingCharacter" x where x."listingId"=l.id)
    from public."Listing" l where l.id=new."listingId" and l."userId"=new."sellerId" and l."gameId" is not null
    on conflict do nothing;
 end if;
 return new;
end $$;
revoke all on function rl.market_snapshot() from public,anon,authenticated;
drop trigger if exists rl_market_snapshot on public."Trade";
create trigger rl_market_snapshot after insert on public."Trade" for each row execute function rl.market_snapshot();
-- Only include legacy samples whose original listing has not changed since completion.
insert into rl.market_items
 select t.id,l."gameId",array(select distinct x."characterId" from public."ListingCharacter" x where x."listingId"=l.id)
 from public."Trade" t join public."Listing" l on l.id=t."listingId" and l."userId"=t."sellerId"
 where t.status='completed' and t."dealPrice">0 and t."completedAt">now()-interval '60 days'
 and l."gameId" is not null and l."updatedAt"<=t."completedAt" on conflict do nothing;

-- Public asking prices allow arbitrary combinations. Private deals only enter coarse,
-- fixed game / single-character cohorts. Never expose buyer, seller, or individual amounts.
create or replace function public.rl_market(p_slug text,p_ids text[] default '{}',p_server text default null)
returns jsonb language plpgsql stable security definer set search_path='' set timezone='UTC' set statement_timeout='5s' as $$
declare gid text; summary jsonb; sales jsonb; cutoff timestamptz:=date_trunc('day',now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
begin
 select id into gid from public."Game" where slug=p_slug and "isActive";
 if gid is null or p_ids is null or cardinality(p_ids)>5 or
    cardinality(p_ids)<>(select count(*) from public."Character" where "gameId"=gid and "isActive" and id=any(p_ids))
    or (p_server is not null and not exists(select from public."Server" where "gameId"=gid and id=p_server))
 then raise exception '게임과 비교 조건을 확인하세요'; end if;
 with offers as materialized (
  select l.id,l.price,l."userId",array(select distinct x."characterId" from public."ListingCharacter" x where x."listingId"=l.id) chars
  from public."Listing" l where l."gameId"=gid and l.status='active' and l.stock>0 and l.price>0
  and (p_server is null or l."serverId"=p_server)
 ), sample as materialized (select * from offers where chars @> p_ids),
 ranked as (
  select c.id,c."nameKo" as name,count(*) as n
  from sample s cross join lateral unnest(s.chars) k
  join public."Character" c on c.id=k and c."gameId"=gid and c."isActive"
  where not(c.id=any(p_ids)) group by c.id,c."nameKo"
  order by n desc,c."nameKo",c.id limit 8
 )
 select jsonb_build_object('n',count(*),'sellers',count(distinct "userId"),
  'checked',now(),'cutoff',cutoff,'median',percentile_cont(0.5) within group(order by price),
  'q1',percentile_cont(0.25) within group(order by price),'q3',percentile_cont(0.75) within group(order by price),
  'avg',round(avg(price)),'min',min(price),'max',max(price),
  'bins',array[count(*) filter(where price<10000),count(*) filter(where price>=10000 and price<30000),
     count(*) filter(where price>=30000 and price<50000),count(*) filter(where price>=50000 and price<100000),count(*) filter(where price>=100000)],
  'rank',coalesce((select jsonb_agg(to_jsonb(r) order by r.n desc,r.name,r.id) from ranked r),'[]'))
 into summary from sample;
 if cardinality(p_ids)<=1 and p_server is null then
  with periods as (
   select case when t."completedAt">=cutoff-interval '30 days' then 'recent' else 'prior' end as span,
    count(*) n,round((percentile_cont(0.5) within group(order by t."dealPrice"))::numeric,-3) med
   from rl.market_items i join public."Trade" t on t.id=i.trade
   where i.game=gid and i.chars @> p_ids and t.status='completed' and t."dealPrice">0
    and t."buyerId"<>t."sellerId" and t."completedAt">=cutoff-interval '60 days' and t."completedAt"<cutoff
   group by 1 having count(*)>=5 and count(distinct t."sellerId")>=3 and count(distinct t."buyerId")>=3
  ) select jsonb_object_agg(span,jsonb_build_object('n',n,'median',med)) into sales from periods;
 end if;
 return summary||jsonb_build_object('sales',coalesce(sales,'{}'));
end $$;
revoke all on function public.rl_market(text,text[],text) from public;
grant execute on function public.rl_market(text,text[],text) to anon,authenticated;
notify pgrst,'reload schema';
