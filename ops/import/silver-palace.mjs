import { korean, normalize, readText } from './roster-web.mjs'

const github = 'https://raw.githubusercontent.com/'
const data = github + 'mc-ctrl/SilverPalaceWiki/HEAD/'
const guides = github + 'workingyuanyuan/silver-palace-wiki/HEAD/'
const sources = [
  ['출시 명단', github + 'AmicBeam/silver_palace_lab/HEAD/packages/engine/src/data/release-roster.json'],
  ['한국어 도감', guides + 'records/characters.json'],
  ['플레이 가능 캐릭터', data + 'WikiOutput/character_actions/index.json'],
]
// The site groups both detectives as one and uses Cinderella's title. These three
// character names come from WikiOutput/characters.json (names.ko and names.en).
// Match the original name as well as the ID before using a localized exception.
const localized = new Map([
  ['1001', ['雾宁', '무닌', 'Munin']],
  ['1002', ['海基', '후긴', 'Hugin']],
  ['1501', ['厄什栗', '애슐리', 'Ashley']],
])
export function isSilverPalace(game) {
  return [game.nameKo, game.nameEn, game.slug].some((s) =>
    ['실버팰리스', '실버펠리스', 'silverpalace'].includes(normalize(s)),
  )
}
export async function silverPalace(read = readText) {
  const [release, ko, index] = await Promise.all(
    sources.map(async ([label, url]) => {
      try {
        return JSON.parse(await read(url))
      } catch {
        throw Error('실버 팰리스 ' + label + ' 조회 실패')
      }
    }),
  )
  const playable = index?.stats?.characters
  if (!Array.isArray(release) || !release.length || !Array.isArray(ko) || !ko.length || !playable)
    throw Error('실버 팰리스 명단 형식 변경')
  const names = new Map()
  for (const item of ko) {
    const id = String(item.id)
    names.set(id, names.has(id) ? false : item)
  }
  const rows = release.map((item) => {
    const id = String(item.id)
    const entry = names.get(id)
    const alias = localized.get(id)
    const nameKo = alias?.[1] ?? entry?.name?.ko
    const nameEn = alias?.[2] ?? entry?.name?.en
    let review
    if (!/^\d{4,8}$/.test(id) || String(playable[id]?.character_id) !== id) review = '플레이 가능 여부 미확인'
    else if (entry === false) review = '도감 코드 중복'
    else if (!korean(nameKo)) review = '한국어 이름 미확인'
    else if ((alias?.[0] ?? entry?.name?.['zh-CN']) !== item.name || (entry && entry.rarity !== item.rarity))
      review = '출처별 캐릭터 정보 불일치'
    return {
      sourceId: id,
      nameKo,
      nameEn: nameEn || id,
      tier: item.rarity,
      review,
      imageUrl: data + 'wiki/public/icons/Character/CharacterHead/icon_character_head_' + id + '.webp',
      imageBackup: data + 'wiki/public/icons/Character/CharacterBust/T_Character_Bust_' + id + '.webp',
    }
  })
  if (!rows.some((c) => !c.review)) throw Error('실버 팰리스 출시 명단과 한국어 도감 대조 실패')
  const counts = [release.length, ko.length, Object.keys(playable).length]
  return {
    rows,
    source: 'silverpalace',
    evidence: sources.map(([label, url], i) => ({ label, url, count: counts[i], status: '확인' })),
  }
}
