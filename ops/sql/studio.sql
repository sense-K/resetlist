-- Install after seller.sql inside a transaction. Keep all financial fields out of public tables.
alter table rl.inventory add column if not exists cost integer check (cost between 0 and 999999999);
create table if not exists rl.sale_cost (
 trade_id text primary key,
 seller text not null,
 cost integer not null check (cost between 0 and 999999999)
);
create table if not exists rl.shop_days (
 seller text not null,
 day date not null,
 visits bigint not null default 0,
 primary key(seller,day)
);
revoke all on table rl.sale_cost,rl.shop_days from anon,authenticated,public;

create or replace function public.rl_inventory() returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_object_agg(i.listing,jsonb_build_object('number',i.number,'note',i.note,'cost',i.cost)),'{}')
 from rl.inventory i join public."Listing" l on l.id=i.listing where l."userId"=auth.uid()::text
$$;
create or replace function public.rl_set_cost(p_listing text,p_cost integer) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 update rl.inventory i set cost=p_cost from public."Listing" l
 where i.listing=l.id and l.id=p_listing and l."userId"=auth.uid()::text;
 return found;
end $$;

-- A later change to the unit cost must not reprice past sales.
create or replace function rl.snapshot_cost() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into rl.sale_cost(trade_id,seller,cost)
 select new.id::text,new."sellerId",i.cost from rl.inventory i
 join public."Listing" l on l.id=i.listing
 where i.listing=new."listingId" and l."userId"=new."sellerId" and i.cost is not null
 on conflict(trade_id) do nothing;
 return new;
end $$;
drop trigger if exists rl_snapshot_cost on public."Trade";
create trigger rl_snapshot_cost after insert or update of status on public."Trade"
 for each row when(new.status='completed') execute function rl.snapshot_cost();
create or replace function public.rl_sale_cost(p_trade text,p_cost integer) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 insert into rl.sale_cost(trade_id,seller,cost)
 select t.id::text,t."sellerId",p_cost from public."Trade" t
 where t.id::text=p_trade and t."sellerId"=auth.uid()::text and t.status='completed'
 on conflict (trade_id) do update set cost=excluded.cost where rl.sale_cost.seller=excluded.seller;
 return found;
end $$;
create or replace function public.rl_sales(p_listing text default null) returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('listing',t."listingId",'time',t."completedAt",'amount',t."dealPrice",
  'game',g."nameKo",'server',s."nameKo",'number',i.number,'id',t.id,'cost',c.cost) order by t."completedAt" desc),'[]')
 from public."Trade" t left join public."Listing" l on l.id=t."listingId" and l."userId"=t."sellerId"
 left join rl.inventory i on i.listing=l.id left join public."Game" g on g.id=l."gameId"
 left join public."Server" s on s.id=l."serverId"
 left join rl.sale_cost c on c.trade_id=t.id::text and c.seller=t."sellerId"
 where t."sellerId"=auth.uid()::text and t.status='completed' and (p_listing is null or t."listingId"=p_listing)
$$;

-- No visitor identifiers. Browser suppresses repeat visits per Korean calendar day.
create or replace function public.rl_visit_shop(p_name text) returns void
language sql security definer set search_path='' as $$
 insert into rl.shop_days(seller,day,visits)
 select id,(now() at time zone 'Asia/Seoul')::date,1 from public."User"
 where username=p_name and id is distinct from auth.uid()::text
 on conflict (seller,day) do update set visits=rl.shop_days.visits+1
$$;
create or replace function public.rl_shop_days() returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_object_agg(day,visits),'{}') from rl.shop_days
 where seller=auth.uid()::text and day>=(now() at time zone 'Asia/Seoul')::date-29
$$;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('rl-banners','rl-banners',true,2097152,array['image/webp'])
 on conflict(id) do nothing;
-- Only one public image per account. Restrictive checks also cover legacy permissive policies.
drop policy if exists rl_banner_guest on storage.objects;
create policy rl_banner_guest on storage.objects as restrictive for all to anon
 using(bucket_id<>'rl-banners') with check(bucket_id<>'rl-banners');
drop policy if exists rl_banner_boundary on storage.objects;
create policy rl_banner_boundary on storage.objects as restrictive for all to authenticated
 using(bucket_id<>'rl-banners' or name=auth.uid()::text||'/banner.webp')
 with check(bucket_id<>'rl-banners' or name=auth.uid()::text||'/banner.webp');
drop policy if exists rl_banner_owner on storage.objects;
create policy rl_banner_owner on storage.objects for all to authenticated
 using(bucket_id='rl-banners' and name=auth.uid()::text||'/banner.webp')
 with check(bucket_id='rl-banners' and name=auth.uid()::text||'/banner.webp');
create or replace function public.rl_banner_version(p_owner text) returns bigint
language sql stable security definer set search_path='' as $$
 select floor(extract(epoch from updated_at)*1000000)::bigint from storage.objects
 where bucket_id='rl-banners' and name=p_owner||'/banner.webp'
$$;
revoke all on function public.rl_inventory(),public.rl_sales(text),public.rl_set_cost(text,integer),
 public.rl_sale_cost(text,integer),public.rl_shop_days(),rl.snapshot_cost() from public,anon,authenticated;
grant execute on function public.rl_inventory(),public.rl_sales(text),public.rl_set_cost(text,integer),
 public.rl_sale_cost(text,integer),public.rl_shop_days() to authenticated;
revoke all on function public.rl_visit_shop(text),public.rl_banner_version(text) from public;
grant execute on function public.rl_visit_shop(text),public.rl_banner_version(text) to anon,authenticated;
notify pgrst,'reload schema';
