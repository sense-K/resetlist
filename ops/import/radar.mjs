import { parseFragment } from 'parse5'
import { raw, publicUrl, retry } from './net.mjs'

const DAY = 86400000
const clean = (v) =>
  String(v || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9가-힣]/g, '')
const link = (v) => {
  try {
    return publicUrl(v)
  } catch {
    return null
  }
}
export function calendar(data) {
  return data.games.flatMap((g) => {
    const start = g.entries.find((x) => x.type === 'version' && x.version === '1.0' && /출시/.test(x.title))
    if (!start) return []
    const platforms = ['PC', '모바일'].filter((p) => start.subtitle?.includes(p))
    return [
      {
        nameKo: g.name,
        nameEn: g.nameEn,
        slug: g.id,
        date: start.start,
        platforms,
        source: '서브컬처 일정표',
        tentative: !!start.tentative,
        icon: g.iconUrl,
        url: start.link || 'https://github.com/sysilion/subculture-timeline/blob/HEAD/data/games.json',
      },
    ]
  })
}
export function mobile(data) {
  return data.results
    .filter(
      (x) =>
        x.genreIds?.includes('6014') &&
        /서브[컬칼]처|서브컬쳐|미소녀|수집형|애니메이션|2차원|anime|gacha/i.test(
          x.trackName + ' ' + x.description,
        ),
    )
    .map((x) => ({
      nameKo: x.trackName,
      date: x.releaseDate?.slice(0, 10),
      platforms: ['모바일'],
      source: '한국 App Store',
      icon: x.artworkUrl100,
      url: x.trackViewUrl,
    }))
}
export function steam(data, upcoming) {
  const attr = (node, key) => node.attrs?.find((a) => a.name === key)?.value || ''
  const has = (node, key) => attr(node, 'class').split(/\s+/).includes(key)
  function descendants(root) {
    const nodes = [root]
    for (const n of nodes) if (n.childNodes) nodes.push(...n.childNodes)
    return nodes
  }
  if (typeof data.results_html !== 'string') throw Error('Steam 목록 형식 변경')
  return descendants(parseFragment(data.results_html))
    .filter((n) => n.tagName === 'a' && has(n, 'search_result_row'))
    .flatMap((el) => {
      const id = attr(el, 'data-ds-appid')
      const nodes = descendants(el)
      if (!/^\d+$/.test(id) || !nodes.some((n) => has(n, 'platform_img') && has(n, 'win'))) return []
      const text = (key) =>
        descendants(nodes.find((n) => has(n, key)) || {})
          .map((n) => n.value || '')
          .join('')
          .trim()
      const label = text('search_released')
      const m = label.match(/(20\d\d)\D+(\d{1,2})\D+(\d{1,2})/)
      const date = m ? [m[1], m[2].padStart(2, '0'), m[3].padStart(2, '0')].join('-') : null
      return [
        {
          nameKo: text('title'),
          date,
          platforms: ['PC'],
          source: 'Steam 애니메이션 태그',
          tentative: upcoming || !date,
          url: 'https://store.steampowered.com/app/' + id + '/',
        },
      ]
    })
}
async function json(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(18000) })
  if (!r.ok) throw Error('HTTP ' + r.status)
  return r.json()
}
export const sources = {
  '서브컬처 일정표': async () => calendar(await raw('sysilion/subculture-timeline/HEAD/data/games.json')),
  ...Object.fromEntries(
    ['서브컬처', '수집형 RPG', '미소녀'].map((term) => [
      'App Store ' + term,
      async () =>
        mobile(
          await json(
            'https://itunes.apple.com/search?media=software&entity=software&country=kr&limit=100&term=' +
              encodeURIComponent(term),
          ),
        ),
    ]),
  ),
  ...Object.fromEntries(
    ['popularcoming', 'newreleases'].map((filter) => [
      'Steam ' + filter,
      async () =>
        steam(
          await json(
            'https://store.steampowered.com/search/results/?' +
              new URLSearchParams({
                tags: 4085,
                category1: 998,
                filter,
                l: 'koreana',
                cc: 'KR',
                infinite: 1,
                count: 50,
                start: 0,
              }),
          ),
          filter === 'popularcoming',
        ),
    ]),
  ),
}
export function candidates(items, games, now = Date.now()) {
  const known = new Set(games.flatMap((g) => [clean(g.nameKo), clean(g.nameEn)]).filter(Boolean))
  const found = new Map()
  const today = new Date(now + 9 * 3600000).toISOString().slice(0, 10)
  for (const item of items) {
    const key = clean(item.nameKo)
    if (!key || key.length > 120 || known.has(key) || known.has(clean(item.nameEn)) || !link(item.url)) continue
    const age = (Date.parse(today) - Date.parse(item.date)) / DAY
    if (item.date && (!Number.isFinite(age) || age > 60 || age < -120)) continue
    if (!item.date && !item.tentative) continue
    const released = !!item.date && !item.tentative && item.date <= today
    const prev = found.get(key)
    if (prev) {
      prev.platforms = [...new Set([...prev.platforms, ...item.platforms])]
      if (released && !prev.released)
        Object.assign(prev, { released, date: item.date, tentative: false, url: item.url, source: item.source })
      if (!prev.icon) prev.icon = link(item.icon)
      continue
    }
    found.set(key, { ...item, released, icon: link(item.icon) })
  }
  return found
}
export async function scan(db, feeds = sources, now = Date.now(), webhook = process.env.CATALOG_DISCORD_WEBHOOK) {
  const claim = await db.query(
    `update "RadarStatus" set due=now()+interval '10 minutes' where due<=now() returning id`,
  )
  if (!claim.rows.length) return
  const errors = []
  const data = await Promise.all(
    Object.entries(feeds).map(async ([name, fn]) => {
      try {
        const rows = await retry(fn)
        if (!rows.length) errors.push(name)
        return rows
      } catch {
        errors.push(name)
        return []
      }
    }),
  )
  const games = (await db.query('select "nameKo","nameEn" from "Game"')).rows
  const current = candidates(data.flat(), games, now)
  for (const [key, item] of current) {
    await db.query(
      `insert into "GameRadar"(key,item) values($1,$2)
      on conflict(key) do update set
        item=case when "GameRadar".item->>'released'='true' and excluded.item->>'released'='false'
          then "GameRadar".item else excluded.item end,
        seen=case when "GameRadar".item->>'released'='false' and excluded.item->>'released'='true'
          and not "GameRadar".hidden then false else "GameRadar".seen end,
        notified=case when "GameRadar".item->>'released'='false' and excluded.item->>'released'='true'
          and not "GameRadar".hidden then false else "GameRadar".notified end`,
      [key, item],
    )
  }
  await db.query(
    `update "RadarStatus" set checked=now(),errors=$1,
    due=now()+case when $2 then interval '2 hours' else interval '12 hours' end where id=1`,
    [errors, errors.length === data.length],
  )
  if (!webhook || !current.size) return
  const { rows } = await db.query(
    `select key,item from "GameRadar" where not notified and not hidden and not seen and key=any($1::text[]) order by first_seen desc limit 15`,
    [[...current.keys()]],
  )
  if (!rows.length) return
  const content =
    '[리세리스트] 신작 후보 · 관리자에서 확인하세요\n' +
    rows
      .map(
        (r) =>
          (r.item.released ? '[출시] ' : '[예정·확인 필요] ') +
          String(r.item.nameKo).slice(0, 70) +
          ' · ' +
          (r.item.date || '일정 미정'),
      )
      .join('\n')
  const res = await fetch(webhook, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(8000),
    body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
  })
  if (res.ok)
    await db.query('update "GameRadar" set notified=true where key=any($1::text[])', [rows.map((r) => r.key)])
}
