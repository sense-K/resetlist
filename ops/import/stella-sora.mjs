import { korean, normalize, readText } from './roster-web.mjs'

const root = 'https://raw.githubusercontent.com/Hiro420/StellaSoraData/HEAD/'
const portraits =
  'https://raw.githubusercontent.com/AutumnVN/ssassets/HEAD/export/assets/assetbundles/icon/head/'
const tables = [
  ['한국 캐릭터 목록', 'KR/bin/Character.json'],
  ['한국어 이름', 'KR/language/ko_KR/Character.json'],
  ['모집 일정', 'KR/bin/Gacha.json'],
  ['모집 대상', 'KR/bin/GachaPkg.json'],
]
export function isStellaSora(game) {
  return [game.nameKo, game.nameEn, game.slug].some((s) =>
    ['스텔라소라', 'stellasora'].includes(normalize(s)),
  )
}

// A visible record may be preloaded. Match the first dated recruitment pool,
// including past runs, so limited characters stay available for existing accounts.
function firstAppearance(banners, packages) {
  const first = new Map(),
    released = new Map()
  for (const banner of Object.values(banners)) {
    const date = Date.parse(banner?.StartTime)
    if (!Number.isFinite(date)) continue
    for (const [key, id] of Object.entries(banner)) {
      if (!key.endsWith('Pkg') || !Number.isSafeInteger(id) || id <= 0) continue
      first.set(id, Math.min(first.get(id) ?? Infinity, date))
    }
  }
  for (const row of Object.values(packages)) {
    const time = first.get(row?.PkgId)
    if (time === undefined || !(row.Weight > 0)) continue
    released.set(row.GoodsId, Math.min(released.get(row.GoodsId) ?? Infinity, time))
  }
  return released
}

export async function stellaSora(read = readText) {
  const data = await Promise.all(
    tables.map(async ([label, path]) => {
      let text
      try {
        text = await read(root + path)
      } catch {
        throw Error('스텔라 소라 ' + label + ' 조회 실패')
      }
      const value = JSON.parse(text)
      if (!value || typeof value !== 'object' || Array.isArray(value))
        throw Error('스텔라 소라 도감 형식 변경')
      return value
    }),
  )
  const [characters, names, banners, packages] = data
  const released = firstAppearance(banners, packages)
  const rows = []
  for (const [sourceId, c] of Object.entries(characters)) {
    if (c?.Visible !== true || c.Available !== true) continue
    const nameKo = names[c.Name]
    const date = released.get(c.Id)
    const tier = c.Grade === 1 ? 5 : c.Grade === 2 ? 4 : null
    let review
    if (
      !/^\d{3,5}$/.test(sourceId) ||
      String(c.Id) !== sourceId ||
      c.Name !== 'Character.' + sourceId + '.1' ||
      !Number.isSafeInteger(c.DefaultSkinId) ||
      Math.floor(c.DefaultSkinId / 100) !== c.Id
    )
      review = '캐릭터와 초상 번호 불일치'
    else if (!korean(nameKo)) review = '한국어 이름 미확인'
    else if (!tier) review = '등급 미확인'
    else if (date === undefined) review = '모집 일정 미확인'
    rows.push({
      sourceId,
      nameKo,
      tier,
      review,
      releasedAt: date === undefined ? undefined : new Date(date).toISOString(),
      imageUrl: portraits + 'head_' + c.DefaultSkinId + '_L.webp',
      imageBackup: portraits + 'head_' + c.DefaultSkinId + '_XXL.webp',
    })
  }
  if (!rows.some((c) => !c.review)) throw Error('스텔라 소라 모집 목록과 한국어 도감 대조 실패')
  return {
    source: 'stellasora',
    rows,
    evidence: tables.map(([label, path], i) => ({
      label,
      url: root + path,
      count: Object.keys(data[i]).length,
      status: '확인',
    })),
  }
}
