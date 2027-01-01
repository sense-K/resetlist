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
await db.exec(`create schema rl;create schema net;create table net._http_response(id bigint,status_code integer,content text,timed_out boolean,error_msg text);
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
  if (String(url).includes('items.json'))
    return Response.json({ 1: { name: '성옥', icon: 'icon/item/900001.png' } })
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
const currency = await (
  await request({ op: 'currency', game: { slug: 'starrail', nameKo: '붕괴 스타레일' } })
).json()
assert.equal(currency.candidates[0].nameKo, '성옥')
assert.equal(currency.candidates[0].ratePerUnit, 160)
assert.match(currency.candidates[0].imageUrl, /900001.png$/)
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
// A transient transport failure must not discard earlier verified chunks.
// Use a sync with a previous token and an image audit due.
await db.exec(`update "CharacterSync" set result=result-'audited'`)
await due()
assert.equal(await cycle(), 'pending')
await fail(null)
assert.equal((await profile()).wait, 5)
assert.equal((await profile()).result.error, '수집기 HTTP network')
await due()
const lastPayload = async () => (await one('select body from net.queue order by id desc limit 1')).body
assert.equal(Object.keys((await lastPayload()).state.checked).length, 12)
assert.equal(await cycle(), 'ok')
assert.equal((await profile()).result.recovered, true)
assert.equal((await one('select count(*)::int n from rl.catalog_batch')).n, 0)
await db.exec(`update "CharacterSync" set result=result-'audited'`)
await due()
assert.equal(await cycle(), 'pending')
await fail(503)
await db.exec(`update "Character" set "updatedAt"=now() where "nameKo"='캐릭터0'`)
await due()
assert.equal((await lastPayload()).state, undefined)
assert.equal(await cycle(), 'pending')
assert.equal(await cycle(), 'ok')
console.log('Passed: resume split sync after transport failure, reject stale checkpoint after edit')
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
const adapterRun = async (slug, existing = [], state) =>
  (
    await request({
      op: 'catalog',
      game: { slug, kind: 'character', approved_slug: slug, sources: [], approved_sources: [], result: {} },
      existing,
      state,
    })
  ).json()
let portraits = 0
const url = 'https://images.microcms-assets.io/assets/uma.png'
const staff = [
  '하야카와 타즈나',
  '아키카와 야요이',
  '오토나시 에츠코',
  '키류인 아오이',
  '안심자와 사사미',
  '카시모토 리코',
  '사타케 메이',
  '츠루기 료카',
]
const kakao = [
  ...staff.map((name, i) => ({ idx: 9001 + i, name, eng: 'Staff ' + i })),
  { name: '스페셜 위크', eng: 'Special Week' },
]
global.fetch = async (input) => {
  const path = String(input)
  if (path === 'https://umamusume.kakaogames.com/')
    return new Response('<script src="/assets/data.v5.js"></script>')
  if (path.endsWith('data.v5.js')) return new Response('const characterData=' + JSON.stringify(kakao))
  if (path === 'https://umapyoi.net/api/v1/character')
    return Response.json([{ game_id: 1, name_en: 'Special Week' }])
  if (path.endsWith('/character/1')) return Response.json({ name_en: 'Special Week', thumb_img: url })
  if (path === url) {
    portraits++
    return original(input)
  }
  return new Response(null, { status: 404 })
}
const uma = await adapterRun(
  'umamusume',
  staff.map((nameKo, i) => ({ id: 'npc' + i, nameKo })),
)
assert.equal(uma.result.total, 1)
assert.equal(uma.result.imageFailures, 0)
assert.deepEqual(uma.result.missing, [])
assert.deepEqual(uma.result.added, ['스페셜 위크'])
assert.equal(uma.changes[0].imageUrl, url)
assert.equal(portraits, 1)
kakao.push({ name: '실제 신규', eng: 'New Horse' })
const audited = await adapterRun('umamusume', [{ ...uma.changes[0], id: 'hero' }])
assert.equal(portraits, 2)
assert.deepEqual(
  audited.result.held.map((x) => x.name),
  ['실제 신규'],
)
assert.equal(audited.result.imageFailures, 1)
let nameCalls = 0,
  detailCalls = 0
const names = Array.from({ length: 15 }, (_, i) => '캐릭터' + i)
global.fetch = async (input) => {
  const u = new URL(input)
  const name = u.searchParams.get('query')
  if (name === 'names') {
    nameCalls++
    return Response.json(names)
  }
  detailCalls++
  await new Promise((resolve) => setTimeout(resolve, 5))
  return Response.json({ name, rarity: 5, images: {} })
}
const roster = names.map((nameKo, i) => ({
  id: 'g' + i,
  nameKo,
  imageUrl: 'https://example.org/storage/hero.png',
}))
const batch = await adapterRun('genshin', roster)
assert.equal(nameCalls, 1)
assert.equal(Object.keys(batch.pending.details).length, 12)
assert.equal((await adapterRun('genshin', roster, batch.pending)).result.total, 15)
assert.equal(detailCalls, 30)
const clock = Date.now
let time = clock()
try {
  Date.now = () => time
  const normal = global.fetch
  global.fetch = async (input) => {
    time += 15000
    return normal(input)
  }
  const slow = await adapterRun('genshin')
  assert.equal(Object.keys(slow.pending.details).length, 1)
} finally {
  Date.now = clock
}
console.log(
  'Passed: non-playable Uma staff, live image host, genuine missing portraits, slow and parallel Genshin batches',
)
await db.close()
console.log(
  'Passed: authentication, source checks, dashboard, split sync, cancellation, preview, approval, deduplication',
)
