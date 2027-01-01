import { normalize, korean, readPage, readText, evidence } from './roster-web.mjs'
const raw = 'https://raw.githubusercontent.com/'
const db = raw + 'noire113-dev/Azur-Promilia-kibo-database/HEAD/'
const wiki = raw + 'workingyuanyuan/azur-promilia-wiki/HEAD/'
const helper = raw + 'Gomdolski/azur-promilia-helper/HEAD/'
export const isPromilia = (game) =>
  [game.nameKo, game.nameEn, game.slug].some((v) =>
    ['아주르프로밀리아', 'azurpromilia'].includes(normalize(v)),
  )
const valid = (id) => /^1\d{5}$/.test(id)
async function records(label, url, convert, read) {
  try {
    const rows = convert(JSON.parse(await read(url))).filter((c) => valid(c?.code))
    if (!rows.length || rows.length > 1000) throw Error()
    return { label, url, rows, status: '확인' }
  } catch {
    return { label, url, rows: [], status: '접속 또는 분석 실패' }
  }
}
export async function promilia(read = readText) {
  const game = { nameEn: 'Azur Promilia', nameKo: '아주르 프로밀리아' }
  const [catalog, guide, encyclopedia, official, site] = await Promise.all([
    records('한국어 도감', db + 'catalog/characters.json', (data) => data, read),
    records(
      '한국어 공략',
      helper + 'build/names_ko.json',
      (data) => Object.entries(data.chars).map(([code, name]) => ({ code, name })),
      read,
    ),
    records(
      '위키',
      wiki + 'records/characters.json',
      (data) => data.map((c) => ({ ...c, code: c.id })),
      read,
    ),
    readPage({ label: '공식 홈페이지', url: 'https://azurpromilia.nexon.com/', home: true }, game, read),
    readPage({ label: '공략 사이트', url: 'https://promi.gg/characters/' }, game, read),
  ])
  // Slugs differ between sites, including six launch characters. Only join by game code.
  const groups = new Map()
  for (const page of [catalog, guide, encyclopedia]) {
    for (const item of page.rows) {
      const key = String(item.code)
      if (!groups.has(key)) groups.set(key, new Map())
      const entries = groups.get(key)
      entries.set(page, entries.has(page) ? false : item)
    }
  }
  const pagesByName = new Map([site, official].flatMap((p) => p.rows.map((r) => [normalize(r.nameKo), r])))
  const rows = []
  for (const [code, entries] of groups) {
    const c = entries.get(catalog),
      w = entries.get(encyclopedia),
      g = entries.get(guide)
    const nameKo = c?.name || g?.name
    const pageMatch = pagesByName.get(normalize(nameKo))
    const date = w?.release_date?.match?.(/^(\d{4})年(\d{1,2})月(\d{1,2})日$/)
    const releasedAt = date && [date[1], date[2].padStart(2, '0'), date[3].padStart(2, '0')].join('-')
    const dbImage = c?.portrait === '/assets/characters/' + code + '.webp' ? db + c.portrait.slice(1) : null
    const wikiImage = /^[a-z0-9-]{1,80}$/.test(w?.slug || '')
      ? wiki + 'public/art/characters/' + w.slug + '.webp'
      : null
    const images = [dbImage, wikiImage, pageMatch?.imageUrl].filter(Boolean)
    let review
    if ([...entries.values()].includes(false)) review = '원본 코드 중복'
    else if (!korean(nameKo)) review = '한국어 이름 미확인'
    else if (c && g && normalize(c.name) !== normalize(g.name)) review = '출처별 이름 불일치'
    else if (
      c?.playable === false ||
      c?.released === false ||
      w?.playable === false ||
      (w?.release_date && !date)
    )
      review = '출시 예정'
    else if (!(c && g) && !pageMatch && !w) review = '교차 확인 대기'
    rows.push({
      sourceId: code,
      nameKo: korean(nameKo) ? nameKo : undefined,
      nameEn: korean(nameKo) ? undefined : w?.slug || code,
      imageUrl: images[0],
      imageBackup: images[1],
      tier: c?.stars ?? w?.rarity?.match?.(/^\d+/)?.[0],
      releasedAt,
      review,
    })
  }
  if (!rows.some((r) => !r.review && r.imageUrl))
    throw Error('아주르 프로밀리아 출처 대조 실패 · 한국어 이름과 초상을 확인할 수 없어요')
  return { rows, source: 'azurpromilia', evidence: evidence([official, encyclopedia, guide, site, catalog]) }
}
