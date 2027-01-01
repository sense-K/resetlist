import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fixture } from '../test/db.mjs'
const token = 'abc'
const js = readFileSync('dist/_worker.js', 'utf8').replace(
  '__RL_REQUEST_DIGEST__',
  createHash('sha256').update(token).digest('hex'),
)
const { default: worker } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'))
const db = await fixture()
await db.exec(`create schema rl;create schema net;create table net._http_response(id bigint,status_code integer,content text);
create table net.queue(id bigserial,body jsonb);
create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds int) returns bigint language sql as $$
insert into net.queue(body) values($3) returning id;$$;
insert into "Game"(id,slug,"nameKo","nameEn") values('1','starrail','스타레일','Star Rail');
insert into "CharacterSync"(game_id,approved_sources,approved_slug,enabled) values('1','{}','starrail',true);`)
await db.exec(readFileSync('queue.sql', 'utf8'))
await db.exec(
  `insert into rl.catalog_http(id,endpoint,token,live) values(1,'https://test.pages.dev/tick','abc',true)`,
)
const one = async (q) => (await db.query(q)).rows[0]
const request = async (body, t = token) =>
  worker.fetch(
    new Request('https://test.pages.dev/tick', {
      method: 'POST',
      headers: { 'x-catalog-token': t },
      body: JSON.stringify(body),
    }),
  )
assert.equal((await request({}, 'wrong')).status, 403)
global.fetch = async (url) => {
  if (String(url).includes('characters.json'))
    return Response.json(
      Object.fromEntries(
        Array.from({ length: 14 }, (_, i) => [i, { name: '캐릭터' + i, rarity: 5, preview: i + '.png' }]),
      ),
    )
  if (String(url).endsWith('.png'))
    return new Response(Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]), {
      headers: { 'content-type': 'image/png' },
    })
  if (String(url).includes('games.json'))
    return Response.json({
      games: [
        {
          name: '신작',
          entries: [
            { title: '출시', type: 'version', version: '1.0', start: new Date().toISOString().slice(0, 10) },
          ],
        },
      ],
    })
  return Response.json({ results: [], results_html: '' })
}
assert.equal((await (await request({ op: 'probe' })).json()).image, true)
async function cycle() {
  const q = await one('select * from net.queue order by id desc limit 1')
  const result = await (await request(q.body)).json()
  assert.ok(!result.error, result.error)
  await db.query('insert into net._http_response values($1,200,$2)', [q.id, JSON.stringify(result)])
  await db.exec('select rl.catalog_dispatch()')
  return (await one('select last_result from rl.catalog_http')).last_result
}
await db.exec('select rl.catalog_dispatch()')
assert.equal(await cycle(), 'radar')
assert.equal((await one('select count(*)::int n from "GameRadar"')).n, 1)
assert.equal(await cycle(), 'pending')
assert.equal(await cycle(), 'ok')
assert.equal((await one('select count(*)::int n from "Character"')).n, 14)
assert.equal((await one('select request_id from rl.catalog_http')).request_id, null)
await db.exec(`select rl_catalog_request('1','preview');select rl.catalog_dispatch();`)
await db.exec(`select rl_catalog_request('1','pause')`)
assert.equal(await cycle(), 'cancelled')
await db.exec(`select rl_catalog_request('1','preview');select rl.catalog_dispatch();`)
assert.equal(await cycle(), 'ok')
await db.exec(
  `select rl_catalog_request('1','apply','{}',kind,result->>'token') from "CharacterSync";select rl.catalog_dispatch();`,
)
assert.equal(await cycle(), 'ok')
assert.equal((await one('select enabled from "CharacterSync"')).enabled, true)
assert.equal((await one('select count(*)::int n from "Character"')).n, 14)
// Exercise the production worker and pg_net dispatch contract. No outbound traffic.
const profile = () => one(`select *,round(extract(epoch from (due-now()))/60)::int wait from "CharacterSync"`)
const due = () => db.exec(`update "CharacterSync" set due=now();select rl.catalog_dispatch()`)
async function fail(status = 503, body = {}) {
  const cfg = await one('select * from rl.catalog_http')
  assert.ok(cfg.request_id)
  await db.query('insert into net._http_response values($1,$2,$3)', [
    cfg.request_id,
    status,
    JSON.stringify(body),
  ])
  await db.exec('select rl.catalog_dispatch()')
  assert.equal((await one('select request_id from rl.catalog_http')).request_id, null)
}
await due()
for (const [i, minutes] of [5, 30, null].entries()) {
  await fail(i === 1 ? 429 : 503)
  const s = await profile()
  assert.equal(s.failures, i + 1)
  assert.equal(s.result.recovery.state, minutes ? 'retry' : 'inspect')
  if (minutes) assert.equal(s.wait, minutes)
  assert.equal(s.enabled, true)
  await due()
}
assert.equal(await cycle(), 'pending')
assert.equal(await cycle(), 'ok')
assert.equal((await profile()).result.recovered, true)
assert.equal((await profile()).failures, 0)
assert.equal((await one('select count(*)::int n from "Character"')).n, 14)
await due()
await fail(200, { error: '도감 형식 변경', fault: 'source' })
assert.equal((await profile()).result.recovery.state, 'inspect')
await db.exec(`select rl_catalog_request('1','preview');select rl.catalog_dispatch()`)
await fail()
assert.equal((await profile()).request, 'preview')
assert.equal((await profile()).enabled, false)
await db.exec(`select rl_catalog_request('1','pause')`)
await due()
assert.equal((await one('select request_id from rl.catalog_http')).request_id, null)
await db.exec(`select rl_catalog_request('1','preview');select rl.catalog_dispatch()`)
await fail()
await due()
assert.equal(await cycle(), 'ok')
await db.exec(
  `select rl_catalog_request('1','apply','{}',kind,result->>'token') from "CharacterSync";select rl.catalog_dispatch()`,
)
await fail()
assert.equal((await profile()).request, 'preview')
await due()
assert.equal(await cycle(), 'ok')
assert.equal((await profile()).enabled, false)
assert.equal((await profile()).result.mode, 'preview')
await db.exec(`select rl_catalog_request('1','resume');select rl.catalog_dispatch()`)
assert.equal(await cycle(), 'pending')
assert.equal(await cycle(), 'ok')
const original = global.fetch
let outage = true
global.fetch = async (url, opts) =>
  String(url).endsWith('/0.png') && outage ? new Response(null, { status: 503 }) : original(url, opts)
await db.exec(`select rl_catalog_request('1','audit');select rl.catalog_dispatch()`)
assert.equal(await cycle(), 'pending')
assert.equal(await cycle(), 'ok')
const broken = await profile()
assert.equal(broken.wait, 30)
assert.equal(broken.result.imageFailures, 1)
assert.equal(broken.result.recovery.state, 'retry')
assert.equal(broken.request, 'audit')
outage = false
await due()
assert.equal(await cycle(), 'pending')
assert.equal(await cycle(), 'ok')
assert.equal((await profile()).result.recovered, true)
assert.equal((await profile()).request, null)
const game = {
  kind: 'character',
  slug: 'test',
  nameKo: '별빛',
  sources: [
    'https://raw.githubusercontent.com/sample/game/HEAD/data.json',
    'https://raw.githubusercontent.com/sample/game/HEAD/spare.json',
  ],
  request: 'sync',
  result: {},
  approved_slug: 'test',
}
game.approved_sources = game.sources
const root = 'https://raw.githubusercontent.com/sample/game/HEAD/'
const stored = {
  id: 'known',
  nameKo: '별빛',
  imageUrl: root + 'old.png',
  nameEn: 'Star',
  metadata: { catalogId: '42' },
}
const check = async (row = stored) => (await request({ op: 'catalog', game, existing: [row] })).json()
let attempts = 0
global.fetch = async (url, opts) => {
  const path = String(url).slice(root.length)
  if (path === 'data.json') return new Response(null, { status: 503 })
  if (path === 'spare.json')
    return Response.json([
      { id: '42', nameKo: '별빛', nameEn: 'Star', imageUrl: root + 'bad.png', icon: root + 'spare.png' },
    ])
  if (path === 'spare.png') {
    attempts++
    if (opts?.headers?.Range) return new Response(null, { status: 416 })
    return original(url)
  }
  return new Response(null, { status: 404 })
}
const repaired = await check()
assert.equal(repaired.result.repaired, 1)
assert.equal(repaired.result.fallback, true)
assert.deepEqual(repaired.sources, game.sources)
assert.equal(repaired.changes[0].imageUrl, root + 'spare.png')
assert.equal(attempts, 2)
assert.equal((await check({ ...stored, imageUrl: root + 'storage/manual.webp' })).changes.length, 0)
const mismatch = await check({ ...stored, nameKo: '다른이름' })
assert.deepEqual(mismatch.result.held.find((h) => h.name === '별빛').existingNames, ['다른이름'])
assert.equal(mismatch.changes.length, 0)
global.fetch = async () => new Response(null, { status: 429 })
assert.equal((await check()).fault, 'network')
global.fetch = async () => Response.json({ invalid: [] })
assert.equal((await check()).fault, 'source')
console.log(
  'Passed: bounded retries, rescheduled preview, pause, fresh approval, transient audit, fallback source and image, collision protection',
)
await db.close()
console.log(
  'Passed: authentication, source checks, dashboard, split sync, cancellation, preview, approval, deduplication',
)
