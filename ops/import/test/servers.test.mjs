import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture, currencyFixture } from './db.mjs'
import { findServers } from '../servers.mjs'

test('discovery follows server links for a matched game and rejects language pickers, unrelated games and test servers', async () => {
  const game = { nameKo: '별나라', nameEn: 'Starland', slug: 'starland' }
  const read = async (url) => {
    if (url.includes('/games.json'))
      return JSON.stringify({ games: [{ name: '별나라', iconUrl: 'https://star.nexon.com/a.png' }] })
    if (url === 'https://star.nexon.com/')
      return '<title>별나라</title><select name="language"><option>중국</option></select><a href="/world">서버 선택</a>'
    if (url === 'https://star.nexon.com/world')
      return `<h1>별나라</h1>
   <select name="Server"><option>서버 선택</option><option>Asia</option><option disabled>일본</option><option>Beta</option></select>
   <span data-server-name="아시아 서버"></span><p>서버 목록: 한국, 유럽</p>
   <script type="application/json">{"game":{"serverList":[{"nameKo":"샛별"},{"name":"새벽","active":false},{"name":"임시 테스트 서버"}]}}</script>
   <table><thead><tr><th>서버명</th></tr></thead><tbody><tr><td>은하</td></tr></tbody></table>`
    if (url.includes('wiki.gg')) return '<title>Starland wiki</title><p>Servers: Asia, Global</p>'
    return '<title>다른 게임</title><span data-server-name="잘못된 서버"></span>'
  }
  const { candidates } = await findServers(game, read)
  assert.deepEqual(
    candidates.map((x) => x.nameKo).sort(),
    ['아시아', '한국', '유럽', '샛별', '은하', '글로벌'].sort(),
  )
  assert.equal(candidates.find((x) => x.nameKo === '아시아').kind, 'official')
  assert.equal(candidates.find((x) => x.nameKo === '글로벌').kind, 'wiki')
  await assert.rejects(
    findServers(game, async () => {
      throw Error()
    }),
    /조회 실패/,
  )
})

test('server lookup distinguishes regional editions and shared worlds from server codes', async () => {
  const check = (slug, data) =>
    findServers({ slug }, async (url) => {
      if (url.includes('raw.githubusercontent.com')) return data
      throw Error()
    })
  const { candidates } = await check(
    'genshin',
    'GENSHIN_SERVER_RANGE: Mapping = {\n"os_asia": ("8",), "os_euro": ("7",)\n}\nSTARRAIL_SERVER_RANGE: Mapping = {"prod_official_usa": ("6",)}',
  )
  assert.deepEqual(candidates.map((x) => x.nameKo).sort(), ['아시아', '유럽'])
  const blue = await check('bluearchive', '{"Regions":[{"Name":"Global"},{"Name":"Jp"}]}')
  assert.deepEqual(
    blue.candidates.map((c) => c.kind),
    ['edition', 'edition'],
  )
  const endfield = await check(
    'endfield',
    'const serverResets = {\n arknights: { asia: "20:00", eu: "11:00", na: "11:00" }\n}\nname: "Arknights Endfield"\n// Endfield EU und NA share Server',
  )
  assert.deepEqual(
    endfield.candidates.map((x) => x.nameKo),
    ['아시아', '아메리카·유럽'],
  )
})

test('all-game server sweep, preview, approval, aliases, permissions, historical listings and stale responses', async (t) => {
  const db = await fixture()
  t.after(() => db.close())
  await db.exec(
    `insert into "Game"(id,slug,"nameKo") values ('old','old','기존'),('other','other','다른게임')`,
  )
  const currency = await currencyFixture(db)
  const server = async (g, action = 'list', payload = {}) =>
    (await db.query('select rl_server_admin($1,$2,$3) result', [g, action, payload])).rows[0].result
  const one = async (q, params = []) => (await db.query(q, params)).rows[0]
  const state = async (g) => (await server(g)).games.find((x) => x.id === g)
  assert.equal((await state('old')).state, 'queued')
  assert.equal((await currency('old')).games[0].state, 'idle')
  const { g } = await one(
    `select rl_catalog_create('{"nameKo":"신작","nameEn":"New","slug":"new"}','{}','{}',true) g`,
  )
  assert.equal((await state(g)).state, 'queued')
  assert.equal((await currency(g)).games.find((x) => x.id === g).state, 'queued')
  await db.query("update rl.server_jobs set due=now()+interval '1 week' where game_id<>$1", [g])
  await db.exec('select rl.catalog_dispatch()')
  const job = await one("select * from net.queue where body->>'op'='server'")
  assert.deepEqual(job.body.game, { nameKo: '신작', nameEn: 'New', slug: 'new' })
  const otherJob = await one("select * from net.queue where body->>'op'='currency'")
  assert.equal(otherJob.body.game.slug, 'new')
  const candidates = ['아시아', 'Asia', 'Global', '일본', '테스트'].map((nameKo) => ({
    nameKo,
    kind: 'wiki',
    source: 'https://example.org/wiki',
  }))
  candidates.push({ ...candidates[0], nameKo: '악성', source: 'javascript:alert()' })
  async function reply(id, body) {
    await db.query('insert into net._http_response(id,status_code,content) values ($1,200,$2)', [
      id,
      JSON.stringify(body),
    ])
    await db.query('update rl.server_jobs set due=now() where game_id=$1', [g])
    await db.exec("select rl.inventory_tick('server')")
  }
  await reply(job.id, { candidates })
  let s = await server(g)
  assert.equal(s.candidates.length, 3)
  assert.equal(s.rows.length, 1)
  const placeholder = s.rows[0].id
  await db.query('insert into "Listing" values($1,$2,$3)', ['history', g, placeholder])
  s = await server(g)
  const item = s.candidates.find((x) => x.nameKo === '아시아')
  const approval = { candidate: item, ...item, hideDefault: true, version: s.version }
  s = await server(g, 'approve', approval)
  await assert.rejects(server(g, 'approve', approval), /목록이/)
  assert.equal(s.rows.find((x) => x.id === placeholder).isActive, false)
  const id = s.rows.find((x) => x.isActive).id
  assert.equal((await one('select * from "Listing"')).serverId, placeholder)
  await db.exec('update "Listing" set "serverId"="serverId"')
  await assert.rejects(
    db.query('insert into "Listing" values($1,$2,$3)', ['blocked', g, placeholder]),
    /서버/,
  )
  await assert.rejects(server(g, 'toggle', { id, version: s.version }), /하나 이상/)
  await assert.rejects(server(g, 'save', { nameKo: 'Asia', version: s.version }), /이미 등록/)
  await assert.rejects(server(g, 'save', { nameKo: '<button>', version: s.version }), /이름/)
  await assert.rejects(server(g, 'order', { ids: [id, id], version: s.version }), /순서/)
  s = await server(g, 'order', { ids: [id, placeholder], version: s.version })
  assert.equal(s.rows[0].id, id)
  const skip = s.candidates.find((x) => x.nameKo === '일본')
  s = await server(g, 'ignore', { key: skip.key, candidate: skip, version: s.version })
  assert.equal(s.candidates.length, 1)
  const summary = (await one('select rl_inventory_summary() as result')).result[g]
  assert.equal(summary.servers, 1)
  assert.equal(summary.serverPending, 1)
  async function start() {
    await server(g, 'retry')
    await db.exec("select rl.inventory_tick('server')")
    return (await one('select request_id from rl.server_jobs where game_id=$1', [g])).request_id
  }
  await reply(await start(), { candidates: [{ ...candidates[2], kind: 'edition' }] })
  assert.equal((await server(g)).candidates[0].kind, 'wiki')
  await reply(await start(), { error: 'failed', issue: 'unavailable' })
  assert.equal((await state(g)).issue, 'unavailable')
  assert.equal((await state(g)).state, 'failed')
  assert.equal((await state(g)).pending, 1)
  await reply(await start(), { candidates })
  assert.equal((await state(g)).pending, 1)
  assert.equal((await state(g)).issue, null)
  const stale = await start()
  await db.query('update "Game" set slug=$1 where id=$2', ['updated', g])
  await reply(stale, { candidates })
  assert.equal((await state(g)).pending, 0)
  assert.equal((await state(g)).state, 'running')
  await server(g, 'retry_all')
  assert.equal((await state('other')).state, 'queued')
  assert.equal((await state('old')).state, 'queued')
  assert.equal((await state(g)).state, 'running')
  await db.exec("set role authenticated;set who.actor='guest'")
  await assert.rejects(server(g, 'retry_all'), /관리자 전용/)
  await assert.rejects(db.exec('select rl_inventory_summary()'), /관리자 전용/)
})
