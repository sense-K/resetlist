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
