import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
export async function fixture() {
  const db = new PGlite()
  await db.exec(`
 create role anon;create role authenticated;create schema auth;create schema storage;
 create table auth.users(id text,email text,email_confirmed_at timestamptz);
 insert into auth.users values('admin','zzabhm@gmail.com',now());
 create function auth.uid() returns text language sql as $$select current_setting('who.actor')$$;
 set who.actor='admin';
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit int,allowed_mime_types text[]);
 create table "Game"(id text primary key,slug text unique,"nameKo" text,"nameEn" text,emoji text,"imageUrl" text,"isActive" boolean,"createdAt" timestamptz);
 create table "Server"(id text primary key,"gameId" text,"nameKo" text,"nameEn" text);
 create table "Character"(id text primary key,"gameId" text,"nameKo" text,"nameEn" text,tier text,"imageUrl" text,slug text,region text,element text,"weaponType" text,metadata jsonb,kind text,"isActive" boolean,"sortOrder" int,"isLimited" boolean,"basePrice" int,"createdAt" timestamptz,"updatedAt" timestamptz);
 `)
  const sql = readFileSync(new URL('../../sql/character-sync.sql', import.meta.url), 'utf8')
  await db.exec(sql)
  await db.exec(sql)
  return db
}

export async function currencyFixture(db) {
  await db.exec(`
    create schema rl; create schema net;
    create table net._http_response(id bigint,status_code integer,content text,timed_out boolean,error_msg text);
    create table net.queue(id bigserial,body jsonb);
    create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds int) returns bigint language sql as $$
      insert into net.queue(body) values($3) returning id;$$;
    alter table "Server" add column "isActive" boolean default true, add column "sortOrder" int default 0;
    create table "Listing"(id text primary key,"gameId" text,"serverId" text references "Server"(id));
    create table "Currency"(id text primary key,"gameId" text references "Game"(id),"nameKo" text,"imageUrl" text,"ratePerUnit" int,"isActive" boolean,"sortOrder" int);
    create table "ListingCurrency"("currencyId" text references "Currency"(id) on delete cascade,amount int);
  `)
  for (const name of ['queue', 'currency', 'currency'])
    await db.exec(readFileSync(new URL('../release/' + name + '.sql', import.meta.url), 'utf8'))
  await db.exec(
    "insert into rl.catalog_http(id,endpoint,token,live) values(1,'https://test.pages.dev/tick','abc',true)",
  )
  return async (g, action = 'list', payload = {}) =>
    (await db.query('select public.rl_currency_admin($1,$2,$3) result', [g, action, payload])).rows[0].result
}
