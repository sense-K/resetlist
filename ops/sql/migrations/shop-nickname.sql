-- Apply after deploying the /shop/ route with Hangul support.
-- The original unique index User_username_key remains the final uniqueness check.
-- No backfill: existing links, including shop0002, must not move.
begin;
create or replace function public.set_default_username() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  reserved constant text[] := array['admin','shop','shops','api','trade','listing','mypage','auth','game','seller'];
  base text;
  candidate text;
  suffix text;
  n integer := 1;
begin
  if tg_op = 'UPDATE' and new.username is not distinct from old.username then
    return new;
  end if;

  -- An explicit choice never silently becomes a different address.
  if tg_op = 'UPDATE' or nullif(new.username, '') is not null then
    if new.username is null or new.username collate "C" !~ '^[a-z0-9가-힣-]{1,20}$'
       or new.username = any(reserved) then
      raise exception 'Invalid shop address' using errcode = '23514';
    end if;
    perform pg_advisory_xact_lock(72501, hashtext(new.username));
    return new;
  end if;

  base := lower(normalize(coalesce(new.nickname, ''), NFC) collate "C");
  if strpos(base, '@') > 0 then base := ''; end if;
  base := trim(both '-' from regexp_replace(base collate "C", '[^a-z0-9가-힣-]+', '-', 'g'));
  base := rtrim(left(base, 20), '-');
  if base in ('', '사용자') or base = any(reserved) then
    base := 'user-' || left(gen_random_uuid()::text, 8);
  end if;
  candidate := base;
  loop
    -- Serialize competing signups and manual edits for this address only.
    perform pg_advisory_xact_lock(72501, hashtext(candidate));
    exit when not exists (select 1 from public."User" where username = candidate);
    n := n + 1;
    suffix := '-' || case when n <= 20 then n::text else left(gen_random_uuid()::text, 8) end;
    candidate := rtrim(left(base, 20 - length(suffix)), '-') || suffix;
  end loop;
  new.username := candidate;
  return new;
end $$;

drop trigger if exists trg_user_default_username on public."User";
create trigger trg_user_default_username before insert or update of username on public."User"
for each row execute function public.set_default_username();
commit;
