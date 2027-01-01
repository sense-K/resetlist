// Read-only source check using the built worker and an isolated PGlite database.
// No deployed URL, database credential or GitHub token is used.
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { pool } from '../common.mjs'
import { fixture, currencyFixture } from '../test/db.mjs'

const games = [
  ['genshin', '원신'],
  ['starrail', '붕괴 스타레일'],
  ['zzz', '젠레스 존 제로'],
  ['wuwa', '명조 워더링 웨이브'],
  ['epicseven', '에픽세븐'],
  ['arknights', '명일방주'],
  ['endfield', '명일방주 엔드필드'],
  ['bluearchive', '블루 아카이브'],
  ['umamusume', '우마무스메 프리티 더비'],
  ['limbus', '림버스 컴퍼니'],
  ['czn', '카오스 제로 나이트메어'],
  ['cookie-run', '쿠키런킹덤'],
  ['nikke', '니케'],
  ['stardive', '몬길 STAR DIVE'],
  ['sevenknightsre', '세븐나이츠 리버스'],
  ['trickcal', '트릭컬 리바이브'],
  ['leehwan', '이환'],
  ['azurpromilia', '아주르 프로밀리아'],
  ['silverpalace', '실버 팰리스'],
  ['lostsword', '로스트 소드'],
  ['browndust2', '브라운더스트2'],
]
const drafts = ['스텔라 소라', '리버스: 1999', '애니모']
const token = randomUUID()
const src = readFileSync(new URL('./dist/_worker.js', import.meta.url), 'utf8').replace(
  '__RL_REQUEST_DIGEST__',
  createHash('sha256').update(token).digest('hex'),
)
const { default: worker } = await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'))
const db = await fixture()
try {
  for (const [slug, name] of games)
    await db.query('insert into "Game"(id,slug,"nameKo","nameEn","isActive") values($1,$1,$2,$2,true)', [
      slug,
      name,
    ])
  await currencyFixture(db)
  await db.exec(
    `insert into rl.inventory_jobs(game_id,resource) select id,'currency' from "Game" on conflict do nothing`,
  )
  for (const [i, name] of drafts.entries())
    await db.query("select rl_catalog_create($1,'{}','{}',true)", [
      { slug: 'new-' + i, nameKo: name, nameEn: name },
    ])
  const total = games.length + drafts.length
  for (const r of ['server', 'currency'])
    await db.query('select rl.inventory_tick($1) from generate_series(1,$2::int)', [r, total])
  const queue = (
    await db.query("select id,body from net.queue where body->>'op' in ('server','currency') order by id")
  ).rows
  assert.equal(queue.length, total * 2)
  const responses = await pool(
    queue,
    async ({ id, body }) => {
      const res = await worker.fetch(
        new Request('https://test.invalid/tick', {
          method: 'POST',
          headers: { 'x-catalog-token': token },
          body: JSON.stringify(body),
        }),
      )
      assert.equal(res.status, 200)
      const data = await res.json()
      return { id, ...body, data }
    },
    3,
  )
  for (const { id, data } of responses)
    await db.query('insert into net._http_response(id,status_code,content) values ($1,200,$2)', [
      id,
      JSON.stringify(data),
    ])
  await db.exec('update rl.inventory_jobs set due=now()')
  for (const r of ['server', 'currency'])
    await db.query('select rl.inventory_tick($1) from generate_series(1,$2::int)', [r, total])
  const jobs = (await db.query(`select j.*,g.slug from rl.inventory_jobs j join "Game" g on g.id=j.game_id`))
    .rows
  for (const { game, op, data } of responses) {
    const job = jobs.find((x) => x.slug === game.slug && x.resource === op)
    assert.ok(job.checked && job.request_id === null)
    const candidates = Object.values(job.candidates)
    console.log(JSON.stringify({ game, op, candidates, diagnostics: data.diagnostics, error: data.error }))
    assert.equal(
      candidates.length,
      data.candidates?.length || 0,
      game.slug + ' ' + op + ' candidate validation',
    )
    if (!candidates.length) process.exitCode = 1
  }
  const counts = (
    await db.query(
      'select (select count(*)::int from "Server") servers,(select count(*)::int from "Currency") currencies',
    )
  ).rows[0]
  assert.deepEqual(counts, { servers: drafts.length, currencies: 0 })
} finally {
  await db.close()
}
