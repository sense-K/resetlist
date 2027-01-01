import { inventoryReader, inventoryIdentity, regionHints, serverGuides } from './inventory-sources.mjs'
import { pool, publicUrl } from './net.mjs'
import { attr, label, matchedPage, normalize, pageSources, readText } from './roster-web.mjs'
import { isSilverPalace } from './silver-palace.mjs'
import { isPromilia } from './promilia.mjs'

const raw = 'https://raw.githubusercontent.com/'
const hoyo = {
  genshin: { os_usa: '아메리카', os_euro: '유럽', os_asia: '아시아', os_cht: '대만·홍콩·마카오' },
  starrail: {
    prod_official_usa: '아메리카',
    prod_official_eur: '유럽',
    prod_official_asia: '아시아',
    prod_official_cht: '대만·홍콩·마카오',
  },
  zzz: { prod_gf_us: '아메리카', prod_gf_eu: '유럽', prod_gf_jp: '아시아', prod_gf_sg: '대만·홍콩·마카오' },
}
const aliases = new Map()
for (const [name, keys] of Object.entries({
  한국: ['kr', 'korea', 'south korea', '한섭'],
  일본: ['jp', 'japan', '일섭'],
  중국: ['cn', 'china'],
  글로벌: ['global'],
  아시아: ['asia'],
  '아시아·태평양': ['apac'],
  대만: ['taiwan', 'tw'],
  유럽: ['eu', 'europe'],
  아메리카: ['america', 'americas', 'north america', 'na', '북미'],
  '대만·홍콩·마카오': ['tw hk mo', 'tw hk macao', 'hmt', 'tw hk mc'],
  동남아시아: ['southeast asia', 'sea', '동남아'],
}))
  for (const k of [name, ...keys]) aliases.set(normalize(k), name)

const validName = /^[a-zA-Z가-힣0-9][a-zA-Z가-힣0-9· (),_.:/-]{0,39}$/
const invalid =
  /^(none|all|unknown|default|undefined|null|통합|전체|선택|서버|공지|서버명|이름|점검|추천|상태|region|name|status|server|servers|world|worlds|server name|server list)$/i
const blocked =
  /선택|테스트|예정|임시|점검|종료|폐쇄|통합 안내|사전|오픈|공지|보상|베타|test|closed|maintenance|choose|select|beta|coming soon|preview|https?:|localhost/i
function candidateName(value) {
  if (typeof value !== 'string' || blocked.test(value)) return
  const s = value
    .normalize('NFKC')
    .trim()
    .replace(/\s*(?:서버|server)$/i, '')
    .trim()
  if (!validName.test(s) || invalid.test(s) || /^\d+$/.test(s)) return
  return aliases.get(normalize(s)) || s
}

// Never execute scripts or interpret a country/language picker as a game server list.
function fromPage(html, game, page, add) {
  const { nodes, matched } = matchedPage(html, { nameKo: game.nameKo, nameEn: page.english || game.nameEn })
  if (!matched) return null
  const kind = page.home ? 'official' : page.label === '위키' ? 'wiki' : 'guide'
  const push = (v) => add(v, page.url, kind)
  function walk(data, level = 0) {
    if (!data || typeof data !== 'object' || level > 8) return
    for (const [key, v] of Object.entries(data)) {
      if (/^(?:game)?(?:server|world)(?:s|_?list)$/i.test(key) && Array.isArray(v)) {
        for (const x of v.slice(0, 100)) {
          if (
            x?.active === false ||
            x?.isActive === false ||
            x?.isTest ||
            /closed|test|beta|upcoming|종료|예정/i.test(x?.status)
          )
            continue
          push(typeof x === 'string' ? x : x?.nameKo || x?.serverName || x?.worldName || x?.name)
        }
      } else if (!Array.isArray(v)) walk(v, level + 1)
    }
  }
  let next
  for (const n of nodes) {
    if (n.tagName === 'script' && attr(n, 'type') === 'application/json') {
      try {
        walk(JSON.parse(n.childNodes[0].value))
      } catch {}
    }
    if (attr(n, 'data-server-name')) push(attr(n, 'data-server-name'))
    if (n.tagName === 'option' && !n.attrs.some((a) => a.name === 'disabled')) {
      const sel = n.parentNode
      if (
        sel.tagName === 'select' &&
        /server|world|서버|월드/i.test(['id', 'name', 'aria-label'].map((k) => attr(sel, k)).join(' '))
      )
        push(label(n))
    }
    if (n.tagName === 'tr') {
      const cells = n.childNodes.filter((x) => ['th', 'td'].includes(x.tagName))
      if (!cells.length) continue
      const parent = n.parentNode
      const table = parent.tagName === 'table' ? parent : parent.parentNode
      const headings = table.childNodes.find((x) => x.tagName === 'thead') || parent
      const first = headings.childNodes.find((x) => x.tagName === 'tr')
      const col = first?.childNodes
        .filter((x) => ['th', 'td'].includes(x.tagName))
        .findIndex((x) => /^(서버명|서버 이름|서버|월드명|server( name)?|world name)$/i.test(label(x)))
      if (col >= 0 && first !== n && cells[col] && !blocked.test(label(n))) push(label(cells[col]))
    }
    if (['p', 'li', 'div'].includes(n.tagName) && n.childNodes.length <= 8) {
      const line = label(n)
      const m = line.match(
        /^(?:서버(?: 목록| 리스트)?|월드 목록|(?:game )?servers?|server list)\s*[:：]\s*(.{2,100})$/i,
      )
      if (m && !blocked.test(m[1])) {
        const parts = m[1].replace(/TW,\s*HK,\s*MO/gi, 'TW HK MO').split(/[,|、]|\s+\/\s+/)
        if (parts.every((x) => candidateName(x))) parts.forEach(push)
      }
    }
    if (!next && n.tagName === 'a') {
      try {
        const u = new URL(attr(n, 'href'), page.url),
          base = new URL(page.url)
        if (
          u.origin === base.origin &&
          u.pathname !== base.pathname &&
          /서버|월드 목록|servers?|world list/i.test(label(n) + ' ' + u.pathname)
        )
          next = publicUrl(u)
      } catch {}
    }
  }
  return { next }
}

// The fixed feeds expose explicit server codes or release editions. Editions
// require separate confirmation in the UI and are never auto-published.
async function known(game, read, add) {
  const slug = game.slug
  async function source(path, run) {
    const url = raw + path
    run(await read(url, 3000000), (name, kind = 'data') => add(name, url, kind))
  }
  if (Object.hasOwn(hoyo, slug)) {
    await source('thesadru/genshin.py/HEAD/genshin/utility/uid.py', (text, push) => {
      const block =
        text.match(new RegExp(slug.toUpperCase() + '_SERVER_RANGE:[^\\n]*= \\{([^}]+)\\}'))?.[1] || ''
      for (const [code, name] of Object.entries(hoyo[slug])) if (block.includes('"' + code + '":')) push(name)
    })
  } else if (slug === 'wuwa') {
    await source('the-nightwielder/WuWa-Tracker/HEAD/README.md', (text, push) => {
      const list = text.match(/countdowns for ([a-z ,]+) servers/i)?.[1]
      if (list)
        for (const name of list.split(/,\s*(?:and )?/i)) if (aliases.has(normalize(name))) push(name, 'guide')
    })
  } else if (slug === 'epicseven') {
    await source('CloudeaSoft/e7-rta-history/HEAD/data/analysis.json', (text, push) => {
      const names = { kor: '한국', asia: '아시아', jpn: '일본', eu: '유럽', global: '글로벌' }
      for (const m of text.matchAll(/"(?:player|opponent)_world"\s*:\s*"world_([a-z]+)"/g))
        if (Object.hasOwn(names, m[1])) push(names[m[1]])
    })
  } else if (slug === 'arknights') {
    await source('MaaAssistantArknights/MaaAssistantArknights/HEAD/resource/config.json', (text, push) => {
      const packages = JSON.parse(text).packageName
      for (const [code, name] of Object.entries({
        YoStarEN: '글로벌',
        YoStarJP: '일본',
        YoStarKR: '한국',
        Official: '중국',
        txwy: '대만',
      }))
        if (/arknights/i.test(packages?.[code])) push(name, 'edition')
    })
  } else if (slug === 'bluearchive') {
    await source('SchaleDB/SchaleDB/HEAD/data/config.json', (text, push) => {
      for (const r of JSON.parse(text).Regions) if (aliases.has(normalize(r.Name))) push(r.Name, 'edition')
    })
  } else if (slug === 'endfield' || slug === 'leehwan' || isSilverPalace(game)) {
    await source('GenshinErebus/GachaDeadlines/HEAD/script.js', (text, push) => {
      const [key, title] =
        slug === 'endfield'
          ? ['arknights', 'Arknights Endfield']
          : slug === 'leehwan'
            ? ['nte', 'Neverness To Everness']
            : ['silver', 'Silver Palace']
      const entries = text.match(/const serverResets\s*=\s*\{([\s\S]*?)\n\}/)?.[1]
      const keys = entries?.match(new RegExp('\\b' + key + ':\\s*\\{([^}]+)'))?.[1]
      if (!keys || !text.includes('name: "' + title + '"')) return
      if (keys.includes('asia:')) push('아시아', 'edition')
      if (key === 'arknights') {
        if (
          keys.includes('na:') &&
          keys.includes('eu:') &&
          /Endfield EU (?:und|&) NA share Server/i.test(text)
        )
          push('아메리카·유럽', 'guide')
      } else {
        if (keys.includes('na:')) push('아메리카', 'edition')
        if (keys.includes('eu:')) push('유럽', 'edition')
      }
    })
  } else if (slug === 'cookie-run') {
    await source('nutthawootp/streamlit.crk/HEAD/README.md', (text, push) => {
      if (/Cookie Run: Kingdom \(Dark Cacao Server\)/i.test(text)) push('다크카카오', 'guide')
    })
  } else if (slug === 'nikke') {
    await source('JohnRoaclayn/nikke-alliance-bot-legal/HEAD/README.md', (text, push) => {
      if (!text.includes('NIKKE Multi-Server')) return
      const regions = text.match(/Unions across \*\*([A-Za-z ,]+)\*\*/)?.[1]
      for (const region of regions?.split(/,\s*(?:and )?/) || [])
        if (aliases.has(normalize(region))) push(region, 'guide')
    })
  } else if (slug === 'umamusume') {
    await source('umahyj0424-source/uma-future-reset/HEAD/README.md', (text, push) => {
      if (/Korean-server calendar/.test(text)) push('한국', 'guide')
      if (/Existing JP plans/.test(text)) push('일본', 'edition')
    })
  } else if (isPromilia(game)) {
    await source('Gomdolski/azur-promilia-helper/HEAD/build/events.json', (text, push) => {
      const region = JSON.parse(text)._note?.match(/^(한국|일본|글로벌) 서버 기준/)?.[1]
      if (region) push(region, 'guide')
    })
  }
}
export async function findServers(game, fetchText = readText) {
  const { read, counts, finish } = inventoryReader(fetchText)
  const rows = new Map()
  let reached = false
  function add(name, source, kind) {
    const nameKo = candidateName(name)
    if (!nameKo || rows.size >= 64) return
    const key = normalize(nameKo)
    const prior = rows.get(key)
    if (!prior || kind === 'official' || prior.kind === 'edition') rows.set(key, { nameKo, source, kind })
  }
  try {
    await known(game, read, add)
  } catch {}
  let identity
  if (!rows.size) {
    identity = await inventoryIdentity(game, read)
    game = identity.game
  }
  if (!rows.size || [...rows.values()].some((x) => ['edition', 'guide'].includes(x.kind))) {
    const choices = await pageSources(game, read, 'server')
    if (identity && choices[0]?.english && choices[0].english !== game.nameEn)
      identity = await inventoryIdentity({ ...game, nameEn: choices[0].english }, read)
    if (game.slug === 'cookie-run')
      choices.unshift({
        label: '위키',
        url: 'https://cookierunkingdom.fandom.com/wiki/Servers',
        english: 'Cookie Run Kingdom',
      })
    await pool(
      choices,
      async (page) => {
        try {
          const found = fromPage(await read(page.url), game, page, add)
          if (!found) {
            counts.unmatched++
            return
          }
          reached = true
          if (found.next) fromPage(await read(found.next), game, { ...page, url: found.next }, add)
        } catch {}
      },
      4,
    )
  }
  if (!rows.size && identity) {
    try {
      await serverGuides(identity, read, add)
    } catch {}
    if (!rows.size)
      try {
        await regionHints(identity, read, add)
      } catch {}
  }
  return finish('서버', rows, reached)
}
