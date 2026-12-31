import { fixture } from '../test/db.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import sharp from 'sharp'
import { compress, sourceFetch, tick, probe } from './node_modules/verify.mjs'
const original = await sharp({ create: { width: 700, height: 350, channels: 3, background: 'red' } })
  .png()
  .toBuffer()
const compressed = await compress(original)
const info = await sharp(compressed).metadata()
assert.equal(info.width, 512)
assert.equal(info.height, 256)
assert.equal(info.format, 'webp')
await assert.rejects(compress(Buffer.from('invalid')))
await assert.rejects(sourceFetch('https://localhost.local/'))
await assert.rejects(sourceFetch('https://10.0.0.2/'))
const input = {
  roster: async () => [{ nameKo: '별빛', imageUrl: 'https://example.org/card.png' }],
  get: async () => original,
  feeds: {
    one: async () => [1],
    two: async () => {
      throw Error()
    },
  },
}
const sample = await probe(input)
assert.equal(sample.result, 'verified')
assert.deepEqual(sample.radar, { one: 1, two: null })
assert.equal(sample.imageBytes, compressed.length)
assert.equal((await probe({ ...input, feeds: { one: async () => [] } })).result, 'no-feeds')
await assert.rejects(probe({ ...input, roster: async () => [] }))
const db = await fixture()
await db.exec('create schema rl;' + readFileSync(new URL('stage.sql', import.meta.url), 'utf8'))
await db.exec(`update "RadarStatus" set due=now()+interval '1 day';
select rl_catalog_create('{"nameKo":"별","nameEn":"Star","slug":"star","emoji":""}',array['한국'],'{}',true);`)
let calls = 0
let uploads = 0
const opts = {
  collect: async (...args) => {
    for (let i = 0; i < 31; i++)
      await args.at(-1).detail(String(i), async () => {
        calls++
        return true
      })
    return {
      source: 'test',
      rows: ['루미', '솔', '별'].map((nameKo) => ({ nameKo, imageUrl: 'https://example.org/' + nameKo })),
    }
  },
  notify: async () => {},
  download: async () => original,
  limit: 1,
  upload: async () => {
    uploads++
    return 'https://example.org/done.webp'
  },
}
async function run() {
  let n = 0
  while (n++ < 10) {
    const result = await tick(db, opts)
    if (result === 'pending') {
      assert.equal((await db.query('select id from "Character"')).rows.length, 0)
    } else return result
  }
  throw Error('batch did not finish')
}
assert.equal(await run(), 'ok')
assert.equal(uploads, 0)
assert.equal(calls, 31)
await db.exec(`select rl_catalog_request(game_id,'apply','{}',kind,result->>'token') from "CharacterSync";`)
assert.equal(await run(), 'ok')
assert.equal(uploads, 3)
assert.equal((await db.query('select id from "Character"')).rows.length, 3)
assert.equal(await run(), 'idle')
// Mock the Supabase-only extensions and check that an idle minute costs no invocation.
await db.exec(`create schema vault; create schema cron; create schema net;
create table vault.decrypted_secrets(name text,decrypted_secret text);
insert into vault.decrypted_secrets values('rl_catalog_token','mock');
create table net.requests(url text,headers jsonb);
create function cron.schedule(text,text,text) returns bigint language sql as $$select 1::bigint$$;
create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds int)
 returns bigint language sql as $$insert into net.requests values($1,$2) returning 1::bigint$$;`)
await db.exec(readFileSync(new URL('schedule.sql', import.meta.url), 'utf8'))
await db.exec('select rl.catalog_dispatch()')
assert.equal((await db.query('select * from net.requests')).rows.length, 0)
await db.exec('update "RadarStatus" set due=now();select rl.catalog_dispatch()')
assert.equal((await db.query('select * from net.requests')).rows[0].headers['x-catalog-token'], 'mock')
await db.close()
console.log('Edge WASM, origin restrictions, resumable preview and approval passed')
