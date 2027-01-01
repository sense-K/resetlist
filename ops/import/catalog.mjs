import { raw, pool, download, publicUrl, retry } from './net.mjs'

const gh = 'https://raw.githubusercontent.com/'
const adapters = [
  'genshin',
  'starrail',
  'zzz',
  'wuwa',
  'epicseven',
  'bluearchive',
  'arknights',
  'endfield',
  'umamusume',
  'umamusume-support',
  'limbus',
  'czn',
]
const grade = {
  Common: '커먼',
  Rare: '레어',
  Epic: '에픽',
  'Super Epic': '슈퍼에픽',
  Legendary: '레전더리',
  Ancient: '에인션트',
  Beast: '비스트',
  Dragon: '드래곤',
  Witch: '위치',
}
const safePath = (s) => encodeURIComponent(s)
const extra = {
  async nikke() {
    const list = await raw('JamesSleep/nikke-tier/HEAD/data/characters/index.json')
    return list.map((c) => ({
      nameKo: c.name,
      sourceId: c.id,
      metadata: { rarity: c.rare, corporation: c.corporation },
      imageUrl:
        gh +
        'Mi2O-nikke/Nikke-db/HEAD/public/assets/images/sprite/si_c' +
        String(c.resource_id).padStart(3, '0') +
        '_00_s.png',
    }))
  },
  async trickcal() {
    const repo = 'mediate1082/trickcal-guide/HEAD/'
    const data = await raw(repo + 'apostle/apostles.json')
    return data.apostles.map((c) => ({
      snapshot: data['생성일'],
      nameKo: c.name,
      slug: c.slug,
      tier: c.star + '성',
      element: c.personality,
      weaponType: c.role,
      imageUrl: gh + repo + 'assets/images/' + safePath(c.name) + '.webp',
      metadata: { credit: data.url },
    }))
  },
  async sevenknightsre() {
    const repo = 'quartzbae/sena-guild-guide/HEAD/'
    const list = await raw(repo + 'src/data/heroes.json')
    return list.map((c) => ({
      nameKo: c.name,
      sourceId: c.id,
      tier: c.grade,
      weaponType: c.position,
      imageUrl: gh + repo + 'public/heroes/' + safePath(c.id.replace(/[ &]/g, '_')) + '.card.webp',
    }))
  },
  async stardive() {
    const repo = 'SouthSilverG/MonGilPartyManagers/HEAD/'
    const text = await raw(repo + 'data.js', false)
    return [
      ...text.matchAll(
        /\{\s*id:\s*"(char_[\w-]+)",\s*name:\s*"([^"]+)",\s*image:\s*"(assets\/characters\/[^"]+)"/g,
      ),
    ].map(([, sourceId, nameKo, file]) => ({ sourceId, nameKo, imageUrl: gh + repo + file }))
  },
  async leehwan({ detail } = {}) {
    const repo = 'j-webhub/nte/HEAD/dist/'
    const index = await raw(repo + 'data/characters/index.json')
    return (
      await pool(index.releasedCharacterIds, async (slug) => {
        const load = () => raw(repo + 'data/characters/' + safePath(slug) + '.json')
          const { roster: c } = detail ? await detail(slug, load) : await load()
        return (
          c.released && {
            snapshot: index.rosterMetadata?.snapshotDate,
            nameKo: c.names.ko,
            nameEn: c.names.en,
            slug,
            tier: c.rarity,
            imageUrl: gh + repo + 'img/character/' + safePath(c.portraitFile),
          }
        )
      })
    ).filter(Boolean)
  },
  'cookie-run': cookies,
}
export const supported = [...adapters, ...Object.keys(extra)]

export function cookiePage(p) {
  const text = p.revisions?.[0]?.slots?.main?.content || ''
  const name = text.match(
    /(?:Korean(?: name)?\s*[=:]\s*(?:\{\{(?:lang\|)?ko\|)?|\{\{(?:lang\|)?ko\|)([가-힣 ·:]+?쿠키)/i,
  )?.[1]
  const rarity = text.match(/\|\s*rarity\s*=\s*([a-z ]+)/i)?.[1]?.trim()
  return {
    sourceId: p.pageid,
    nameEn: p.title,
    nameKo: name,
    tier: grade[rarity],
    imageUrl: p.thumbnail?.source,
    review: !name || !grade[rarity] ? '한국어 이름 또는 등급 확인' : null,
  }
}
async function cookies() {
  for (const method of ['categorymembers', 'links']) {
    try {
      const rows = await cookieList(method)
      if (rows.filter((c) => !c.review && c.imageUrl).length >= 20) return rows
    } catch {}
  }
  throw Error('쿠키 도감 분류 또는 한국어 이름 확인 필요')
}
async function cookieList(method) {
  const list = []
  let cursor = {},
    count = 0
  do {
    const params = new URLSearchParams({
      action: 'query',
      format: 'json',
      formatversion: 2,
      generator: method,
      ...(method === 'links'
        ? { titles: 'List of Cookies', gplnamespace: 0, gpllimit: 40 }
        : { gcmtitle: 'Category:Playable Cookies', gcmtype: 'page', gcmlimit: 40 }),
      prop: 'revisions|pageimages',
      rvslots: 'main',
      rvprop: 'content',
      piprop: 'thumbnail',
      pithumbsize: 400,
      pilimit: 40,
      ...cursor,
    })
    const res = await fetch('https://cookierunkingdom.fandom.com/api.php?' + params, {
      signal: AbortSignal.timeout(25000),
    })
    if (!res.ok) throw Error('쿠키 도감 HTTP ' + res.status)
    const page = await res.json()
    list.push(
      ...(page.query?.pages || []).filter((p) => method !== 'links' || / Cookie$/.test(p.title)).map(cookiePage),
    )
    cursor = page.continue
  } while (cursor && list.length < 1000 && ++count < 30)
  return list
}

// Feed contract: a Korean playable roster. Never evaluate a remote script.
export function feed(data, url) {
  const rows = Array.isArray(data) ? data : (data?.characters ?? data?.items ?? data?.data)
  if (!Array.isArray(rows) || !rows.length || rows.length > 3000) throw Error('캐릭터 배열 1~3000건 필요')
  return rows
    .filter((c) => c && c.released !== false && c.playable !== false)
    .map((c) => {
      const img = c.imageUrl || c.icon || c.image
      return {
        sourceId: c.id,
        slug: c.slug,
        nameKo: c.nameKo || c.names?.ko || c.ko || c.name,
        nameEn: c.nameEn || c.names?.en || c.en,
        tier: c.tier ?? c.rarity,
        element: c.element,
        weaponType: c.weaponType,
        releasedAt: c.releasedAt,
        imageUrl: img ? publicUrl(new URL(img, url)) : null,
      }
    })
}
export async function discover(game, env = process.env) {
  const query = game.nameEn + ' characters data'
  const result = []
  try {
    const res = await fetch(
      'https://api.github.com/search/repositories?per_page=4&q=' + encodeURIComponent(query),
      { headers: { 'User-Agent': 'resetlist-catalog' }, signal: AbortSignal.timeout(12000) },
    )
    for (const item of (await res.json()).items || []) {
      const base = 'https://api.github.com/repos/' + item.full_name + '/git/trees/HEAD?recursive=1'
      const tree = await fetch(base, {
        headers: { 'User-Agent': 'resetlist-catalog' },
        signal: AbortSignal.timeout(12000),
      })
      for (const file of (await tree.json()).tree || []) {
        if (/(^|\/)(characters|heroes|roster|students)(\.min)?\.json$/i.test(file.path))
          result.push(gh + item.full_name + '/HEAD/' + file.path)
      }
    }
  } catch {}
  if (env.OPENAI_API_KEY && env.CATALOG_AI_MODEL)
    try {
      const res = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + env.OPENAI_API_KEY,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(45000),
        body: JSON.stringify({
          model: env.CATALOG_AI_MODEL,
          store: false,
          tools: [{ type: 'web_search' }],
          input:
            'Find public Korean playable character roster JSON feeds for ' +
            JSON.stringify([game.nameKo, game.nameEn]) +
            '. Only return verified direct HTTPS JSON URLs, one per line. No translations or invented URLs.',
        }),
      })
      if (res.ok)
        for (const item of (await res.json()).output || [])
          for (const part of item.content || [])
            result.unshift(...(part.text?.match(/^https:\/\/[^\s]+\.json$/gm) || []))
    } catch {
      /* Optional AI lookup must not discard usable repository results. */
    }
  return [...new Set(result)].slice(0, 5)
}
export async function collect(game, existing, sources = [], preview = false, options = {}) {
  const slug = game.kind === 'support' ? 'umamusume-support' : game.slug
  if (!sources.length && supported.includes(slug)) {
    const adapter = adapters.includes(slug) ? await import('./games/' + slug + '.mjs') : null
    const rows = await retry(() => (adapter ? adapter.fetchCharacters({ existing, ...options }) : extra[slug](options)))
    return { rows, source: slug }
  }
  if (!sources.length && !preview) throw Error('도감 미리보기가 필요해요')
  const choices = sources.length ? sources : await discover(game)
  for (const source of choices) {
    try {
      const rows = feed(JSON.parse(await retry(() => download(source))), source)
      if (
        rows.some((c) => typeof c.nameKo === 'string' && /[가-힣]/.test(c.nameKo) && c.imageUrl) &&
        (existing.length < 20 || rows.length >= existing.length * 0.7)
      )
        return { rows, source, discovered: !sources.length }
    } catch {}
  }
  throw Error('호환되는 한국어 JSON을 찾지 못했어요. 도감 주소를 지정하거나 직접 등록하세요')
}
