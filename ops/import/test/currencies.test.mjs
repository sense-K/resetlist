import { test } from 'node:test'
import assert from 'node:assert/strict'
import { currencyFixture, fixture } from './db.mjs'
import { findCurrencies } from '../currencies.mjs'

test('currency discovery verifies game, Korean currency and ticket names, URLs and image bytes', async () => {
  const read = async (url) => {
    if (url.includes('games.json'))
      return JSON.stringify({ games: [{ name: '별나라', iconUrl: 'https://star.nexon.com/favicon.ico' }] })
    if (url.includes('itunes.apple'))
      return JSON.stringify({ results: [{ trackId: 21, trackName: '별나라', genreIds: ['6014'] }] })
    if (url.includes('apps.apple'))
      return '<title>별나라</title><span>다이아 300개</span><span>다이아(무상) 160개</span><img alt="하늘석" src="/icon.png"><span>패키지 20개</span>'
    if (url === 'https://star.nexon.com/') return '<title>별나라</title><a href="/currency">재화</a>'
    if (url === 'https://star.nexon.com/currency')
      return `<title>별나라 재화</title><img data-currency="빛의 결정" src="/gem.png"><img alt="별 소환권" src="https://bad.example.com/a.png">
   <script type="application/json">{"paidCurrencies":[{"name":"유료 별빛"}],"freeCurrencies":[{"name":"무료 별빛"}],"tickets":[{"name":"별 소환권"}]}</script>`
    return '<title>다른 게임</title><img data-currency="틀린 재화">'
  }
  const res = await findCurrencies(
    { nameKo: '별나라', nameEn: 'Starland' },
    async (url) => url === 'https://star.nexon.com/gem.png',
    read,
  )
  assert.deepEqual(
    res.candidates.map((x) => x.nameKo).sort(),
    ['빛의 결정', '별 소환권', '유료 별빛', '무료 별빛', '다이아', '다이아(무상)', '하늘석'].sort(),
  )
  assert.equal(res.candidates.find((x) => x.kind === 'ticket').imageUrl, null)
  assert.ok(res.candidates.every((x) => x.ratePerUnit === null))
  assert.ok(res.candidates.some((x) => x.imageUrl))
  await assert.rejects(
    findCurrencies(
      { nameKo: '별' },
      async () => true,
      async () => {
        throw Error()
      },
    ),
    /조회 실패/,
  )
  const star = await findCurrencies(
    { slug: 'starrail' },
    async () => false,
    async () => JSON.stringify({ 1: { name: '성옥', icon: 'item.png' } }),
  )
  assert.equal(star.candidates[0].ratePerUnit, 160)
  assert.equal(star.candidates[0].imageUrl, null)
})

test('currency queue: opt-in, preview pairing, independent review, retry, races and listing safety', async (t) => {
  const db = await fixture()
  t.after(() => db.close())
  await db.exec(`insert into "Game"(id,slug,"nameKo","imageUrl")values('a','one','기존게임','/icon');`)
  const rpc = await currencyFixture(db)
  const one = async (q) => (await db.query(q)).rows[0]
  const game = async (g) => (await rpc(g)).games.find((x) => x.id === g)
  assert.equal((await game('a')).state, 'idle')
  const draft = async (slug, auto) =>
    (
      await one(
        `select rl_catalog_create('{"slug":"${slug}","nameKo":"별빛","nameEn":"Star","imageUrl":"https://example.org/icon"}','{}','{}',${auto}) id`,
      )
    ).id
  const b = await draft('two', false)
  assert.equal((await game(b)).state, 'idle')
  const g = await draft('three', true)
  assert.equal((await game(g)).state, 'queued')
  await db.exec('select rl.catalog_dispatch()')
  assert.equal((await game(g)).state, 'running')
  const req = await one("select * from net.queue where body->>'op'='currency'")
  assert.deepEqual(req.body.game, { nameKo: '별빛', nameEn: 'Star', slug: 'three' })
  const reply = async (data) => {
    await db.query(
      'insert into net._http_response(id,status_code,content) select request_id,200,$1 from rl.currency_jobs where game_id=$2',
      [JSON.stringify(data), g],
    )
    await db.exec('update rl.currency_jobs set due=now();select rl.currency_tick()')
  }
  const candidates = ['보석', '보 석', '입장 티켓', '골드'].map((nameKo) => ({
    nameKo,
    kind: 'currency',
    source: 'https://example.org/guide',
    ratePerUnit: 160,
  }))
  candidates.push({ ...candidates[0], nameKo: '가짜', source: 'javascript:alert()' })
  await reply({ candidates })
  let s = await rpc(g)
  assert.equal(s.rows.length, 0)
  assert.equal(s.candidates.length, 3)
  const approve = (state, name) => {
    const candidate = state.candidates.find((x) => x.nameKo === name)
    return rpc(g, 'approve', { ...candidate, candidate, version: state.version })
  }
  const old = s
  s = await approve(s, '보석')
  await assert.rejects(approve(old, '보석'), /목록이/)
  const id = s.rows[0].id
  await db.query('insert into "ListingCurrency" values($1,100)', [id])
  s = await rpc(g, 'toggle', { id, version: s.version })
  assert.equal(s.rows[0].isActive, false)
  assert.equal((await one('select * from "ListingCurrency"')).amount, 100)
  await assert.rejects(rpc(g, 'save', { nameKo: '보 석', version: s.version }), /이미 등록/)
  await assert.rejects(rpc(g, 'save', { nameKo: '돈', version: s.version, ratePerUnit: -1 }), /양의 정수/)
  const skip = s.candidates.find((x) => x.nameKo === '골드')
  s = await rpc(g, 'ignore', { key: skip.key, candidate: skip, version: s.version })
  s = await approve(s, '입장 티켓')
  await assert.rejects(rpc(g, 'order', { ids: [id, id], version: s.version }), /순서/)
  s = await rpc(g, 'order', { ids: s.rows.map((x) => x.id).reverse(), version: s.version })
  assert.equal(s.rows[1].id, id)
  await rpc(g, 'retry')
  await db.exec('select rl.currency_tick()')
  await reply({ error: 'network', issue: 'unavailable' })
  assert.equal((await game(g)).state, 'failed')
  assert.equal((await game(g)).issue, 'unavailable')
  await db.exec('update rl.currency_jobs set due=now();select rl.currency_tick()')
  await reply({ candidates })
  assert.equal((await game(g)).issue, null)
  assert.equal((await game(g)).pending, 0)
  await rpc(g, 'retry')
  await db.exec('select rl.currency_tick()')
  await db.query('update "Game" set "nameKo"=$1 where id=$2', ['새 이름', g])
  assert.equal((await game(g)).state, 'queued')
  await rpc('a', 'retry')
  assert.equal((await game('a')).state, 'queued')
  await db.exec("set role authenticated;set who.actor='guest'")
  await assert.rejects(rpc(g, 'retry'), /관리자 전용/)
})

test('Korean guide and partial wiki records keep only identified currencies, never infer discounts', async () => {
  const azur = await findCurrencies(
    { nameKo: '아주르 프로밀리아' },
    async () => false,
    async () =>
      JSON.stringify({
        sections: [
          {
            id: 'gacha',
            items: [
              '운명 관측은 빛의 기억, 도약 관측은 별의 기억을 써요.',
              '도약 관측은 별의 기억 8개로 10회.',
            ],
          },
        ],
      }),
  )
  assert.deepEqual(
    azur.candidates.map((c) => [c.nameKo, c.ratePerUnit]),
    [
      ['빛의 기억', null],
      ['별의 기억', null],
    ],
  )
  const silver = await findCurrencies(
    { slug: 'silver-palace' },
    async () => true,
    async (url, limit) => {
      assert.equal(limit, 131072)
      const valid = {
        id: 770001,
        names: { ko: '현자의 돌', en: '{}' },
        type: { names: { en: 'Currency' } },
        icon: '/icons/Item_L/icon_item_770001.png',
      }
      return JSON.stringify({ items: [valid, { ...valid, id: 770002, type: {} }, { id: 3 }] }).slice(0, -4)
    },
  )
  assert.equal(silver.candidates.length, 1)
  assert.equal(silver.candidates[0].nameKo, '현자의 돌')
  assert.match(silver.candidates[0].imageUrl, /770001.webp$/)
})
