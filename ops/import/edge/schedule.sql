-- Only the installer calls this after the authenticated health check passes.
create or replace function rl.catalog_dispatch() returns void language plpgsql security definer
set search_path='' as $$
declare secret text;
begin
 if not exists(select from public."RadarStatus" where due<=now())
 and not exists(select from public."CharacterSync"
       where (request is not null or (enabled and due<=now()))
       and (lease_until is null or lease_until<now())) then return; end if;
 select decrypted_secret into secret from vault.decrypted_secrets where name='rl_catalog_token';
 if secret is null then raise exception 'Catalog credential missing'; end if;
 perform net.http_post(
   url:='https://ltcibadxwkupwjikqzik.supabase.co/functions/v1/rl-catalog',
   headers:=jsonb_build_object('Content-Type','application/json','x-catalog-token',secret),
   body:='{}'::jsonb,timeout_milliseconds:=120000);
end $$;
revoke all on function rl.catalog_dispatch() from public,anon,authenticated;
select cron.schedule('rl-catalog','* * * * *','select rl.catalog_dispatch()');
