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
await db.close()
console.log(
  'Passed: authentication, source checks, dashboard, split sync, cancellation, preview, approval, deduplication',
)
