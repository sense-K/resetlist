import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findServers } from '../servers.mjs'
import { findCurrencies } from '../currencies.mjs'

const game = { slug: 'new-300', nameKo: '별나라', nameEn: '별나라' }
const fakeRead = (paths) => async (url) => {
  for (const [suffix, text] of Object.entries(paths)) {
    if (url.endsWith(suffix)) return typeof text === 'string' ? text : JSON.stringify(text)
  }
  throw Error('HTTP 403')
}
const clock = (game, region) =>
  `{ game: "${game}", server: "${region}", timezone: "Etc/UTC", dailyReset: "00:00" }`
const entry = { name: { ko: '별나라', en: 'Star: Land' }, id: 'newstar' }
const sourceList = (entries) => 'export const games: Game[]=' + JSON.stringify(entries, null, 2) + ';'

test('Korean-only game joins the public directory by exact name and reads only its gacha rewards', async () => {
  const read = fakeRead({
    '/lib/games.ts': sourceList([entry, { id: 'sequel', name: { ko: '별나라2', en: 'Star Land II' } }]),
    '/content/reward-catalog.json': [
      {
        gameId: entry.id,
        category: 'gacha-currency',
        name: { ko: '별의 보석' },
        icon: { image: 'https://untrusted.test/icon.png' },
      },
      { gameId: entry.id, category: 'gacha-ticket', name: { ko: '10회 모집 티켓' } },
      { gameId: entry.id, category: 'gacha-ticket', name: { ko: '10회 모집 티켓 패키지' } },
      { gameId: entry.id, category: 'gacha-ticket', name: { ko: '10회 모집 티켓 5개 구매' } },
      { gameId: entry.id, category: 'event', name: { ko: '금화' } },
      { gameId: 'sequel', category: 'gacha-ticket', name: { ko: '다른 게임 티켓' } },
    ],
    '/game-data.js': [
      clock('Star Land', 'Global'),
      clock('Star Land II', 'Korea'),
      clock('Star Land', 'Test'),
    ].join(','),
  })
  const { candidates } = await findCurrencies(game, async () => assert.fail('unexpected image request'), read)
  assert.deepEqual(
    candidates.map((c) => c.nameKo),
    ['별의 보석', '10회 모집 티켓'],
  )
  assert.ok(candidates.every((c) => !c.imageUrl && !c.ratePerUnit))
  const servers = await findServers(game, read)
  assert.deepEqual(
    servers.candidates.map((c) => [c.nameKo, c.kind]),
    [['글로벌', 'edition']],
  )
})

test('duplicate title and executable content cannot supply a directory match', async () => {
  const read = fakeRead({
    '/lib/games.ts': sourceList([entry, { ...entry, id: 'different' }]) + ';throw new Error()',
    '/content/reward-catalog.json': [{ gameId: entry.id, category: 'gacha-ticket', name: { ko: '소환권' } }],
  })
  await assert.rejects(
    findCurrencies(game, async () => false, read),
    /조회 실패/,
  )
})
test('localized App Store titles must refer to the same app, not just a similar name', async () => {
  const check = async (bundleId) =>
    findServers(
      game,
      fakeRead({
        ['term=' + encodeURIComponent(game.nameKo)]: {
          results: [{ trackName: game.nameKo, genreIds: [6014], trackId: 27, bundleId: 'com.game.star' }],
        },
        'lookup?country=us&id=27': { results: [{ trackName: 'Star Land', trackId: 27, bundleId }] },
        '/game-data.js': clock('Star Land', 'Asia'),
      }),
    )
  assert.equal((await check('com.game.star')).candidates[0].nameKo, '아시아')
  await assert.rejects(check('com.another.game'), /조회 실패/)
})
test('server documentation is scoped to the exact app, excludes unsupported regions and takes precedence over reset clocks', async () => {
  const g = { slug: 'new-13', nameKo: '로스트 소드' }
  const read = fakeRead({
    [encodeURIComponent('游戏服务器适配说明.md')]:
      '| 游戏 | 适配服务器 | id | 其他 |\n| 失落之剑 Lost Sword | 亚服 | `com.wemadeconnect.aos.lostdgl` | 国际服 |\n| 失落之剑 Lost Sword | 国际服 | `com.other` | — |',
    '/game-data.js': clock('Lost Sword', 'Europe'),
  })
  const { candidates } = await findServers(g, read)
  assert.deepEqual(
    candidates.map((c) => [c.nameKo, c.kind]),
    [['아시아', 'guide']],
  )
})
test('a direct server selector beats a regional hint and a failed website does not discard calendar rewards', async () => {
  const read = fakeRead({
    '/games.json': {
      games: [
        { id: 'abc', name: '별나라', fullName: '별나라 (Star Land)', iconUrl: 'https://star.nexon.com/x' },
      ],
    },
    '/codes.json': {
      games: {
        abc: { codes: [{ reward: '휘석200, 골드 3개, 크리스탈 패키지' }] },
        other: { codes: [{ reward: '루비 300' }] },
      },
    },
    'https://star.nexon.com/': '<title>별나라</title><span data-server-name="은하"></span>',
    '/game-data.js': clock('Star Land', 'Asia'),
  })
  assert.deepEqual(
    (await findServers(game, read)).candidates.map((c) => [c.nameKo, c.kind]),
    [['은하', 'official']],
  )
  assert.deepEqual(
    (await findCurrencies(game, null, read)).candidates.map((c) => c.nameKo),
    ['휘석'],
  )
})
test('distinguishes access failures, mismatched titles and an empty matched source', async () => {
  const star = { ...game, nameEn: 'Star Land' }
  await assert.rejects(
    findServers(star, fakeRead({})),
    (err) => err.issue === 'unavailable' && err.diagnostics.failed > 0,
  )
  await assert.rejects(
    findServers(star, fakeRead({ '/wiki/Servers': '<title>Other</title>' })),
    (err) => err.issue === 'title',
  )
  const r = await findServers(star, fakeRead({ '/wiki/Servers': '<title>Star Land</title>' }))
  assert.deepEqual(r.candidates, [])
})

test('Korean game aliases resolve to documented servers and the matching recruitment currencies', async () => {
  const gf = { slug: 'game-new', nameKo: '소녀전선 2' }
  const st = { slug: 'game-st', nameKo: '스텔라소라' }
  const read = fakeRead({
    '/Vertebrae-GFL2-Pull-Tracker/HEAD/README.md':
      "Girl's Frontline 2: Exilium\n## Supported Servers\n| Haoplay Korea | Korea | ✅ Fully Supported |\n| CN Server | China | not supported |",
    '/StellaSoraDownloader/HEAD/README.md': 'multiple StellaSora servers (KR, EN, JP, XX)',
    '/lib/games.ts': sourceList([
      { id: 'gfl2', name: { ko: '소녀전선2: 망명', en: 'Girls’ Frontline 2: Exilium' } },
    ]),
    '/content/reward-catalog.json': [
      { gameId: 'gfl2', category: 'gacha-ticket', name: { ko: '액세스 권한' } },
    ],
    '/ko_KR/Item.json': { 'Item.502.1': '하늘 티켓', 'Item.514.1': '기원 한정 티켓' },
    '/GachaType.json': { 1: { CoinItem: [502, 514] } },
  })
  assert.deepEqual(
    (await findServers(gf, read)).candidates.map((x) => x.nameKo),
    ['한국'],
  )
  assert.deepEqual(
    (await findServers(st, read)).candidates.map((x) => x.nameKo),
    ['한국', '글로벌', '일본'],
  )
  assert.deepEqual(
    (await findCurrencies(gf, async () => false, read)).candidates.map((x) => x.nameKo),
    ['액세스 권한'],
  )
  const items = (await findCurrencies(st, async () => true, read)).candidates
  assert.equal(items.length, 1)
  assert.match(items[0].imageUrl, /item_502.webp$/)
})
