import { parse } from 'parse5'
import { download, publicUrl, pool } from './net.mjs'
import { publisher, rosterHost } from './web-origins.mjs'

export const normalize = (s) =>
  String(s || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z가-힣0-9]/g, '')
export const korean = (s) =>
  typeof s === 'string' &&
  /[가-힣]/.test(s) &&
  /^[가-힣a-zA-Z0-9· ()_.:-]{1,45}$/.test(s) &&
  !/캐릭터|바로가기|더보기|등급표|공략|목록|아이콘|로그인|로고|속성|이미지|미출시|키보|무기|장비|스킬/.test(s)
export const readText = async (url, limit = 1600000) => (await download(url, limit)).toString('utf8')
export function resolveImage(img, base) {
  if (typeof img !== 'string' || !img.trim()) return null
  const u = new URL(base)
  if (u.hostname === 'raw.githubusercontent.com' && /^\/[^/]/.test(img)) {
    const root = u.pathname.split('/').slice(0, 4).join('/') + '/'
    const absolute = new URL(root + img.slice(1), u)
    if (!absolute.pathname.startsWith(root)) throw Error('저장소 경로 이탈')
    return publicUrl(absolute)
  }
  return publicUrl(new URL(img, u))
}
const attr = (n, k) => n.attrs?.find((a) => a.name === k)?.value || ''
const children = (n) => n.childNodes || []
function label(n, depth = 3) {
  if (depth < 0 || ['script', 'style', 'noscript'].includes(n.tagName)) return ''
  return (
    n.value ||
    children(n)
      .slice(0, 12)
      .map((x) => label(x, depth - 1))
      .join(' ')
  )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
}
const roster = /characters?|heroes|students|roster|operatives?|agents?|캐릭터|영웅|학생|도감/i
function structured(data, add, pageRoster, depth = 0) {
  if (!data || typeof data !== 'object' || depth > 9) return
  for (const [k, v] of Object.entries(data)) {
    if (
      /^(characters?|heroes|students|roster|agents?|itemListElement)(List)?$/i.test(k) &&
      Array.isArray(v) &&
      (pageRoster || !/^itemListElement/i.test(k))
    ) {
      for (const entry of v.slice(0, 1500)) {
        const c = entry?.item || entry
        if (!c || c.playable === false || c.released === false || c.npc) continue
        const img = c.portrait || c.imageUrl || c.image || c.icon
        add(c.nameKo || c.names?.ko || c.name, img?.url || img, c.releasedAt)
      }
    } else if (!Array.isArray(v)) structured(v, add, pageRoster, depth + 1)
  }
}
// Read inert markup and JSON only. Exclude site navigation and unrelated image galleries.
export function matchedPage(html, game) {
  const root = parse(html),
    nodes = [root]
  const titles = []
  for (const n of nodes) {
    if (nodes.length > 45000) throw Error('도감 페이지가 너무 큽니다')
    if (['title', 'h1'].includes(n.tagName)) titles.push(label(n))
    if (attr(n, 'property') === 'og:title') titles.push(attr(n, 'content'))
    if (!['footer', 'aside', 'style', 'noscript'].includes(n.tagName)) nodes.push(...children(n))
  }
  const title = normalize(titles.join(' '))
  const matched = [game.nameKo, game.nameEn].map(normalize).some((v) => v.length >= 2 && title.includes(v))
  return { matched, nodes, titles }
}
export { label, attr }
export function parseRoster(html, url, game) {
  const { matched, nodes, titles } = matchedPage(html, game)
  if (!matched) return { rows: [], links: [] }
  const rows = new Map(),
    links = new Set(),
    base = new URL(url)
  const pageRoster = roster.test(base.pathname + ' ' + titles.join(' '))
  function add(name, img, releasedAt) {
    try {
      if (typeof name !== 'string') return
      name = name.trim()
      if (!korean(name)) return
      const imageUrl = resolveImage(img, url)
      if (
        !imageUrl ||
        !rosterHost(new URL(imageUrl).hostname) ||
        /placeholder|spacer|default\.|\.svg\b/i.test(imageUrl)
      )
        return
      if (!rows.has(normalize(name))) rows.set(normalize(name), { nameKo: name, imageUrl, releasedAt })
    } catch {
      /* skip malformed asset */
    }
  }
  for (const n of nodes) {
    if (n.tagName === 'a') {
      try {
        const u = new URL(attr(n, 'href'), url)
        if (
          u.origin === base.origin &&
          u.pathname !== base.pathname &&
          roster.test(u.pathname + ' ' + label(n)) &&
          !/news|event|notice|\.(png|webp|jpg)$/i.test(u.pathname)
        ) {
          u.hash = ''
          links.add(publicUrl(u))
        }
      } catch {}
    }
    if (n.tagName === 'script' && /^(application\/(ld\+)?json)$/i.test(attr(n, 'type'))) {
      try {
        structured(JSON.parse(children(n)[0].value), add, pageRoster)
      } catch {}
    }
    if (n.tagName !== 'img') continue
    let context = '',
      name = attr(n, 'data-name'),
      link = '',
      caption = ''
    for (let el = n, i = 0; el && i < 5; el = el.parentNode, i++) {
      if (el.tagName === 'nav') context += ' navigation-icon'
      context += ' ' + attr(el, 'class') + ' ' + attr(el, 'id')
      if (el.tagName === 'a') link = attr(el, 'href')
      name ||= attr(el, 'data-character-name') || attr(el, 'data-name')
      const sibling = children(el).find(
        (c) =>
          /^(name|title|character-name|char-name|hero-name|caption|card-name)$/i.test(attr(c, 'class')) ||
          c.tagName === 'figcaption',
      )
      if (sibling) caption ||= label(sibling)
      if (['article', 'li', 'tr'].includes(el.tagName)) break
    }
    if (
      /navigation-icon|npc|weapon|monster|equipment|banner|avatar-user|logo|element-icon|skill-icon|recommend|advert|kibo/i.test(
        context + ' ' + link,
      )
    )
      continue
    if (
      !roster.test(context + ' ' + link) &&
      !(pageRoster && (/card|portrait|gallery|wikitable/i.test(context) || link.startsWith('/wiki/')))
    )
      continue
    add(
      name || caption || attr(n, 'alt') || attr(n, 'title'),
      attr(n, 'data-src') || attr(n, 'data-original') || attr(n, 'src'),
    )
  }
  const counts = new Map()
  for (const { imageUrl } of rows.values()) counts.set(imageUrl, 1 + (counts.get(imageUrl) || 0))
  return {
    rows: [...rows.values()].filter((c) => counts.get(c.imageUrl) === 1),
    links: [...links].sort((a, b) => a.length - b.length),
  }
}
export async function readPage(item, game, read = readText) {
  let url = item.url
  try {
    let page = parseRoster(await read(url), url, game)
    if (!page.rows.length && item.home && page.links.length) {
      url = page.links[0]
      page = parseRoster(await read(url), url, game)
    }
    return { ...item, url, rows: page.rows, status: page.rows.length ? '확인' : '정적 목록 없음' }
  } catch (e) {
    return { ...item, url, rows: [], status: e.message.match(/^HTTP \d{3}$/)?.[0] || '접속 또는 분석 실패' }
  }
}
export function evidence(pages) {
  return pages.map(({ label, url, rows, status }) => ({ label, url, count: rows.length, status }))
}
export async function pageSources(game, read, purpose = 'roster') {
  const currency = purpose === 'currency'
  const server = purpose === 'server'
  const choices = []
  const names = [game.nameKo, game.nameEn].map(normalize).filter((v) => v.length > 1)
  const inventory = currency || server
  let english = game.nameEn
  function official(candidate, store = false) {
    if (!candidate) return false
    try {
      const u = new URL(publicUrl(candidate))
      if (!publisher(u.hostname)) return false
      const url = store ? u.origin + u.pathname : u.origin + '/'
      choices.push({ label: '공식 홈페이지', url, home: true })
      return true
    } catch {
      return false
    }
  }
  try {
    const g =
      inventory && Object.hasOwn(game, 'calendarRecord')
        ? game.calendarRecord
        : JSON.parse(
            await read('https://raw.githubusercontent.com/sysilion/subculture-timeline/HEAD/data/games.json'),
          ).games.find((g) => [g.name, g.nameKo, g.nameEn].some((n) => names.includes(normalize(n))))
    if (g) {
      if (!inventory || !game.calendarRecord) english = g.nameEn || english
      for (const candidate of [g.iconUrl, ...(g.entries || []).map((x) => x.link)]) {
        if (official(candidate)) break
      }
    }
  } catch {}
  if (inventory && !choices.length && game.official) official(game.official, true)

  if (!choices.length || currency || (inventory && !/[a-z]/i.test(english))) {
    // Store metadata is a hint only. Recheck the name on both the store and the linked site.
    try {
      const id = game.slug?.match(/^steam-(\d+)$/)?.[1]
      if (id) {
        const data = JSON.parse(
          await read('https://store.steampowered.com/api/appdetails?l=koreana&appids=' + id),
        )
        const app = data[id]?.data
        if (names.includes(normalize(app?.name))) official(app.website, true)
      } else if (game.nameKo) {
        const apps = JSON.parse(
          await read(
            'https://itunes.apple.com/search?country=kr&entity=software&limit=5&term=' +
              encodeURIComponent(game.nameKo),
          ),
        )
        const matches = apps.results.filter(
          (a) => a.genreIds?.map(String).includes('6014') && names.includes(normalize(a.trackName)),
        )
        const app = !inventory || matches.length === 1 ? matches[0] : undefined
        if (app && !choices.length) official(app.sellerUrl, true)
        if (currency && matches.length === 1 && Number.isSafeInteger(app.trackId))
          choices.push({ label: '앱스토어', url: 'https://apps.apple.com/kr/app/id' + app.trackId })
        // A Korean-only registration can use the same App Store ID to get its
        // English title. Do not join different games merely by similar names.
        if (inventory && app && Number.isSafeInteger(app.trackId) && !/[a-z]/i.test(english)) {
          const us = JSON.parse(await read('https://itunes.apple.com/lookup?country=us&id=' + app.trackId))
          const same = us.results.filter(
            (x) => x.trackId === app.trackId && x.bundleId && x.bundleId === app.bundleId,
          )
          if (same.length === 1 && typeof same[0].trackName === 'string') english = same[0].trackName
        }
      }
    } catch {}
  }
  const slug = String(english || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  if (/^[a-z][a-z0-9-]{2,57}$/.test(slug)) {
    choices.push(
      {
        label: '위키',
        url: 'https://' + slug + '.fandom.com/ko/wiki/' + (server ? '서버' : currency ? '재화' : '캐릭터'),
      },
      {
        label: '위키',
        url:
          'https://' +
          slug.replaceAll('-', '') +
          '.wiki.gg/ko/wiki/' +
          (server ? 'Servers' : currency ? 'Currencies' : 'Characters'),
      },
      {
        label: '공략',
        url: 'https://www.prydwen.gg/' + slug + (currency || server ? '/guides/' : '/characters/'),
      },
    )
  }
  if (server) {
    if (/^[a-z][a-z0-9-]{2,57}$/.test(slug))
      choices.push({ label: '위키', url: 'https://' + slug + '.fandom.com/wiki/Servers' })
  }
  if (inventory) for (const choice of choices) choice.english = english
  return choices
}
export async function findPages(game, read = readText) {
  const choices = await pageSources(game, read)
  return pool(choices, (item) => readPage(item, game, read), 3)
}
