-- Install after shop-nickname.sql, before the one-time shop-backfill.sql.
begin;
create table if not exists rl.shop_aliases (
  old_name text primary key check (old_name ~ '^shop[0-9]{4}$'),
  seller text unique references public."User"(id) on delete set null,
  migrated_at timestamptz not null default now()
);
revoke all on rl.shop_aliases from public, anon, authenticated;

-- Resolve only a single legacy public path. Never expose the owner list.
create or replace function public.rl_shop_redirect(p_name text) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select u.username from rl.shop_aliases a join public."User" u on u.id = a.seller
    where a.old_name = p_name and u.username <> p_name
  ), '')
$$;
revoke all on function public.rl_shop_redirect(text) from public;
grant execute on function public.rl_shop_redirect(text) to anon, authenticated;

-- Both first login and the one-time backfill use the same allocator.
create or replace function rl.allocate_shop_name(nickname text) returns text
language plpgsql set search_path = '' as $$
declare
  base text;
  candidate text;
  suffix text;
  n integer := 1;
begin
  base := lower(normalize(coalesce(nickname, ''), NFC) collate "C");
  if strpos(base, '@') > 0 then base := ''; end if;
  base := trim(both '-' from regexp_replace(base collate "C", '[^a-z0-9가-힣-]+', '-', 'g'));
  base := rtrim(left(base, 20), '-');
  if base in ('', '사용자','admin','shop','shops','api','trade','listing','mypage','auth','game','seller') then
    base := 'user-' || left(gen_random_uuid()::text, 8);
  end if;
  candidate := base;
  loop
    perform pg_advisory_xact_lock(72501, hashtext(candidate));
    exit when not exists (select 1 from public."User" where username = candidate)
      and not exists (select 1 from rl.shop_aliases where old_name = candidate);
    n := n + 1;
    suffix := '-' || case when n <= 20 then n::text else left(gen_random_uuid()::text, 8) end;
    candidate := rtrim(left(base, 20 - length(suffix)), '-') || suffix;
  end loop;
  return candidate;
end $$;
revoke all on function rl.allocate_shop_name(text) from public, anon, authenticated;

create or replace function public.set_default_username() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.username is not distinct from old.username then
    return new;
  end if;
  if tg_op = 'INSERT' and nullif(new.username,'') is null then
    new.username := rl.allocate_shop_name(new.nickname);
    return new;
  end if;
  if new.username is null or new.username collate "C" !~ '^[a-z0-9가-힣-]{1,20}$'
    or new.username in ('admin','shop','shops','api','trade','listing','mypage','auth','game','seller') then
    raise exception 'Invalid shop address' using errcode = '23514';
  end if;
  perform pg_advisory_xact_lock(72501, hashtext(new.username));
  if exists (select 1 from rl.shop_aliases where old_name = new.username) then
    raise exception 'Reserved shop address' using errcode = '23505';
  end if;
  return new;
end $$;
notify pgrst, 'reload schema';
commit;
