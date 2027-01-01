// Run against a local PostgreSQL socket with PGHOST=/path/to/socket and pg installed.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { randomBytes } = require('node:crypto')
const { Pool } = require('pg')
assert(process.env.PGHOST?.startsWith('/'), 'Test requires a local PostgreSQL socket')
const db = new Pool({ max: 8 })
const schema = 'test_shop_' + randomBytes(6).toString('hex')
const users = schema + '."User"'
const migration = readFileSync('ops/sql/migrations/shop-nickname.sql', 'utf8').replaceAll('public.', schema + '.')
async function insert(nickname, username) {
  const { rows } = await db.query(
    'insert into ' + users + ' (nickname,username) values ($1,$2) returning username',
    [nickname, username],
  )
  return rows[0].username
}
async function run() {
  await db.query('create schema ' + schema)
  try {
    await db.query('create table ' + users + ' (nickname text, username text unique)')
    await insert('zzabhm', 'shop0002')
    await insert('내상점', 'my-shop')
    await db.query(migration)
    assert.equal(await insert('ZzabHm'), 'zzabhm')
    assert.equal(await insert('zzabhm'), 'zzabhm-2')
    assert.equal(await insert('별빛 모험가!'), '별빛-모험가')
    assert.equal(await insert('하늘'.normalize('NFD')), '하늘')
    assert.equal(await insert('My Shop'), 'my-shop-2')
    assert.equal(await insert('테스트', 'custom'), 'custom')
    assert.equal(await insert('a'.repeat(20)), 'a'.repeat(20))
    assert.equal(await insert('a'.repeat(21)), 'a'.repeat(18) + '-2')
    for (const name of ['ADMIN', '😺', '', null, '사용자', 'private@example.com']) {
      assert.match(await insert(name), /^user-[a-f0-9]{8}$/)
    }
    await assert.rejects(insert('duplicate', 'custom'), { code: '23505' })
    await assert.rejects(insert('reserved', 'admin'), { code: '23514' })
    await assert.rejects(insert('invalid', 'a/b'), { code: '23514' })
    const names = await Promise.all(Array.from({ length: 8 }, () => insert('토끼')))
    assert.deepEqual(names.sort(), ['토끼', ...Array.from({ length: 7 }, (_, i) => '토끼-' + (i+2))])
    await db.query(`update ${users} set nickname='변경' where username='zzabhm'`)
    await db.query(`update ${users} set username='새주소' where username='custom'`)
    await db.query(migration)
    const { rows } = await db.query(`select username from ${users} where username in ('zzabhm','shop0002','my-shop','새주소')`)
    assert.equal(rows.length, 4)
    console.log('Shop addresses passed: legacy, Korean, collisions, 8 concurrent signups, manual edits and repeat migration')
  } finally {
    await db.query('drop schema ' + schema + ' cascade')
  }
}
run().catch(e => { console.error(e); process.exitCode = 1 }).finally(() => db.end())
