import { pool } from './common.mjs'

const raw = 'https://raw.githubusercontent.com/'
const community = raw + 'tomochelly/gagether-android/HEAD/web/'
const timeline = raw + 'sysilion/subculture-timeline/HEAD/data/'
const clocks = raw + 'cicerakes/Game-Time-Master/HEAD/game-data.js'
const titleKey = (s) =>
  typeof s === 'string'
    ? s
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]/gu, '')
    : ''
const shortNames = [
  ['소녀전선2', 'Girls’ Frontline 2: Exilium', '소녀전선2: 망명', 'GFL2'],
  ['브라운더스트2', 'BrownDust2'],
  ['로스트 소드', 'Lost Sword'],
  ['카오스 제로 나이트메어', 'Chaos Zero Nightmare'],
  ['세븐나이츠 리버스', 'Seven Knights Re:BIRTH'],
  ['몬길 STAR DIVE', 'MONGIL: STAR DIVE'],
  ['쿠키런킹덤', 'CookieRun Kingdom'],
  ['에픽세븐', 'Epic Seven'],
  ['니케', 'Goddess of Victory Nikke'],
  ['트릭컬 리바이브', 'Trickcal: Chibi Go'],
  ['림버스 컴퍼니', 'Limbus Company'],
]

// Reuse a directory read within a request. Keep diagnostics free of addresses,
// response bodies and user input. A missing game is different from a blocked site.
export function inventoryReader(fetchText) {
  const counts = { read: 0, failed: 0, unmatched: 0, invalid: 0 }
  const cache = new Map()
  async function read(url, limit) {
    if (!url.startsWith(raw)) return attempt(url, limit)
    const key = url + '#' + (limit || 0)
    if (!cache.has(key)) cache.set(key, attempt(url, limit))
    return cache.get(key)
  }
  async function attempt(url, limit) {
    try {
      const text = await fetchText(url, limit)
      counts.read++
      return text
    } catch (e) {
      counts.failed++
      throw e
    }
  }
  function finish(noun, rows, reached) {
    if (!rows.size && !reached) {
      const issue = counts.invalid
        ? 'format'
        : counts.unmatched
          ? 'title'
          : counts.failed
            ? 'unavailable'
            : 'missing'
      const reason = {
        format: '자료 형식 확인 필요',
        title: '페이지 게임명 불일치',
        unavailable: '출처 접속 실패',
        missing: '일치하는 게임 자료 없음',
      }[issue]
      throw Object.assign(Error(noun + ' 출처 조회 실패 · ' + reason), { diagnostics: counts, issue })
    }
    return { candidates: [...rows.values()], diagnostics: counts }
  }
  return { read, counts, finish }
}

function calendarEnglish(row) {
  const title = typeof row?.fullName === 'string' && row.fullName.match(/\(([a-zA-Z].+)\)$/)?.[1]
  return title && !/^(global|kr|jp|cn|en|asia)$/i.test(title) ? title : undefined
}
function unique(rows, names, titles) {
  const matches = rows.filter((row) => row && titles(row).some((t) => names.has(titleKey(t))))
  return matches.length === 1 ? matches[0] : null
}
// Read JSON game records only. Never import or execute third-party scripts.
function directory(text) {
  const rows = []
  for (const m of text.matchAll(/^  \{\r?\n[\s\S]*?^  \}/gm)) {
    try {
      const row = JSON.parse(m[0])
      if (
        typeof row.name?.ko === 'string' &&
        typeof row.name.en === 'string' &&
        /^[a-z0-9_-]{2,50}$/.test(row.id)
      )
        rows.push(row)
    } catch {}
  }
  return rows
}
export async function inventoryIdentity(game, read) {
  const names = new Set([game.nameKo, game.nameEn].map(titleKey).filter((x) => x.length > 1))
  const aliases = shortNames.filter((x) => x.some((t) => names.has(titleKey(t))))
  if (aliases.length > 1) throw Object.assign(Error('출처 조회 실패 · 게임명 충돌'), { issue: 'title' })
  const alias = aliases[0]
  if (alias) alias.forEach((x) => names.add(titleKey(x)))
  const files = [community + 'lib/games.ts', community + 'lib/additional-games.ts']
  const [calendar, ...lists] = await Promise.all([
    read(timeline + 'games.json')
      .then((text) => JSON.parse(text).games)
      .catch(() => []),
    ...files.map((url) =>
      read(url)
        .then((text) => directory(text).map((row) => ({ ...row, url })))
        .catch(() => []),
    ),
  ])
  const calendarGame = unique(Array.isArray(calendar) ? calendar : [], names, (g) => [
    g.name,
    g.nameKo,
    g.nameEn,
    typeof g.fullName === 'string' && g.fullName.split(' (')[0],
    calendarEnglish(g),
  ])
  const entry = unique(lists.flat(), names, (g) => [g.name.ko, g.name.en])
  const english =
    entry?.name.en || alias?.[1] || calendarGame?.nameEn || calendarEnglish(calendarGame) || game.nameEn
  if (titleKey(english).length > 1) names.add(titleKey(english))
  if (entry) names.add(titleKey(entry.name.ko))
  return {
    names,
    entry,
    calendarGame,
    game: { ...game, nameEn: english, official: entry?.official, calendarRecord: calendarGame },
  }
}

// Only read the server column of a matching game/package. The last column
// contains unsupported regions. It must never contribute a candidate.
export async function serverGuides({ names }, read, add) {
  const packages = [
    ['Lost Sword', 'com.wemadeconnect.aos.lostdgl'],
    ['Chaos Zero Nightmare', 'com.smilegate.chaoszero.stove.google'],
  ]
  const game = unique(packages, names, (x) => [x[0]])
  if (game) {
    const url = raw + 'noelfwfaw/ALGS/HEAD/docs/' + encodeURIComponent('游戏服务器适配说明.md')
    const text = await read(url)
    if (!text.includes('适配服务器')) return
    for (const line of text.split('\n')) {
      const [, title, column, ids] = line.split('|')
      if (!title?.trim().endsWith(' ' + game[0]) || !ids?.includes('`' + game[1] + '`')) continue
      for (const key of column.trim().split('、')) {
        if (key === '亚服') add('아시아', url, 'guide')
        if (key === '国际服') add('글로벌', url, 'guide')
      }
    }
  }
  if (names.has('소녀전선2')) {
    const url = raw + 'Annonimus1222/Vertebrae-GFL2-Pull-Tracker/HEAD/README.md'
    const text = await read(url)
    if (!/Frontline 2: Exilium/i.test(text)) return
    const table = text.split('Supported Servers')[1]?.split(/\n---/)[0] || ''
    const labels = new Map([
      ['Haoplay Korea', '한국'],
      ['Haoplay Japan', '일본'],
      ['Haoplay Asia', '아시아'],
      ['Haoplay International', '글로벌 (Haoplay)'],
      ['Darkwinter', '미국·유럽 (Darkwinter)'],
      ['CN Server', '중국'],
    ])
    for (const line of table.split('\n')) {
      const [, server, , status] = line.split('|')
      const label = labels.get(server?.trim())
      if (label && status?.trim() === '✅ Fully Supported') add(label, url, 'guide')
    }
  }
  if (names.has('스텔라소라') || names.has('stellasora')) {
    const url = raw + 'MedeiaBeliar/StellaSoraDownloader/HEAD/README.md'
    const text = await read(url)
    const list = text.match(/multiple StellaSora servers \(([A-Z, ]+)\)/)?.[1]
    const labels = new Map([
      ['KR', '한국'],
      ['JP', '일본'],
      ['CN', '중국'],
      ['EN', '글로벌'],
      ['TW', '대만·홍콩·마카오'],
    ])
    for (const code of list?.split(/,\s*/) || []) {
      const label = labels.get(code)
      if (label) add(label, url, 'guide')
    }
  }
  if (names.has('트릭컬리바이브')) {
    const url = raw + 'Skotle/translate-train/HEAD/parsed_texts/' + encodeURIComponent('트릭컬 리바이브.txt')
    const text = await read(url)
    if (!text.slice(0, 400).includes('트릭컬 리바이브')) return
    const support = text.match(/지원 언어\s*\|\s*([\s\S]{1,500}?)심의 등급/)?.[1] || ''
    for (const m of support.matchAll(/^(한국|글로벌|중국) 서버\s*$/gm)) add(m[1], url, 'wiki')
  }
}

// Reset clocks are evidence of a service edition only, not proof that a
// player can select that world. Never treat UTC offsets as server names.
export async function regionHints(identity, read, add) {
  const { names, entry } = identity
  if (entry?.serviceMode === 'regional' && Array.isArray(entry.regions)) {
    for (const region of entry.regions)
      if (['kr', 'jp', 'cn', 'global'].includes(region) && !Object.hasOwn(entry.regionAliases || {}, region))
        add(region, entry.url, 'edition')
  }
  const text = await read(clocks)
  for (const m of text.matchAll(
    /\{\s*game:\s*"([^"\n]{2,100})",\s*server:\s*"([^"\n]{2,40})",\s*timezone:\s*"[^"\n]+",\s*dailyReset:\s*"(?:[01]\d|2[0-3]):[0-5]\d"/g,
  )) {
    if (
      names.has(titleKey(m[1])) &&
      /^(?:global|kr|korea|jp|japan|cn|china|asia|apac|europe|eu|america[s]?|na|sea|taiwan|tw|north america|southeast asia)$/i.test(
        m[2],
      )
    )
      add(m[2], clocks, 'edition')
  }
}

const guideFeeds = [
  [
    '에픽세븐',
    'Kirep-06/E7M/HEAD/assets/locales/interface/ko_kr.json',
    (text, push) => {
      const lang = JSON.parse(text)
      for (const k of ['ArenaWeekly.Sky', 'SecretShopBook', 'SecretShopMedal'])
        push(lang['option.' + k + '.label'])
    },
  ],
  [
    '림버스 컴퍼니',
    'LocalizeLimbusCompany/LocalizeLimbusCompany/HEAD/KR/Items.json',
    (text, push) => {
      for (const x of JSON.parse(text).dataList)
        if ([3, 101, 102].includes(x.id)) push(x.name, x.id === 3 ? 'currency' : 'ticket')
    },
  ],
  [
    '세븐나이츠 리버스',
    'smallnotes/smallnotes.github.io/HEAD/_posts/2025-08-10-ec6814fc-e46f-49b1-945b-95f22483e7e9.md',
    (text, push) => {
      if (text.includes('세븐나이츠 리버스')) push(text.match(/자원\((루비),/)?.[1])
    },
  ],
  [
    '세븐나이츠 리버스',
    'ansqhd5774-Choi/akkigo-boja/HEAD/drafts/seven-knights-rebirth-codes-202610.json',
    (text, push) => {
      const article = JSON.parse(text)
      if (article.approvedForPublish === true && article.post?.title === '세븐나이츠 리버스')
        for (const m of article.post.content.matchAll(/((?:영웅|펫)(?: 위시)? (?:소환권|뽑기권))\s*\d+장/g))
          push(m[1], 'ticket')
    },
  ],
  [
    '브라운더스트2',
    'BotAn14XD/BD2-Overview/HEAD/docs/mechanics/gacha.md',
    (text, push) => {
      const line = text.split('\n').find((s) => s.startsWith('A single summon costs'))
      if (line?.includes('{{Dia}}') && line.includes('Free Dia')) push('다이아')
      if (line?.includes('{{Draw_Ticket}}')) push('1회 뽑기권', 'ticket')
    },
  ],
  [
    '카오스 제로 나이트메어',
    'emeraldsimu-arch/czn-ops-theory/HEAD/data/config.js',
    (text, push) => {
      if (/^\s*czn:\s*\{\s*currency:\s*['"]Crystals['"]\s*,/m.test(text)) push('크리스탈')
    },
  ],
  [
    '쿠키런킹덤',
    'drhot552/drhot552.github.io/HEAD/_posts/' +
      encodeURIComponent(
        '2026-04-12-쿠키런 킹덤 쿠키 티어 및 순위와 쿠폰 모음 - 무과금 공략 가이드 총정리.md',
      ),
    (text, push) => {
      if (text.includes('title: "쿠키런 킹덤')) push(text.match(/# (크리스탈)·재화 수급법/)?.[1])
    },
  ],
  [
    '로스트 소드',
    'ColdNine/coldnine.github.io/HEAD/_posts/2026-12-03-wimeideukeonegteu-roseuteu-sodeu-2junyeon-eobdeite.md',
    (text, push) => {
      if (text.includes('로스트 소드')) push(text.match(/(다이아)\s*[\d,]+개와 골드/)?.[1])
    },
  ],
]
function catalogImage(value) {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    if (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      ['raw.githubusercontent.com', 'act-upload.hoyoverse.com', 'upload-static.hoyoverse.com'].includes(
        url.hostname,
      ) &&
      /\.(webp|png|jpg|jpeg)$/i.test(url.pathname)
    )
      return url.href
  } catch {}
  return null
}
export async function sharedRewards({ names, calendarGame, entry }, read, add, counts) {
  const feeds = guideFeeds
    .filter(([key]) => names.has(titleKey(key)))
    .map(([, path, parse]) => [raw + path, parse])
  if (entry)
    feeds.push([
      community + 'content/reward-catalog.json',
      (text, push) => {
        for (const x of JSON.parse(text)) {
          if (x.gameId !== entry.id || !['gacha-currency', 'gacha-ticket'].includes(x.category)) continue
          push(x.name?.ko, x.category === 'gacha-ticket' ? 'ticket' : 'currency', catalogImage(x.icon?.image))
        }
      },
    ])
  if (calendarGame?.id)
    feeds.push([
      timeline + 'codes.json',
      (text, push) => {
        const codes = JSON.parse(text).games?.[calendarGame.id]?.codes || []
        for (const item of codes) {
          if (typeof item.reward !== 'string' || item.reward.length > 450) continue
          for (const m of item.reward.matchAll(
            /(?:^|[,·\n]|\d+개?\s)\s*(별빛 수정|약속의 나침반|휘석|청휘석|엘리프|오로베릴|폴리크롬|별의 소리|쥬얼|다이아|크리스탈|원석|성옥|루비|[가-힣]{1,6} (?:모집 티켓|소환권))\s*(?:[x×*]\s*)?[\d,]+/g,
          ))
            push(m[1], /나침반|티켓|소환권/.test(m[1]) ? 'ticket' : 'currency')
        }
      },
    ])
  await pool(
    feeds,
    async ([url, parse]) => {
      let text
      try {
        text = await read(url)
      } catch {
        return
      }
      try {
        parse(text, (name, kind = 'currency', image = null) => add(name, image, url, null, kind))
      } catch {
        counts.invalid++
      }
    },
    3,
  )
}
