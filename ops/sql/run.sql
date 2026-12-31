\i ops/sql/check-chat-project.sql
\echo ::notice::Project verified
\i ops/tests/seller-dry.sql
\echo ::notice::Seller rollback passed
begin;
\i ops/sql/prepare-seller.sql
\echo ::notice::Seller staged
-- Run once before starting the separate sync worker. No scheduled writes in this migration.
create table if not exists public."CharacterSync" (
  game_id text not null references public."Game"(id) on delete cascade,
  kind text not null default 'character' check(kind in ('character','support')),
  enabled boolean not null default false,
  sources text[] not null default '{}',
  request text check(request in ('preview','apply','audit','sync')),
  revision uuid not null default gen_random_uuid(),
  lease_until timestamptz, due timestamptz not null default now(),
  checked timestamptz, changed timestamptz, fingerprint text,
  failures int not null default 0, notice text,
  result jsonb not null default '{}',
  primary key(game_id,kind)
);
-- A draft must never replace the last approved feed until it is accepted.
alter table public."CharacterSync" add column if not exists approved_sources text[];
alter table public."CharacterSync" add column if not exists approved_slug text;
create table if not exists public."ImportLog" (
  id text primary key, "ranAt" timestamptz not null, game text not null,
  added int, updated int, error text, detail jsonb
);
alter table public."CharacterSync" enable row level security;
alter table public."ImportLog" enable row level security;
revoke all on public."CharacterSync",public."ImportLog" from public,anon,authenticated;
grant select on public."CharacterSync",public."ImportLog" to authenticated;
create or replace function public.rl_catalog_admin() returns boolean language sql stable
security definer set search_path='' as $$
  select exists(select 1 from auth.users where id=auth.uid() and email='zzabhm@gmail.com' and email_confirmed_at is not null)
$$;
revoke all on function public.rl_catalog_admin() from public,anon;
grant execute on function public.rl_catalog_admin() to authenticated;
drop policy if exists catalog_admin on public."CharacterSync";
create policy catalog_admin on public."CharacterSync" for select to authenticated using ((select public.rl_catalog_admin()));
drop policy if exists catalog_history on public."ImportLog";
create policy catalog_history on public."ImportLog" for select to authenticated using ((select public.rl_catalog_admin()));

create or replace function public.rl_catalog_request(g text, action text, urls text[] default '{}', k text default 'character', expected text default '')
returns void language plpgsql security definer set search_path='' as $$
begin
  if not public.rl_catalog_admin() then raise exception '관리자 전용'; end if;
  if k='support' and not exists(select from public."Game" where id=g and slug='umamusume') then raise exception '지원하지 않는 종류'; end if;
  if action='preview' then
    if cardinality(urls)>2 or exists(select from unnest(urls) u where length(u)>1000 or u !~ '^https://') then raise exception 'HTTPS 주소를 확인하세요'; end if;
    insert into public."CharacterSync"(game_id,kind,sources,request) values(g,k,urls,'preview')
    on conflict(game_id,kind) do update set request='preview',sources=urls,enabled=false,lease_until=null,
      revision=gen_random_uuid(),due=now(),result='{}',failures=0;
  elsif action='resume' then
    update public."CharacterSync" s set enabled=true, request='sync', sources=approved_sources,
      revision=gen_random_uuid(),lease_until=null,due=now(),result='{}',failures=0
    where game_id=g and kind=k and request is null and not enabled and approved_sources is not null
      and approved_slug=(select slug from public."Game" where id=g);
    if not found then raise exception '현재 게임에 승인된 도감이 없어요. 먼저 미리보기를 확인하세요'; end if;
  elsif action in ('pause','apply','audit','sync') then
    update public."CharacterSync" set revision=gen_random_uuid(),lease_until=null,due=now(),
      enabled=case when action='pause' then false else enabled end,
      request=nullif(action,'pause')
      where game_id=g and kind=k and (action='pause' or
        (request is null and ((action in ('audit','sync') and enabled and approved_sources=sources) or
        (action='apply' and result->>'mode'='preview' and result->>'token'=expected and expected<>''))));
    if not found then raise exception '작업 상태가 바뀌었어요. 미리보기를 다시 확인하세요'; end if;
  else raise exception '잘못된 작업'; end if;
end $$;
create or replace function public.rl_catalog_create(info jsonb, servers text[], urls text[], preview boolean)
returns text language plpgsql security definer set search_path='' as $$
declare g text:=gen_random_uuid()::text; s text;
begin
  if not public.rl_catalog_admin() then raise exception '관리자 전용'; end if;
  if coalesce(info->>'slug','') !~ '^[a-z0-9][a-z0-9-]{0,59}$' or info->>'slug' in ('bulk','price','register','umamusume-support')
    or coalesce(trim(info->>'nameKo'),'')='' or coalesce(trim(info->>'nameEn'),'')=''
    or exists(select from unnest(servers || array[info->>'nameKo',info->>'nameEn',info->>'emoji',info->>'imageUrl']) t
         where t ~ '[<>"''[:cntrl:]]' or strpos(t,chr(92))>0 or length(t)>1024)
    or cardinality(servers)>50 or coalesce(info->>'imageUrl','') !~ '^(https://[^[:space:]"<>]+|)$'
    then raise exception '게임 이름과 주소를 확인하세요'; end if;
  insert into public."Game"(id,"nameKo","nameEn",slug,emoji,"imageUrl","isActive","createdAt")
    values(g,info->>'nameKo',info->>'nameEn',info->>'slug',info->>'emoji',nullif(info->>'imageUrl',''),false,now());
  for s in select distinct trim(v) from unnest(servers) v where trim(v)<>'' loop
    insert into public."Server"(id,"gameId","nameKo","nameEn") values(gen_random_uuid()::text,g,s,s);
  end loop;
  if not exists(select from public."Server" where "gameId"=g) then
    insert into public."Server"(id,"gameId","nameKo","nameEn") values(gen_random_uuid()::text,g,'통합','Global');
  end if;
  if preview then perform public.rl_catalog_request(g,'preview',urls); end if;
  return g;
end $$;
revoke all on function public.rl_catalog_request(text,text,text[],text,text), public.rl_catalog_create(jsonb,text[],text[],boolean) from public,anon;
grant execute on function public.rl_catalog_request(text,text,text[],text,text), public.rl_catalog_create(jsonb,text[],text[],boolean) to authenticated;
-- Existing importers continue on the new runner. New sources require initial review.
insert into public."CharacterSync"(game_id,enabled,request)
select id,slug=any(array['genshin','starrail','zzz','wuwa','epicseven','bluearchive','arknights','endfield','umamusume','limbus','czn']),
case when slug in ('cookie-run','nikke','stardive','sevenknightsre','trickcal','leehwan') then 'preview' end
from public."Game" where slug in ('genshin','starrail','zzz','wuwa','epicseven','bluearchive','arknights','endfield','umamusume','limbus','czn','cookie-run','nikke','stardive','sevenknightsre','trickcal','leehwan')
on conflict do nothing;
insert into public."CharacterSync"(game_id,kind,enabled) select id,'support',true from public."Game" where slug='umamusume' on conflict do nothing;
update public."CharacterSync" s set approved_sources=s.sources, approved_slug=g.slug
from public."Game" g where g.id=s.game_id and s.enabled and s.approved_sources is null;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('rl-characters','rl-characters',true,2097152,array['image/webp']) on conflict do nothing;
create table if not exists public."GameRadar" (
  key text primary key, item jsonb not null, seen boolean not null default false,
  hidden boolean not null default false, first_seen timestamptz default now(),
  notified boolean not null default false
);
create table if not exists public."RadarStatus" (
  id int primary key check(id=1), due timestamptz default now(),
  checked timestamptz, errors text[] not null default '{}'
);
insert into public."RadarStatus"(id) values(1) on conflict do nothing;
alter table public."GameRadar" enable row level security;
alter table public."RadarStatus" enable row level security;
revoke all on public."GameRadar",public."RadarStatus" from public,anon,authenticated;
grant select on public."GameRadar",public."RadarStatus" to authenticated;
grant update(seen,hidden) on public."GameRadar" to authenticated;
drop policy if exists radar_admin on public."GameRadar";
create policy radar_admin on public."GameRadar" to authenticated using ((select public.rl_catalog_admin())) with check ((select public.rl_catalog_admin()));
drop policy if exists radar_status on public."RadarStatus";
create policy radar_status on public."RadarStatus" for select to authenticated using ((select public.rl_catalog_admin()));
\echo ::notice::Catalog staged
select 1/(not has_function_privilege('anon','public.rl_catalog_request(text,text,text[],text,text)','execute') and
 not has_table_privilege('anon','public."GameRadar"','select') and
 exists(select from public."RadarStatus" where id=1) and
 exists(select from cron.job where jobname='rl-receipt-reminder'))::int;
notify pgrst,'reload schema';
commit;
\echo ::notice::Release applied
