import { raw } from '../net.mjs'
export const meta = {
  slug: 'endfield',
  name: '명일방주 엔드필드',
  source: 'https://github.com/rmxlinux/EndfieldData',
}

const TYPE_KO = { Physical: '물리', Fire: '열기', Cryst: '냉기', Pulse: '전기', Natural: '자연' }
const PROF_KO = { 0: '가드', 2: '디펜더', 4: '서포터', 5: '캐스터', 7: '뱅가드', 8: '스트라이커' }
const TIER = { 6: '6성', 5: '5성', 4: '4성' }

const slugify = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-+|-+$)/g, '') || null

export async function fetchCharacters() {
  const base = 'rmxlinux/EndfieldData/HEAD/TableCfg/'
  const [text, kr] = await Promise.all([
    raw(base + 'CharacterTable.json', false),
    raw(base + 'I18nTextTable_KR.json'),
  ])
  const table = JSON.parse(text.replace(/("id":\s*)(-?\d{15,})/g, '$1"$2"'))

  const rows = []
  for (const [id, c] of Object.entries(table)) {
    if (!c || c.engName === 'Endministrator') continue // 주인공(관리자) 남/여/공용 3종 제외
    const nameKo = kr[String(c.name?.id)]
    if (!nameKo) continue // 한국어 이름 없으면 미출시로 간주
    const slug = slugify(c.engName) || slugify(id.replace(/^chr_\d+_/, ''))
    rows.push({
      nameKo: String(nameKo).trim(),
      nameEn: c.engName || null,
      tier: TIER[c.rarity] || '',
      element: TYPE_KO[c.charTypeId] || null,
      weaponType: PROF_KO[c.profession] || null, // 직업을 weaponType 컬럼에 (다른 게임 규칙과 동일)
      imageUrl: `https://raw.githubusercontent.com/Thanatosoul/Endfield-Gacha-Assets/HEAD/public/images/character/${id}.png`,
      slug,
      metadata: { charId: id, department: c.department || null },
    })
  }
  return rows
}
