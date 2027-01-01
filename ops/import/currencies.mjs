import { inventoryReader, inventoryIdentity, sharedRewards } from './inventory-sources.mjs'
import { isStellaSora } from './stella-sora.mjs'
import { isPromilia } from './promilia.mjs'
import { isSilverPalace } from './silver-palace.mjs'
import { download, pool, publicUrl } from './net.mjs'
import { attr, korean, label, matchedPage, normalize, pageSources, resolveImage } from './roster-web.mjs'
import { rosterHost } from './web-origins.mjs'

// Only fixed item IDs with known conversions get a suggested rate. Never infer
// a pull cost from store prices, bundle quantities or promotional rewards.
const raw = 'https://raw.githubusercontent.com/'
const star = raw + 'Mar-7th/StarRailRes/HEAD/'
const ark = raw + 'Kengxxiao/ArknightsGameData_YoStar/HEAD/ko_KR/gamedata/excel/item_table.json'
const genshin = raw + 'theBowja/genshin-db/HEAD/src/data/Korean/materials/'
const promiliaGuide = raw + 'Gomdolski/azur-promilia-helper/HEAD/build/guide.json'
const silverWiki = raw + 'mc-ctrl/SilverPalaceWiki/HEAD/'
const silverItems = silverWiki + 'WikiOutput/items.json'
const readSource = async (url, limit = 1600000) =>
  (await download(url, limit, 3, url === silverItems)).toString('utf8')

// Currency rows precede the character/material tables. Read only complete
// records in a bounded prefix, even when the server ignores the Range header.
function silverCurrencies(text) {
  const start = text.match(/"items"\s*:\s*\[/)
  if (!start) return []
  const prefix = text.slice(start.index + start[0].length)
  const rows = []
  let depth = 0,
    quoted = false,
    begin = 0
  for (let i = 0; i < prefix.length && rows.length < 24; i++) {
    const c = prefix[i]
    if (quoted && c === '\\') {
      i++
      continue
    }
    if (c === '"') quoted = !quoted
    if (quoted) continue
    if (c === ']' && !depth) break
    if (c === '{' && depth++ === 0) begin = i
    if (c === '}' && --depth === 0) rows.push(JSON.parse(prefix.slice(begin, i + 1)))
  }
  return rows.filter((x) => [770001, 770002].includes(x.id) && x.type?.names?.en === 'Currency')
}
const feeds = {
  starrail: [
    {
      url: star + 'index_min/kr/items.json',
      items: [
        [1, 160],
        [101, 1],
        [102, 1],
      ],
      image: (x) => star + x.icon,
    },
  ],
  arknights: [
    {
      url: ark,
      items: [
        [4002, null],
        [4003, 600],
        [7003, 1],
      ],
      image: (x) => raw + 'yuanyan3060/ArknightsGameResource/HEAD/item/' + x.iconId + '.png',
    },
  ],
  genshin: ['primogem', 'intertwinedfate', 'acquaintfate'].map((file, i) => ({
    url: genshin + file + '.json',
    items: [[[201, 223, 224][i], i ? 1 : 160]],
    image: (x) => 'https://enka.network/ui/UI_ItemIcon_' + x.id + '.png',
  })),
}
const ticket = /(?:뽑기권|소환권|모집권|허가증|티켓|모집 쿠폰|탐색권|초대권)$/
const currency =
  /(?:보석|다이아|크리스탈|쥬얼|주얼|젬|루비|원석|성옥|석영|청휘석|월광석|수정|하늘석|휘석|스타더스트|별의 소리|폴리크롬|합성옥|순오리지늄)$/
const reject = /패키지|한정팩|세트|월정액|패스|보너스|첫 구매|할인|충전|구매|무료 지급|확률|\d+연|\d+회/
// Keep promotional bundles out. Only a typed ticket record may include a draw count.
const excluded = (name, kind) =>
  reject.test(name) &&
  !(
    kind === 'ticket' &&
    /^(?:1회 모집 티켓|10회 모집 티켓|1회 뽑기권|추출 10회 티켓|헤드헌팅 10회 허가증)$/.test(name)
  )
function fromPage(html, item, game, add) {
  const { nodes, matched } = matchedPage(html, { ...game, nameEn: item.english || game.nameEn })
  if (!matched) return null
  const links = new Set()
  function propose(value, img, kind) {
    if (typeof value !== 'string') return
    let name = value.trim()
    if (excluded(name, kind)) return
    const amount = /(?:\s*[x×X]?\s*[\d,]+\s*개?\s*)$/
    const sized = amount.test(name) || /^[\d,]+개\s+/.test(name)
    name = name
      .replace(amount, '')
      .replace(/^[\d,]+개\s+/, '')
      .trim()
    const marked = /^(유료|무료|무상|유상)\s*/.test(name) || /[(](유료|무료|무상|유상)[)]$/.test(name)
    const unitName = name.replace(/\s*[(](유료|무료|무상|유상)[)]$/, '')
    if (!kind && !ticket.test(name) && !((sized || img || marked) && currency.test(unitName))) return
    if (!kind && marked) kind = /유료|유상/.test(name) ? 'paid' : 'free'
    if (name.length > 16 && !['currency', 'ticket'].includes(kind)) return
    let imageUrl
    try {
      const url = resolveImage(img, item.url)
      if (url && rosterHost(new URL(url).hostname)) imageUrl = url
    } catch {}
    add(name, imageUrl, item.url, null, ticket.test(name) ? 'ticket' : kind)
  }
  function structured(data, depth = 0) {
    if (!data || typeof data !== 'object' || depth > 8) return
    for (const [key, value] of Object.entries(data)) {
      if (
        /^(currencies|paidCurrencies|freeCurrencies|tickets|drawTickets)$/i.test(key) &&
        Array.isArray(value)
      ) {
        const kind = /ticket/i.test(key)
          ? 'ticket'
          : /^paid/i.test(key)
            ? 'paid'
            : /^free/i.test(key)
              ? 'free'
              : 'currency'
        for (const x of value.slice(0, 50)) propose(x?.nameKo || x?.name || x, x?.imageUrl || x?.icon, kind)
      } else structured(value, depth + 1)
    }
  }
  for (const n of nodes) {
    if (n.tagName === 'script' && attr(n, 'type') === 'application/json') {
      try {
        structured(JSON.parse(n.childNodes[0].value))
      } catch {}
    }
    if (attr(n, 'data-currency'))
      propose(attr(n, 'data-currency'), attr(n, 'src') || attr(n, 'data-icon'), 'currency')
    if (n.tagName === 'img') propose(attr(n, 'alt'), attr(n, 'data-src') || attr(n, 'src'))
    if (
      n.nodeName === '#text' &&
      !['script', 'style', 'title'].includes(n.parentNode?.tagName) &&
      n.value.length < 45
    )
      propose(n.value)
    if (n.tagName === 'a' && item.label !== '앱스토어') {
      try {
        const u = new URL(attr(n, 'href'), item.url)
        if (
          u.origin === new URL(item.url).origin &&
          u.pathname !== new URL(item.url).pathname &&
          /재화|뽑기|소환|currenc|gacha/i.test(u.pathname + ' ' + label(n))
        )
          links.add(publicUrl(u))
      } catch {}
    }
  }
  return [...links]
}
export async function findCurrencies(game, checkImage, fetchText = readSource) {
  const { read, counts, finish } = inventoryReader(fetchText)
  const rows = new Map()
  let reached = false
  function add(nameKo, imageUrl, source, ratePerUnit, kind = 'currency') {
    if (!korean(nameKo) || excluded(nameKo, kind) || nameKo.length > 30 || rows.size >= 12) return
    const key = normalize(nameKo)
    const old = rows.get(key)
    if (old && (old.imageUrl || !imageUrl || old.ratePerUnit)) return
    rows.set(key, {
      nameKo,
      source,
      imageUrl: imageUrl || null,
      ratePerUnit,
      kind: ratePerUnit === 1 ? 'ticket' : kind,
    })
  }
  if (isStellaSora(game)) {
    // Check the permanent recruitment pools, not expired limited-event coupons.
    const base = raw + 'Hiro420/StellaSoraData/HEAD/KR/'
    const source = base + 'language/ko_KR/Item.json'
    try {
      const [labels, types] = await Promise.all(
        [source, base + 'bin/GachaType.json'].map(async (url) => JSON.parse(await read(url))),
      )
      const coins = new Set([1, 2, 3, 4].flatMap((id) => types[id]?.CoinItem || []))
      for (const id of [2, 4, 502, 503, 602, 603]) {
        if (!coins.has(id)) continue
        const url = raw + 'AutumnVN/ssassets/HEAD/export/assets/assetbundles/icon/item/item_' + id + '.webp'
        add(labels['Item.' + id + '.1'], url, source, null, id === 2 || id === 4 ? 'currency' : 'ticket')
      }
    } catch {}
  }
  if (isPromilia(game)) {
    try {
      const guide = JSON.parse(await read(promiliaGuide))
      const gacha = guide.sections.find((x) => x.id === 'gacha')
      for (const line of gacha.items) {
        if (!line.includes('관측')) continue
        for (const match of line.matchAll(/([가-힣]{1,6}의 기억)(?=을|,|\s|$)/g))
          add(match[1], null, promiliaGuide, null, 'ticket')
      }
    } catch {}
  }
  if (isSilverPalace(game)) {
    try {
      for (const x of silverCurrencies(await read(silverItems, 131072))) {
        const image = /^\/icons\/Item_L\/icon_item_\d+\.png$/.test(x.icon)
          ? silverWiki + 'wiki/public' + x.icon.replace(/\.png$/, '.webp')
          : null
        add(x.names?.ko, image, silverItems, null)
      }
    } catch {}
  }
  const sources = Object.hasOwn(feeds, game.slug) ? feeds[game.slug] : []
  await pool(sources, async (feed) => {
    try {
      const json = JSON.parse(await read(feed.url, 2400000))
      for (const [id, rate] of feed.items) {
        const x = json.items?.[id] || json[id] || (json.id === id && json)
        if (x?.name) add(x.name, publicUrl(feed.image(x)), feed.url, rate)
      }
    } catch {}
  })
  if (!rows.size) {
    const identity = await inventoryIdentity(game, read)
    game = identity.game
    await sharedRewards(identity, read, add, counts)
  }
  if (!rows.size) {
    const choices = await pageSources(game, read, 'currency')
    if (choices[0]?.english && choices[0].english !== game.nameEn) {
      const translated = await inventoryIdentity({ ...game, nameEn: choices[0].english }, read)
      await sharedRewards(translated, read, add, counts)
    }
    await pool(
      choices,
      async (item) => {
        try {
          const links = fromPage(await read(item.url, 3200000), item, game, add)
          if (!links) {
            counts.unmatched++
            return
          }
          reached = true
          if (links.length) fromPage(await read(links[0]), { ...item, url: links[0] }, game, add)
        } catch {}
      },
      4,
    )
  }
  const result = finish('재화', rows, reached)
  result.candidates = await pool(
    result.candidates,
    async (x) => {
      if (x.imageUrl) {
        try {
          if (await checkImage(x.imageUrl)) return x
        } catch {}
      }
      return { ...x, imageUrl: null }
    },
    4,
  )
  return result
}
