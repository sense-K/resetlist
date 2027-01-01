-- One read for all of the caller's live listings. No private sale or cost data.
begin;
create or replace function public.rl_seller_prices() returns jsonb
language sql stable security definer set search_path='' set statement_timeout='5s' as $$
 with mine as materialized (
   select l.id,l."gameId",l."serverId",l.type,
     array(select distinct x."characterId" from public."ListingCharacter" x
       join public."Character" c on c.id=x."characterId" and c."isActive" and c."gameId"=l."gameId"
       where x."listingId"=l.id order by x."characterId" limit 5) chars,
     array(select x."currencyId" from public."ListingCurrency" x
       where l.type='currency' and x."listingId"=l.id and x.amount>0) funds
   from public."Listing" l join public."Game" g on g.id=l."gameId" and g."isActive"
   where l."userId"=auth.uid()::text and l.status='active' and l.stock>0 and l.price>0
 ), others as materialized (
   select l."gameId",l."serverId",l.type,l.price,l."userId",
     array(select x."characterId" from public."ListingCharacter" x where x."listingId"=l.id) chars,
     array(select x."currencyId" from public."ListingCurrency" x where x."listingId"=l.id and x.amount>0) funds
   from public."Listing" l
   where l."gameId" in (select "gameId" from mine) and l.status='active'
     and l."userId"<>auth.uid()::text and l.stock>0 and l.price>0
 ), comparisons as (
   select m.id,m.chars,count(o.price) n,
     case when count(o.price)>=5 and count(distinct o."userId")>=2
       then percentile_cont(0.5) within group(order by o.price) end median
   from mine m left join others o on o."gameId"=m."gameId" and o.type=m.type
     and (m."serverId" is null or o."serverId"=m."serverId")
     and o.chars @> m.chars and o.funds @> m.funds
   group by m.id,m.chars
 )
 select coalesce(jsonb_object_agg(id,jsonb_build_object('n',n,'median',median,'chars',chars)),'{}')
 from comparisons
$$;
revoke all on function public.rl_seller_prices() from public,anon,authenticated;
grant execute on function public.rl_seller_prices() to authenticated;
notify pgrst,'reload schema';
commit;
