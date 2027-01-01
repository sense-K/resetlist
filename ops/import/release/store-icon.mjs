// Inputs are titles, never client-selected URLs. Keep this list in sync with the SQL write guard.
import { sourceFetch } from '../edge/net-edge.mjs'
import { Buffer } from 'node:buffer'
import { storeAsset } from './store-host.mjs'
const clean = (s) =>
  String(s || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9가-힣ぁ-んァ-ヶ一-龥]/gu, '')
const distinct = (a) => [...new Set(a)]
const safeIcon = (u) =>
  typeof u === 'string' &&
  u.length <= 1024 &&
  /^https:\/\/[a-z0-9.-]+\/[A-Za-z0-9_/.~+=-]+$/.test(u) &&
  storeAsset(new URL(u).hostname)
const pick = (apps, game) => {
  const names = [game.nameKo, game.nameEn].map(clean).filter((n) => n.length > 1)
  const azur = names.includes('아주르프로밀리아') || names.includes('azurpromilia')
  if (azur) names.push('아주르프로밀리아', 'azurpromilia', '아주르프로밀리아azurpromilia')
  const matches = apps.filter(
    (a) =>
      a &&
      names.includes(clean(a.name)) &&
      safeIcon(a.url) &&
      (!azur || /nexon|넥슨|manjuu|만쥬/i.test([a.publisher, a.id].join(' '))),
  )
  return distinct(matches.map((x) => x.id)).length === 1 ? matches[0] : null
}
function appleApps(data) {
  return (data.results || [])
    .filter((a) => a.genreIds?.map(String).includes('6014') && a.trackId)
    .map((a) => ({
      name: a.trackName,
      publisher: a.artistName || a.sellerName,
      id: String(a.trackId),
      url: a.artworkUrl512 || a.artworkUrl100,
      store: 'App Store',
    }))
}
const decode = (s) => s?.replaceAll('&amp;', '&').replaceAll('&#39;', "'").replaceAll('&quot;', '"')
function details(html, id, store) {
  for (const m of html.matchAll(
    /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  )) {
    try {
      const data = JSON.parse(m[1])
      for (const x of [data].flat()) {
        if (
          !/Game|SoftwareApplication|MobileApplication/.test(x?.['@type']) ||
          !/game|게임/i.test([x['@type'], x.applicationCategory, x.genre].join(' '))
        )
          continue
        const img = [x.image].flat()[0]
        const url = img?.url || img
        if (!safeIcon(url)) continue
        return { name: decode(x.name), publisher: x.author?.name || x.publisher?.name || id, id, store, url }
      }
    } catch {}
  }
  return null
}
export function playCards(html) {
  const rows = []
  // Read inert JSON from Play search cards. Do not execute remote JavaScript.
  for (const block of html.matchAll(
    /AF_initDataCallback\(\{key:\s*['"]ds:4['"][^<]*?data:\s*(\[.*?\]),\s*sideChannel:/gs,
  )) {
    try {
      for (const section of JSON.parse(block[1])[0][1]) {
        const featured = section?.[23]?.[16]
        if (featured)
          rows.push({
            store: 'Google Play',
            id: featured[3]?.[12]?.[0]?.[0],
            name: featured[2]?.[0]?.[0],
            url: featured[2]?.[95]?.[0]?.[3]?.[2],
            publisher: featured[2]?.[68]?.[0],
          })
        for (const [app] of section?.[22]?.[0] || []) {
          if (app)
            rows.push({
              store: 'Google Play',
              id: app[0]?.[0],
              name: app[3],
              url: app[1]?.[3]?.[2],
              publisher: app[14],
            })
        }
      }
    } catch {}
  }
  return rows.filter((a) => typeof a.id === 'string' && /^[a-zA-Z0-9._]+$/.test(a.id))
}
async function load(url) {
  const res = await sourceFetch(url, { headers: { 'Accept-Language': 'ko-KR,ko;q=0.9,en;q=0.7' } })
  if (!res.ok) {
    await res.body?.cancel()
    throw Error('HTTP ' + res.status)
  }
  const chunks = []
  let size = 0
  for await (const c of res.body) {
    if ((size += c.length) > 3500000) throw Error('large')
    chunks.push(c)
  }
  return Buffer.concat(chunks).toString('utf8')
}
export async function findIcon(game, check, read = load) {
  const titles = distinct(
    [game.nameKo, game.nameEn].filter((v) => typeof v === 'string' && clean(v).length > 1 && v.length <= 120),
  )
  const attempts = []
  const attempt = async (tag, fn) => {
    try {
      const match = pick(await fn(), game)
      if (!match) {
        attempts.push(tag + ' miss')
        return
      }
      if (await check(match.url))
        return { store: match.store, id: match.id, url: match.url, name: match.name }
    } catch (e) {
      attempts.push(tag + ' ' + (/^HTTP \d+$/.test(e.message) ? e.message : 'unavailable'))
    }
  }
  for (const title of titles) {
    const term = encodeURIComponent(title)
    const apple = await attempt('apple', async () =>
      appleApps(
        JSON.parse(
          await read('https://itunes.apple.com/search?term=' + term + '&country=kr&entity=software&limit=12'),
        ),
      ),
    )
    if (apple) return { icon: apple, attempts }
    const play = await attempt('play', async () => {
      const html = await read('https://play.google.com/store/search?c=apps&q=' + term + '&hl=ko&gl=KR')
      const cards = playCards(html)
      if (cards.length && pick(cards, game)) return cards
      const ids = distinct(
        [...html.matchAll(/\/store\/apps\/details\?id=([a-zA-Z0-9_.]+)/g)].map((m) => m[1]),
      ).slice(0, 3)
      return Promise.all(
        ids.map(async (id) => {
          try {
            return details(
              await read('https://play.google.com/store/apps/details?id=' + id + '&hl=ko&gl=KR'),
              id,
              'Google Play',
            )
          } catch {
            return null
          }
        }),
      )
    })
    if (play) return { icon: play, attempts }
    const web = await attempt('apps', async () => {
      const page = await read('https://apps.apple.com/kr/search?term=' + term)
      const ids = distinct(
        [...page.matchAll(/\/kr\/app\/(?:[^\s"'<>/]+\/)?id(\d+)/g)].map((m) => m[1]),
      ).slice(0, 3)
      return Promise.all(
        ids.map(async (id) => {
          try {
            return details(await read('https://apps.apple.com/kr/app/id' + id), id, 'App Store')
          } catch {
            return null
          }
        }),
      )
    })
    if (web) return { icon: web, attempts }
  }
  const steam = await attempt('steam', async () => {
    const id = game.slug?.match(/^steam-(\d+)$/)?.[1]
    if (!id && !titles.length) return []
    const games = id
      ? [
          JSON.parse(await read('https://store.steampowered.com/api/appdetails?l=koreana&appids=' + id))[id]
            ?.data,
        ]
      : JSON.parse(
          await read(
            'https://store.steampowered.com/api/storesearch/?l=koreana&cc=KR&term=' +
              encodeURIComponent(titles.at(-1)),
          ),
        ).items
    const hits = games.filter((g) => g?.type === 'game' && titles.some((t) => clean(t) === clean(g.name)))
    if (hits.length !== 1) return []
    const app = String(hits[0].steam_appid || hits[0].id)
    if (!/^\d+$/.test(app)) return []
    const page = await read('https://steamcommunity.com/app/' + app + '/?l=koreana')
    const url = page.match(
      /https:\/\/[a-z.]+\/steamcommunity\/public\/images\/apps\/\d+\/[a-f0-9]+\.jpg/i,
    )?.[0]
    return url?.includes('/apps/' + app + '/') ? [{ name: hits[0].name, id: app, store: 'Steam', url }] : []
  })
  return { icon: steam || null, attempts }
}
