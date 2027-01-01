import { test } from 'node:test'
import assert from 'node:assert/strict'
import { collect, feed } from '../catalog.mjs'
import { plan } from '../plan.mjs'
import { findPages, parseRoster } from '../roster-web.mjs'
import { sourceFetch } from '../edge/net-edge.mjs'

const game = { slug: 'test-star', nameKo: '별의 여행', nameEn: 'Test Star', kind: 'character' }
const home = 'https://star.nexon.com/'
const cards =
  '<title>별의 여행 | 캐릭터</title>' +
  ['가을', '겨울', '봄이']
    .map(
      (name, i) =>
        '<article class="character"><img data-src="/art/' +
        i +
        '.webp"><div class="name">' +
        name +
        '</div></article>',
    )
    .join('')
test('discover the official Korean roster via navigation, probe wikis and guide, pin exact URL', async () => {
  const visits = []
  async function readText(url) {
    visits.push(url)
    if (url.endsWith('games.json'))
      return JSON.stringify({ games: [{ name: game.nameKo, iconUrl: home + 'logo' }] })
    if (url === home)
      return '<title>별의 여행</title><nav><a href="https://attacker.invalid/characters">영웅</a><a href="/cast">캐릭터</a></nav>'
    if (url === home + 'cast') return cards
    throw Error('HTTP 404')
  }
  const preview = await collect(game, [], [], true, { readText })
  assert.equal(preview.source, home + 'cast')
  assert.equal(preview.discovered, true)
  assert.equal(preview.rows.length, 3)
  assert.equal(preview.rows[1].imageUrl, home + 'art/1.webp')
  assert.equal(preview.evidence.filter((x) => x.status === 'HTTP 404').length, 3)
  assert.ok(!visits.some((u) => u.includes('attacker')))
  visits.length = 0
  assert.deepEqual((await collect(game, [], [preview.source], false, { readText })).rows, preview.rows)
  assert.deepEqual(visits, [home + 'cast'])
})
test('the store can supply the official page when no calendar exists', async () => {
  const pages = await findPages({ ...game, slug: 'steam-42' }, async (url) => {
    if (url.includes('/api/appdetails'))
      return JSON.stringify({ 42: { data: { name: game.nameKo, website: home + 'cast' } } })
    if (url === home + 'cast') return cards
    throw Error('HTTP 404')
  })
  assert.equal(pages[0].rows.length, 3)
})
test('wiki and guide markup, inactive scripts, bad hosts, duplicates, non-playable and unrelated assets', async () => {
  const html = `<title>Test Star Characters</title>
  <a href="/wiki/루미"><img alt="루미" data-src="https://static.wikia.nocookie.net/s/lumi.png"></a>
  <img alt="로그인" src="/login.png">
  <div class="character"><img alt="중복" src="/same"><img alt="중복2" src="/same"></div>
  <div class="character npc"><img alt="악당" src="/npc.png"></div>
  <div class="character"><img alt="외부" src="https://nexon.com.example.org/a"></div>
  <script>throw Error()</script><script type="application/json">{"props":{"characters":[{"nameKo":"가람","portrait":"/a.png"},{"nameKo":"가짜","image":"/npc","playable":false}]}}</script>`
  for (const origin of [
    'https://test-star.fandom.com',
    'https://teststar.wiki.gg',
    'https://www.prydwen.gg',
  ]) {
    const url = origin + '/wiki/Characters'
    const { rows } = parseRoster(html, url, game)
    assert.deepEqual(rows.map((r) => r.nameKo).sort(), ['가람', '루미'])
    assert.equal(parseRoster(html, url, { nameKo: '다른게임' }).rows.length, 0)
  }
  await assert.rejects(sourceFetch('https://nexon.com.example.org/characters'), /허용되지/)
  await assert.rejects(sourceFetch('https://127.0.0.1/'), /공개 HTTPS/)
  const url = 'https://raw.githubusercontent.com/owner/db/HEAD/data/characters.json'
  assert.equal(
    feed([{ name: '가람', portrait: '/img/a.png' }], url)[0].imageUrl,
    'https://raw.githubusercontent.com/owner/db/HEAD/img/a.png',
  )
  assert.throws(() => feed([{ name: '가람', portrait: '/../img/a.png' }], url))
})
const azur = { slug: 'game-random', nameKo: '아주르 프로밀리아', kind: 'character' }
const readSources = async (url) => {
  if (url.includes('noire113-dev'))
    return JSON.stringify([
      { code: '101001', name: '유나', portrait: '/assets/characters/101001.webp' },
      { code: '101002', name: '겨울' },
    ])
  if (url.includes('Gomdolski')) return JSON.stringify({ chars: { 101001: '유나', 101002: '여름' } })
  if (url.includes('workingyuanyuan'))
    return JSON.stringify([
      { id: '101003', slug: 'next', release_date: '2029年xx月xx日' },
      { id: '101001', slug: 'yuna' },
    ])
  throw Error('HTTP 503')
}
test('Promilia joins by code regardless of row order, withholds disagreements and missing Korean names', async () => {
  const p = await collect(azur, [], [], true, { readText: readSources })
  const r = await plan({ game: azur, existing: [], ...p, read: async () => Buffer.from('ok') })
  assert.deepEqual(
    r.changes.map((x) => x.name),
    ['유나'],
  )
  assert.deepEqual(r.held.map((x) => x.reason).sort(), ['한국어 이름 미확인', '출처별 이름 불일치'].sort())
  const fallback = await collect({ ...azur, slug: 'azur-promilia' }, [], [], true, {
    readText: (url) => (url.includes('noire113-dev') ? Promise.reject(Error()) : readSources(url)),
  })
  assert.match(fallback.rows.find((x) => x.sourceId === '101001').imageUrl, /art\/characters\/yuna.webp$/)
})
test('audit switches a broken primary to verified wiki art, preserving healthy and manually uploaded images', async () => {
  const p = await collect(azur, [], [], true, { readText: readSources })
  const row = p.rows[0]
  const read = async (u) => {
    if (u === row.imageBackup) return Buffer.from('ok')
    throw Error('missing')
  }
  const audit = async (imageUrl) =>
    plan({
      game: azur,
      existing: [{ id: 'one', nameKo: '유나', metadata: { catalogId: row.sourceId }, imageUrl }],
      ...p,
      read,
      audit: true,
    })
  assert.equal((await audit(row.imageUrl)).changes[0].fields.imageUrl, row.imageBackup)
  assert.equal((await audit(row.imageBackup)).changes.length, 0)
  assert.equal((await audit('https://test.invalid/storage/admin/manual.webp')).changes.length, 0)
})

test('Silver Palace: recognize the radar title and merge playable IDs, not costumes or duplicate titles', async () => {
  const game = { nameKo: '실버 팰리스', nameEn: 'Silver Palace', slug: 'silverpalace', kind: 'character' }
  const names = ['雾宁', '海基', '法索', '别名', '未知']
  const release = names.map((name, i) => ({ id: String(i + 1001), name, rarity: 5 }))
  const guide = [
    { id: '1001', name: { ko: '탐정' }, rarity: 5 },
    { id: '1003', name: { ko: '퍼소', en: 'Firtho', 'zh-CN': '法索' }, rarity: 5 },
    { id: '1004', name: { ko: '알프', 'zh-CN': '阿芙' }, rarity: 5 },
  ]
  const index = {
    stats: {
      characters: Object.fromEntries(release.slice(0, 4).map((c) => [c.id, { character_id: Number(c.id) }])),
    },
  }
  const readText = async (url) =>
    JSON.stringify(url.includes('release-roster') ? release : url.includes('records/') ? guide : index)
  const p = await collect(game, [], [], true, { readText })
  assert.equal(p.source, 'silverpalace')
  assert.deepEqual(
    p.rows.slice(0, 3).map((c) => c.nameKo),
    ['무닌', '후긴', '퍼소'],
  )
  assert.match(p.rows[1].imageUrl, /icon_character_head_1002.webp$/)
  assert.match(p.rows[2].imageBackup, /T_Character_Bust_1003.webp$/)
  assert.equal(p.rows[3].review, '출처별 캐릭터 정보 불일치')
  assert.equal(p.rows[4].review, '플레이 가능 여부 미확인')
  assert.deepEqual(
    (
      await collect({ ...game, nameKo: '실버팰리스', nameEn: '', slug: 'game-1' }, [], [], false, {
        readText,
      })
    ).rows,
    p.rows,
  )
  const manual = await collect(game, [], ['https://example.org/characters.json'], true, {
    readText: async () => JSON.stringify([{ name: { ko: '유나', en: 'Yuna' }, image: '/hero.png' }]),
  })
  assert.equal(manual.rows[0].nameKo, '유나')
  assert.equal(manual.rows[0].nameEn, 'Yuna')
  await assert.rejects(
    collect(game, [], [], true, {
      readText: async () => {
        throw Error()
      },
    }),
    /실버 팰리스 .*조회 실패/,
  )
})

test('Stella Sora handles either spelling and a generated slug through preview and scheduled sync', async () => {
  const character = (Id) => ({
    Id,
    Visible: true,
    Available: true,
    Name: 'Character.' + Id + '.1',
    Grade: 2,
    DefaultSkinId: Id * 100 + 1,
  })
  const tables = {
    'KR/bin/Character.json': {
      103: character(103),
      107: character(107),
      108: character(108),
      109: { ...character(109), DefaultSkinId: 10301 },
      110: character(110),
      998: { ...character(998), Visible: false },
      999: { ...character(999), Available: false },
    },
    'KR/language/ko_KR/Character.json': {
      'Character.103.1': '코하쿠',
      'Character.107.1': '틸리아',
      'Character.108.1': '카시미라',
      'Character.109.1': '테스트',
      'Character.110.1': '피렌',
    },
    'KR/bin/Gacha.json': {
      1: { StartTime: '2099-01-01T00:00:00Z', ATypeUpPkg: 2 },
      2: { StartTime: '2025-10-20T04:00:00+08:00', BTypePkg: 1 },
    },
    'KR/bin/GachaPkg.json': [
      { PkgId: 2, GoodsId: 103, Weight: 100 },
      { PkgId: 1, GoodsId: 103, Weight: 100 },
      { PkgId: 2, GoodsId: 107, Weight: 100 },
      { PkgId: 1, GoodsId: 108, Weight: 0 },
      { PkgId: 1, GoodsId: 109, Weight: 100 },
    ].reduce((out, row, i) => ({ ...out, [i]: row }), {}),
  }
  const readText = async (url) => JSON.stringify(tables[url.split('/HEAD/')[1]])
  const g = { slug: 'game-6vih8c', kind: 'character', nameKo: '스텔라소라', nameEn: '스텔라소라' }
  const preview = await collect(g, [], [], true, { readText })
  assert.deepEqual(
    await collect({ ...g, nameKo: '스텔라 소라', nameEn: '' }, [], [], false, { readText }),
    preview,
  )
  assert.equal(preview.rows.length, 5)
  const p = await plan({ game: g, existing: [], ...preview, read: async () => Buffer.from('ok') })
  assert.deepEqual(
    p.changes.map((x) => x.name),
    ['코하쿠'],
  )
  assert.match(p.changes[0].fields.imageUrl, /head_10301_L.webp$/)
  assert.deepEqual(Object.fromEntries(p.held.map((x) => [x.name, x.reason])), {
    틸리아: '출시 예정',
    카시미라: '모집 일정 미확인',
    테스트: '캐릭터와 초상 번호 불일치',
    피렌: '모집 일정 미확인',
  })
  await assert.rejects(collect(g, [], [], true, { readText: async () => '{}' }), /대조 실패/)
})

test('generic Korean-only roster search resolves spacing and keeps the approved English page usable', async () => {
  const g = { slug: 'game-12', nameKo: '별의여행', nameEn: '별의여행', kind: 'character' }
  const url = 'https://test-star.fandom.com/ko/wiki/캐릭터'
  const readText = async (u) => {
    if (u.endsWith('/lib/games.ts'))
      return JSON.stringify([{ id: 'star', name: { ko: '별의 여행', en: 'Test Star' } }], null, 2)
    if (u === url) return cards.replace('별의 여행', 'Test Star')
    throw Error('HTTP 404')
  }
  const first = await collect(g, [], [], true, { readText })
  assert.equal(first.source, url)
  assert.equal(first.rows.length, 3)
  assert.deepEqual((await collect(g, [], [first.source], false, { readText })).rows, first.rows)
  assert.equal(g.nameKo, '별의여행')
})
