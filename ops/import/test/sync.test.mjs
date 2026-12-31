import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './db.mjs'
import { claim, processJob } from '../worker.mjs'
import { plan } from '../plan.mjs'
import { cookiePage, feed } from '../catalog.mjs'
import { publicUrl } from '../net.mjs'
import { calendar, steam, mobile, scan } from '../radar.mjs'
const imageUrl = 'https://example.org/hero.png'
const row = { nameKo: '루미', tier: 'S', slug: 'lumi', imageUrl }
const read = async () => Buffer.from('test')
const game = { slug: 'test' }
test('URL validation and unreleased entries', () => {
  for (const bad of [
    'file:///a',
    'https://localhost',
    'https://127.1',
    'https://[::1]',
    'https://x:y@test.org',
    'http://test.org',
  ])
    assert.throws(() => publicUrl(bad))
  const rows = feed([{ ko: '유나', icon: '/yun.png' }, { released: false }], imageUrl)
  assert.equal(rows[0].imageUrl, 'https://example.org/yun.png')
  assert.equal(rows.length, 1)
  assert.equal(
    cookiePage({
      title: 'White Lily Cookie',
      pageid: 1,
      revisions: [{ slots: { main: { content: 'Korean: 세인트릴리 쿠키\n| rarity = Ancient\n' } } }],
    }).tier,
    '에인션트',
  )
})
test('duplicate / empty / shrink / missing image / incomplete / future', async () => {
  const run = (rows, existing = []) => plan({ game, existing, rows, source: 'test', read })
  assert.equal((await run([row, row])).changes.length, 0)
  await assert.rejects(run([]))
  await assert.rejects(run([row], Array(20).fill(row)))
  for (const c of [{ imageUrl: null }, { nameKo: '<img>' }, { nameKo: 'English' }, { releasedAt: '2999-01-01' }])
    assert.equal((await run([{ ...row, ...c }])).held.length, 1)
  assert.equal((await run([row], [{ ...row, id: 1, nameKo: '다른 이름' }])).changes.length, 0)
  const results = await run(
    Array.from({ length: 70 }, (_, i) => ({ nameKo: '영웅' + i, imageUrl: i === 66 ? null : imageUrl })),
  )
  assert.equal(results.changes.length, 69)
})
test('same Limbus title under different sinners', async () => {
  const p = await plan({
    game: { slug: 'limbus' },
    rows: ['이상', '파우스트'].map((tier) => ({ nameKo: '수감자', tier, imageUrl })),
    existing: [],
    read,
  })
  assert.equal(p.changes.length, 2)
})
test('Postgres registration, approval, idempotence, audit, rollback, alerts and radar', async (t) => {
  const db = await fixture()
  t.after(() => db.close())
  const query = async (sql, ...args) => (await db.query(sql, args)).rows
  const single = async (sql, ...args) => (await query(sql, ...args))[0]
  const info = { nameKo: '별빛', nameEn: 'Star', slug: 'star' }
  const create = () => single("select rl_catalog_create($1,'{}','{}',true) as id", info)
  await db.exec("set role authenticated; set who.actor='stranger'")
  await assert.rejects(create(), /관리자/)
  await db.exec("set who.actor='admin'")
  const { id } = await create()
  await db.exec('reset role')
  assert.equal((await single('select * from "Server"')).nameKo, '통합')
  assert.equal((await single('select * from "Game"')).isActive, false)
  const request = (action, token = '') =>
    query("select rl_catalog_request($1,$2,'{}','character',$3)", id, action, token)
  const state = () => single('select * from "CharacterSync"')
  const chars = () => query('select * from "Character"')
  const messages = []
  const opts = {
    read,
    collect: async () => ({ rows: [row], source: 'test' }),
    store: async () => imageUrl,
    notify: async (_, m) => messages.push(m),
  }
  const run = async (custom = {}) => processJob(db, await claim(db), { ...opts, ...custom })
  await assert.rejects(request('resume'))
  const before = await claim(db)
  assert.equal(await claim(db), undefined)
  await request('pause')
  assert.equal(await processJob(db, before, opts), 'cancelled')
  await request('preview')
  assert.equal(await run(), 'ok')
  assert.equal((await chars()).length, 0)
  await assert.rejects(request('apply', 'stale'))
  await request('apply', (await state()).result.token)
  assert.equal(await run({ collect: async () => ({ source: 'test', rows: [{ ...row, tier: 'A' }] }) }), 'ok')
  assert.equal((await state()).result.refreshed, true)
  assert.equal((await state()).result.mode, 'preview')
  assert.equal((await state()).enabled, false)
  assert.equal((await chars()).length, 0)
  await request('preview')
  await run()
  await request('apply', (await state()).result.token)
  assert.equal(await run(), 'ok')
  assert.equal((await chars()).length, 1)
  assert.equal((await state()).enabled, true)
  await query("select rl_catalog_request($1,'preview',array['https://example.org/broken'])", id)
  assert.equal(
    await run({
      collect: async () => {
        throw Error('연결 실패')
      },
    }),
    'failed',
  )
  await assert.rejects(request('audit'))
  await request('resume')
  assert.deepEqual((await state()).sources, [])
  assert.equal(await run(), 'ok')
  assert.equal((await chars()).length, 1)
  await request('sync')
  assert.equal(await run(), 'ok')
  assert.equal((await state()).result.added.length, 0)
  await db.exec(`update "Character" set "imageUrl"='https://example.org/bad'`)
  await request('audit')
  await run({
    read: async (url) => {
      if (url.endsWith('bad')) throw Error()
      return read()
    },
  })
  assert.equal((await chars())[0].imageUrl, imageUrl)
  await db.exec(`alter table "Character" add constraint reject_bad check ("nameKo"<>'하늘')`)
  await request('sync')
  assert.equal(
    await run({
      collect: async () => ({
        source: 'test',
        rows: [row, { nameKo: '가람', imageUrl }, { nameKo: '하늘', imageUrl }],
      }),
    }),
    'failed',
  )
  assert.equal((await chars()).length, 1)
  await request('sync')
  await run()
  messages.length = 0
  for (let i = 0; i < 3; i++) {
    await db.exec('update "CharacterSync" set due=now()')
    await run({
      collect: async () => {
        throw Error('source unavailable')
      },
    })
  }
  assert.deepEqual(messages, ['동기화 실패'])
  await request('sync')
  await run()
  assert.equal(messages[1], null)
  const date = '2026-12-31'
  const feeds = {
    cal: async () =>
      calendar({
        games: ['별빛', '신작'].map((name) => ({
          name,
          entries: [{ type: 'version', title: '출시', version: '1.0', start: date }],
        })),
      }),
    steam: async () =>
      steam(
        {
          results_html:
            '<a class="search_result_row" data-ds-appid="123"><div class="platform_img win"></div><div class="title">신작</div><div class="search_released">2026년 12월 31일</div></a>',
        },
        false,
      ),
    apple: async () =>
      mobile({
        results: [
          {
            genreIds: ['6014'],
            trackName: '신작',
            description: '미소녀 RPG',
            releaseDate: date,
            trackViewUrl: imageUrl,
          },
        ],
      }),
  }
  await scan(db, feeds, Date.parse(date), null)
  const results = await query('select * from "GameRadar"')
  assert.equal(results.length, 1)
  assert.deepEqual(results[0].item.platforms, ['PC', '모바일'])
  await db.exec("set role authenticated;set who.actor='stranger'")
  assert.equal((await query('select * from "GameRadar"')).length, 0)
  assert.equal((await query('select * from "CharacterSync"')).length, 0)
})

import { encodePortrait } from '../plan.mjs'
import sharp from 'sharp'
import { extractCharacters } from '../games/umamusume.mjs'
import { combatant } from '../games/czn.mjs'
import { identities } from '../games/limbus.mjs'
test('validate actual image bytes and resize without stretching', async () => {
  const input = await sharp({ create: { width: 1600, height: 800, channels: 3, background: 'red' } })
    .png()
    .toBuffer()
  const out = await sharp(await encodePortrait(input)).metadata()
  assert.deepEqual([out.format, out.width, out.height], ['webp', 800, 400])
  await assert.rejects(encodePortrait(Buffer.from('not an image')))
})
test('adapter fixtures and remote data parsing', () => {
  assert.equal(extractCharacters("const characterData=[{name:'우마',eng:'Uma'}]")[0].name, '우마')
  assert.throws(() => extractCharacters('const characterData=[{name:getName()}]'))
  assert.equal(identities('window.LIMBUS_IDENTITIES = [{"name":"제목","character":"로쟈"}];')[0].tier, '로디온')
  assert.equal(
    combatant('1001', { slug: 'test' }, '---\ntitle: "Sample"\naliases:\n  - "샘플"\n---').nameKo,
    '샘플',
  )
})

test('release transitions only reopen visible candidates once, registered titles stay out of alerts', async (t) => {
  const db = await fixture()
  t.after(() => db.close())
  const events = []
  const fetchBefore = globalThis.fetch
  t.after(() => {
    globalThis.fetch = fetchBefore
  })
  globalThis.fetch = async (url, req) => {
    assert.equal(url, 'https://example.org/mock')
    events.push(JSON.parse(req.body).content)
    return { ok: true }
  }
  const feed = async (day) => {
    await db.exec('update "RadarStatus" set due=now()')
    await scan(
      db,
      {
        test: async () =>
          ['별빛', '햇빛', '달빛'].map((nameKo) => ({
            nameKo,
            date: '2026-12-15',
            url: 'https://example.org',
            platforms: ['PC'],
          })),
      },
      Date.parse(day),
      'https://example.org/mock',
    )
  }
  await feed('2026-12-14')
  assert.equal(events.length, 1)
  await db.exec(`update "GameRadar" set hidden=key='햇빛', seen=key<>'달빛',notified=key<>'달빛';
    insert into "Game"(id,"nameKo") values('registered','달빛')`)
  await feed('2026-12-15')
  assert.match(events[1], /출시.*별빛/)
  assert.doesNotMatch(events[1], /햇빛|달빛/)
  await feed('2026-12-16')
  assert.equal(events.length, 2)
  const { rows } = await db.query('select key,seen from "GameRadar" where not hidden and not seen')
  assert.ok(rows.some((r) => r.key === '별빛'))
})
