// PGHOST=/path/to/local/socket node ops/tests/shop-aliases.cjs
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { randomBytes } = require('node:crypto')
const { Client } = require('pg')
assert(process.env.PGHOST?.startsWith('/'), 'Local PostgreSQL socket required')
const db = new Client()
const schema = 'test_aliases_' + randomBytes(6).toString('hex')
const sql = (name) => readFileSync('ops/sql/migrations/' + name + '.sql','utf8')
  .replace(/\b(public|rl)\./g, schema + '.')
  .replaceAll('public, anon, authenticated', 'public')
  .replace(/^grant execute.*|^notify pgrst.*$/gm, '')
async function test() {
  await db.connect()
  await db.query('create schema ' + schema)
  try {
    await db.query(`set search_path to ${schema};
      create table "User" (id text primary key, "createdAt" timestamptz, nickname text, username text unique);
      create sequence user_username_seq start 300;
      select setval('user_username_seq',302);
      insert into "User" values
        ('a','2025-01-01','달빛','shop0001'),
        ('b','2025-01-02','zzabhm','shop0002'),
        ('c','2025-01-03','별빛','달빛'),
        ('d','2025-01-04','기존','shop0188'),
        ('e','2026-08-04','별빛','shop0300'),
        ('f','2026-08-05','별빛','shop0302'),
        ('g','2026-08-06','수동','shop0303'),
        ('h','2026-08-07','수동','shop0099'),
        ('i','2027-01-02','shop0301','shop0301'),
        ('j','2025-02-01','수동','shop2'),
        ('k1','2025-02-02','한칸','shop0007'),
        ('k2','2025-02-03','두칸','shop0008')`)
    await db.query(sql('shop-nickname'))
    await db.query(sql('shop-aliases'))
    await db.query(sql('shop-backfill'))
    const names = async () => (await db.query('select username from "User" order by id')).rows.map(r=>r.username)
    assert.deepEqual(await names(), ['달빛-2','zzabhm','달빛','shop0188','별빛','별빛-2','shop0303','shop0099','shop0301','shop2','한칸','두칸'])
    const lookup = async (id) => (await db.query('select rl_shop_redirect($1) as name',[id])).rows[0].name
    assert.equal(await lookup('shop0002'), 'zzabhm')
    assert.equal(await lookup('shop0302'), '별빛-2')
    assert.equal(await lookup('shop0301'), '')
    await db.query(`update "User" set username='수정' where id='b'`)
    assert.equal(await lookup('shop0002'), '수정')
    await assert.rejects(db.query(`update "User" set username='shop0002' where id='c'`), {code:'23505'})
    await db.query(`insert into "User"(id,nickname) values ('x','shop0002')`)
    assert.equal((await names()).at(-1),'shop0002-2')
    await db.query(`delete from "User" where id='e'`)
    assert.equal(await lookup('shop0300'),'')
    await assert.rejects(db.query(`insert into "User"(id,username) values ('l','shop0300')`), {code:'23505'})
    const stable = await names()
    await db.query(sql('shop-aliases'))
    await db.query(sql('shop-backfill'))
    assert.deepEqual(await names(), stable)
    console.log('Legacy shops: cohorts, exclusions, disambiguation, later edits, deletion, reuse protection and replay passed')
  } finally {
    await db.query('rollback')
    await db.query('drop schema ' + schema + ' cascade')
  }
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>db.end())
