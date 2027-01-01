-- Run once, only after the alias-aware route and shop-aliases.sql are live.
begin;
set local time zone 'UTC';
set local lock_timeout = '5s';
lock table public."User" in share row exclusive mode;
do $$
declare
  item record;
  target text;
  last_issued bigint;
begin
  if exists (select from rl.shop_aliases) then return; end if;
  select case when is_called then last_value else 299 end into last_issued from public.user_username_seq;
  -- cd8cfc5 numbered previous members in createdAt order. 7a3c090 started
  -- the separate sequence at 300. Never touch later nickname-based signups.
  for item in
    with members as (
      select id, nickname, username, "createdAt", rank() over(order by "createdAt") as first_rank,
             count(*) over(partition by "createdAt") as peers,
             case when username ~ '^shop[0-9]{4}$' then right(username,4)::int end as num
      from public."User"
    )
    -- Deleted accounts can shift every subsequent rank. Require the same
    -- shift on an adjacent serial before accepting a shifted first cohort.
    , original as (
      select *, num-first_rank as delta from members
      where "createdAt" < timestamptz '2026-08-03 15:21:00Z' and num between 1 and 299
    )
    select id,nickname,username,num from original o
    where num between first_rank and first_rank + peers - 1
       or (delta > 0 and exists(select 1 from original n where abs(n.num-o.num)=1 and n.delta=o.delta))
    union all
    select id,nickname,username,num from members
    where ("createdAt" >= timestamptz '2026-08-03 15:21:00Z'
           and "createdAt" < timestamptz '2027-01-01 16:49:37Z' and num between 300 and last_issued)
    order by num
  loop
    insert into rl.shop_aliases(old_name,seller) values(item.username,item.id);
    target := rl.allocate_shop_name(item.nickname);
    update public."User" set username=target where id=item.id and username=item.username;
    if not found or public.rl_shop_redirect(item.username) is distinct from target then
      raise exception 'Legacy shop ownership mismatch';
    end if;
  end loop;
end $$;
commit;
