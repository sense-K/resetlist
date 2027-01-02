import { searchRosters, replayRoster } from './roster-index.mjs'
import { isStellaSora, stellaSora } from './stella-sora.mjs'
import { inventoryIdentity } from './inventory-sources.mjs'
import { isSilverPalace, silverPalace } from './silver-palace.mjs'
import { findPages, parseRoster, evidence, resolveImage, readText, normalize } from './roster-web.mjs'
import { isPromilia, promilia } from './promilia.mjs'
import { raw, pool, retry } from './net.mjs'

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
const cookieGrades = new Map(
  Object.entries({
    common: '커먼',
    rare: '레어',
    epic: '에픽',
    'super epic': '슈퍼에픽',
    legendary: '레전더리',
    ancient: '에인션트',
    'awakened ancient': '에인션트 각성',
    beast: '비스트',
    dragon: '드래곤',
    witch: '위치',
    special: '스페셜',
    mycookie: '마이쿠키',
  }),
)
// Local display names for crossover pages without a Korean label, and a
// mixed-script wiki typo. Require both page ID and title, never a fuzzy match.
const cookieAliases = new Map([
  [796, ['Dark Choco Cookie', '다크초코 쿠키']],
  [100963, ['Jax Cookie', '잭스 쿠키']],
  [100950, ['Pomni Cookie', '폼니 쿠키']],
  [100793, ['Rajapendra Cookie of Mortality', '필멸의 라자펜드라 쿠키']],
])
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
export const supported = [...adapters, ...Object.keys(extra), 'azurpromilia', 'silverpalace', 'stellasora']

export function cookiePage(p) {
  const text = p.revisions?.[0]?.slots?.main?.content || ''
  const field = text.match(/\|\s*name_kor\s*=\s*([^|\n(,'<]+)/i)?.[1]
  const lead = text.match(
    /(?:Korean(?: name)?\s*[=:]\s*(?:\{\{(?:lang\|)?ko\|)?|\{\{(?:lang\|)?ko\|)([^,|}'\n(<)]+)/i,
  )?.[1]
  // Some lead lines attach a footnote or an alternate spelling to the name.
  const annotated = lead?.match(/^([가-힣A-Za-z0-9 ·:：-]+?쿠키)(?=[^가-힣A-Za-z0-9])/)?.[1]
  const plain = text.match(/\(\s*([가-힣0-9 ·:]+쿠키)\s*,\s*''/)?.[1]
  const alias = cookieAliases.get(p.pageid)
  const localized = [field, lead, annotated, plain]
    .map((v) => v?.trim().replace(/\s+/g, ' '))
    .find((v) => v && /[가-힣]/.test(v) && /^[가-힣A-Za-z0-9 ·:：-]+$/.test(v) && v !== '쿠키')
  const name = localized || (alias && alias[0] === p.title ? alias[1] : undefined)
  const rarity = text
    .match(/\|\s*rarity\s*=\s*([a-z ]+)/i)?.[1]
    ?.trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
  const tier = cookieGrades.get(rarity)
  return {
    sourceId: p.pageid,
    nameEn: p.title,
    nameKo: name,
    tier,
    imageUrl: p.thumbnail?.source,
    review: !name || !tier ? '한국어 이름 또는 등급 확인' : null,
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
      ...(page.query?.pages || [])
        .filter((p) => method !== 'links' || / Cookie$/.test(p.title))
        .map(cookiePage),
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
    .filter(
      (c) =>
        c &&
        c.released !== false &&
        c.playable !== false &&
        !c.npc &&
        !c.isNpc &&
        c.isPlayable !== false &&
        c.isReleased !== false &&
        !c.hidden &&
        !c.unreleased &&
        !/^(npc|enemy|monster|skin|weapon)$/i.test(c.type),
    )
    .map((c) => {
      const img = c.imageUrl || c.portrait || c.icon || c.image
      const backup = [c.imageBackup, c.portrait, c.icon, c.image].find(
        (v) => typeof v === 'string' && v && v !== img,
      )
      let imageBackup
      if (backup)
        try {
          imageBackup = resolveImage(backup, url)
        } catch {}
      return {
        sourceId: c.id ?? c.code,
        slug: c.slug,
        nameKo:
          c.nameKo || c.names?.ko || c.ko || c.name?.ko || (typeof c.name === 'string' ? c.name : undefined),
        nameEn: c.nameEn || c.names?.en || c.en || c.name?.en,
        tier: c.tier ?? c.rarity ?? c.stars,
        element: c.element,
        weaponType: c.weaponType,
        releasedAt: c.releasedAt,
        imageUrl: resolveImage(img, url),
        imageBackup,
      }
    })
}
async function suggestedFeeds(game, env = process.env) {
  const result = []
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
  if (!sources.length && game.kind !== 'support' && isStellaSora(game)) return stellaSora(options.readText)
  if (!sources.length && game.kind !== 'support' && isSilverPalace(game))
    return silverPalace(options.readText)
  if (!sources.length && game.kind !== 'support' && isPromilia(game)) return promilia(options.readText)
  if (!sources.length && supported.includes(slug)) {
    const adapter = adapters.includes(slug) ? await import('./games/' + slug + '.mjs') : null
    const rows = await retry(() =>
      adapter ? adapter.fetchCharacters({ existing, ...options }) : extra[slug](options),
    )
    return { rows, source: slug }
  }
  if (!sources.length && !preview) throw Error('도감 미리보기가 필요해요')
  const read = options.readText || readText
  // Korean-only registrations store the same title in both name fields.
  // Resolve its canonical spelling for remote search only, never rename the game.
  const resolveTitle = async () => {
    const { game: enriched, entry } = await inventoryIdentity(game, read)
    return { ...enriched, nameKo: entry?.name.ko || game.nameKo }
  }
  const localTitle = !game.nameEn || normalize(game.nameEn) === normalize(game.nameKo)
  const previous = game.result?.recipe || game.approved_recipe
  const identity = normalize(game.nameKo)
  const saved =
    sources.length === 1 && previous?.title === identity && previous.source === sources[0] ? previous : null
  // This reviewed public directory can be read without a fresh GitHub search.
  // Fetch its current contents, never a frozen list of names.
  if (
    !sources.length &&
    ['소녀전선2', '소녀전선2망명', 'girlsfrontline2exilium', 'gfl2'].includes(identity)
  ) {
    const source = 'https://api.github.com/repos/gfl2-remold/planner/git/trees/HEAD?recursive=1'
    const recipe = {
      v: 1,
      repo: 'gfl2-remold/planner',
      file: '',
      dir: 'portraits',
      by: 'filename',
      title: identity,
      source,
    }
    try {
      const match = await replayRoster(recipe, source, read)
      return { ...match, recipe, reused: false }
    } catch {
      /* A relocated roster still goes through discovery. */
    }
  }
  if (!sources.length && localTitle) game = await resolveTitle()
  const usable = (rows) =>
    rows.some((c) => typeof c.nameKo === 'string' && /[가-힣]/.test(c.nameKo) && c.imageUrl) &&
    (existing.length < 20 || rows.length >= existing.length * 0.7)
  // Sample new sources before committing the queue to validating every portrait.
  let samples = 0
  async function accessible(rows) {
    if (!usable(rows)) return false
    if (!options.probe) return true
    for (const row of rows.filter((r) => r.imageUrl).slice(0, 2)) {
      if (++samples > 6) return false
      try {
        if (await options.probe(row.imageUrl)) return true
      } catch {}
    }
    return false
  }
  const transient = (e) => /timeout|network|fetch failed|connection|HTTP (408|429|5\d\d)/i.test(e.message)
  // A different method always returns a new preview, even during an automatic sync.
  if (saved?.repo) {
    try {
      const pinned = await replayRoster(saved, sources[0], read)
      if (await accessible(pinned.rows)) return { ...pinned, recipe: saved }
    } catch (e) {
      if (transient(e)) throw Error('도감 서버 일시 오류')
    }
  }
  async function search() {
    if (sources.length && localTitle) game = await resolveTitle()
    const pages = await findPages(game, read)
    for (const page of pages
      .filter((p) => p.rows.length >= 3)
      .sort((a, b) => b.rows.length - a.rows.length)) {
      if (await accessible(page.rows))
        return {
          rows: page.rows,
          source: page.url,
          discovered: true,
          recipe: { v: 1, by: 'page', source: page.url, title: identity },
          evidence: evidence(pages),
        }
    }
    const { found, blocked, feeds } = await searchRosters(game, read)
    for (const match of found) {
      if (await accessible(match.rows))
        return {
          ...match,
          recipe: { ...match.recipe, source: match.source, title: identity },
          evidence: [...evidence(pages), ...match.evidence],
        }
    }
    return direct([...feeds, ...(await suggestedFeeds(game))], pages, blocked)
  }
  async function direct(choices, pages, unavailable = false) {
    for (const source of choices) {
      try {
        const text = await read(source, 8e6)
        const html = text.trimStart().startsWith('<')
        if (html && text.length > 1600000) continue
        let rows = html ? parseRoster(text, source, game).rows : feed(JSON.parse(text), source)
        if (html && sources.length && !rows.length && localTitle)
          rows = parseRoster(text, source, await resolveTitle()).rows
        if (pages && rows.length < 3) continue
        if (saved && !pages && (html ? 'page' : 'feed') !== saved.by) continue
        if (pages || saved ? await accessible(rows) : usable(rows))
          return {
            ...(pages
              ? { recipe: { v: 1, by: html ? 'page' : 'feed', source, title: identity } }
              : saved
                ? { recipe: saved, reused: true }
                : {}),
            rows,
            source,
            discovered: !sources.length,
            fallback: !!sources.length && source !== sources[0],
            evidence: evidence([
              ...(pages || []),
              { rows, label: html ? '도감 페이지' : '도감 데이터', url: source, status: '확인' },
            ]),
          }
      } catch (e) {
        if (transient(e)) unavailable = true
      }
    }
    if (unavailable) throw Error('도감 서버 일시 오류')
    return null
  }
  if (sources.length && !saved?.repo) {
    const pinned = await direct(sources)
    if (pinned) return pinned
  }
  if (!sources.length || saved) {
    const found = await search()
    if (found) return { ...found, discovered: true, rediscovered: !!saved }
  }
  throw Object.assign(
    Error(
      '공식 사이트·위키·공략에서 한국어 이름과 이미지가 있는 목록을 못 찾았어요. 도감 주소를 지정하거나 직접 등록하세요',
    ),
    { retryDiscovery: !sources.length || !!saved },
  )
}
