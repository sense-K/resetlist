// PGHOST=/path/to/local/socket node ops/tests/seller-prices.cjs
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { Client } = require('pg')
assert(process.env.PGHOST?.startsWith('/'), 'Local PostgreSQL socket required')
const db = new Client()
const migration = readFileSync('ops/sql/migrations/seller-prices.sql', 'utf8')
  .replace(/^begin;|^commit;|^notify pgrst.*$/gm, '')
  .replaceAll('public.', 'pricing_test.')
  .replaceAll('auth.uid()', "current_setting('test.actor', true)")
async function test() {
  await db.connect()
  await db.query('begin')
  try {
    await db.query(`create schema pricing_test; set local search_path=pricing_test;
      do $$ begin
        if not exists(select from pg_roles where rolname='anon') then create role anon; end if;
        if not exists(select from pg_roles where rolname='authenticated') then create role authenticated; end if;
      end $$;
      create table "Listing" (id text, "userId" text, "gameId" text, "serverId" text, type text, status text, stock int, price int);
      create table "Game" (id text, "isActive" boolean);
      create table "Character" (id text, "gameId" text, "isActive" boolean);
      create table "ListingCharacter" ("listingId" text,"characterId" text);
      create table "ListingCurrency" ("listingId" text,"currencyId" text,amount int);
      insert into "Game" values ('g',true),('off',false);
      insert into "Character" values ('x','g',true),('hidden','g',false);
      insert into "Listing" values
       ('mine','me','g','kr','reroll','active',2,999999),
       ('other','me','g','kr','reroll','active',1,10),
       ('inactive','me','off','kr','reroll','active',1,3000),
       ('old','me','g','kr','reroll','sold',1,4000),
       ('stone','me','g',null,'currency','active',1,10000);
      insert into "Listing" select i::text,case when i=1 then 'a' else 'b' end,'g','kr','reroll','active',1,i*1000 from generate_series(1,10) i;
      update "Listing" set status='sold' where id='6';
      update "Listing" set stock=0 where id='7';
      update "Listing" set "serverId"='us' where id='8';
      update "Listing" set type='currency' where id='9';
      insert into "ListingCharacter" select id,'x' from "Listing" where id<>'10';
      insert into "ListingCharacter" values ('mine','hidden');
      insert into "ListingCurrency" values ('stone','gem',1000),('9','coin',500);
    `)
    await db.query(migration)
    const prices = async () => (await db.query('select rl_seller_prices() as result')).rows[0].result
    assert.deepEqual(await prices(), {})
    await db.query("set local test.actor='me'")
    const data = await prices()
    assert.deepEqual(Object.keys(data).sort(), ['mine', 'other', 'stone'])
    assert.deepEqual(data.mine, { n: 5, median: 3000, chars: ['x'] })
    assert.equal(data.stone.n, 0)
    await db.query(`update "ListingCurrency" set "currencyId"='gem' where "listingId"='9';
      update "Listing" set "userId"='b' where id='1'`)
    assert.equal((await prices()).stone.n, 1)
    assert.equal((await prices()).mine.median, null)
    await db.query(`update "Listing" set "userId"='a', stock=0 where id='1';
      update "Listing" set "userId"='a' where id='2'`)
    assert.deepEqual((await prices()).mine, { n: 4, median: null, chars: ['x'] })
    const rights =
      await db.query(`select has_function_privilege('anon','rl_seller_prices()','execute') as guest,
      has_function_privilege('authenticated','rl_seller_prices()','execute') as member`)
    assert.deepEqual(rights.rows[0], { guest: false, member: true })
    console.log(
      'Seller isolation, game, server, type, characters, currency, median, stock and sample thresholds passed',
    )
  } finally {
    await db.query('rollback')
  }
}
test()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => db.end())
