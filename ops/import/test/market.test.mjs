import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fixture } from './db.mjs'
test('market prices, snapshot, privacy, server filters and active-only rankings', async (t) => {
  const db = await fixture()
  t.after(() => db.close())
  await db.exec(`create schema rl;
 create table "Listing"(id text primary key,"gameId" text,"serverId" text,stock int,status text,"userId" text,price int,"updatedAt" timestamptz);
 create table "ListingCharacter"("listingId" text,"characterId" text);
 create table "Trade"(id text primary key,"listingId" text,"buyerId" text,"sellerId" text,"completedAt" timestamptz,"dealPrice" int,status text);
 insert into "Game"(id,slug,"isActive") values ('g','test',true),('h','hidden',false);
 insert into "Server"(id,"gameId") values('s','g'),('o','h');
 insert into "Character"(id,"gameId","nameKo","isActive") values ('a','g','가',true),('b','g','나',true),('c','h','다',true);
 insert into "Listing" select i::text,'g',case when i<3 then 's' end,case when i=6 then 0 else 1 end,case when i=7 then 'paused' else 'active' end,'secret'||i,i*10000,now() from generate_series(1,7) i;
 insert into "ListingCharacter" select id,'a' from "Listing";
 insert into "ListingCharacter" values ('1','b'),('2','b'),('2','b');`)
  const sql = readFileSync(new URL('../../sql/market.sql', import.meta.url), 'utf8')
  await db.exec(sql)
  await db.exec(sql)
  const rpc = async (ids = [], server = null, game = 'test') =>
    (await db.query('select rl_market($1,$2,$3) as data', [game, ids, server])).rows[0].data
  await db.exec(
    `insert into "Trade" select i::text,i::text,'buyer'||i,'secret'||i,now()-interval '4 days',i*10000+42,'completed' from generate_series(1,4) i;`,
  )
  assert.deepEqual((await rpc()).sales, {})
  await db.exec(`insert into "Trade" values('5','5','buyer5','secret5',now()-interval '2 days',50000,'completed'),('6','6','buyer6','secret6',now()-interval '2 days',90000,'cancelled');
 delete from "ListingCharacter" where "listingId"='5';
 set role anon;`)
  const data = await rpc()
  assert.equal(data.n, 5)
  assert.equal(data.median, 30000)
  assert.deepEqual(data.bins, [0, 2, 2, 1, 0])
  assert.deepEqual(
    data.rank.map((r) => r.n),
    [4, 2],
  )
  assert.doesNotMatch(JSON.stringify(data), /secret|buyer|30042/)
  assert.deepEqual((await rpc(['a'])).sales.recent, { n: 5, median: 30000 })
  assert.equal((await rpc(['a', 'b'])).n, 2)
  assert.deepEqual((await rpc(['a', 'b'])).sales, {})
  assert.equal((await rpc([], 's')).n, 2)
  await assert.rejects(rpc(['c']))
  await assert.rejects(rpc([], 'o'))
  await assert.rejects(rpc([], null, 'hidden'))
  await assert.rejects(db.query('select * from rl.market_items'))
})
