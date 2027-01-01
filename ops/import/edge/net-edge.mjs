import { storeAsset } from '../release/store-host.mjs'
import { rosterHost } from '../web-origins.mjs'
import { publicUrl } from '../common.mjs'
import { Buffer } from 'node:buffer'
export * from '../common.mjs'

// Deno has no undici DNS pinning. Only contact operator-approved origins, including on redirects.
const hosts = new Set(
  (
    'play.google.com apps.apple.com steamcommunity.com raw.githubusercontent.com api.github.com cdn.jsdelivr.net umapyoi.net gametora.com static.nanoka.cc ' +
    'umamusume.kakaogames.com enka.network genshin-db-api.vercel.app schaledb.com static-pubcomm.onstove.com ' +
    'www.czncompass.com cookierunkingdom.fandom.com static.wikia.nocookie.net store.steampowered.com itunes.apple.com ' +
    'image.baslimbus.info baslimbus.info assets.umapyoi.net images.microcms-assets.io assets.ambr.top act-webstatic.hoyoverse.com fastcdn.hoyoverse.com upload-os-bbs.hoyolab.com upload-os-bbs.mihoyo.com webstatic.hoyoverse.com ' +
    (globalThis.Deno?.env.get('CATALOG_ORIGINS') || '')
  ).split(/[ ,]+/),
)
if (globalThis.Deno?.env.get('SUPABASE_URL')) hosts.add(new URL(Deno.env.get('SUPABASE_URL')).hostname)
export async function sourceFetch(url, init = {}, hops = 3) {
  const u = new URL(publicUrl(url))
  if (!hosts.has(u.hostname) && !rosterHost(u.hostname) && !storeAsset(u.hostname))
    throw Error('허용되지 않은 출처')
  if (u.hostname === 'api.github.com') init = { ...init, headers: { 'User-Agent': 'resetlist-catalog', ...init.headers } }
  const r = await globalThis.fetch(u, { ...init, redirect: 'manual', signal: AbortSignal.timeout(14000) })
  if (r.status >= 300 && r.status < 400 && hops && r.headers.has('location')) {
    await r.body?.cancel()
    return sourceFetch(new URL(r.headers.get('location'), u), {}, hops - 1)
  }
  return r
}
export async function download(url, limit = 8e6, redirects = 3, prefixOnly = false) {
  const r = await sourceFetch(
    url,
    prefixOnly ? { headers: { Range: 'bytes=0-' + (limit - 1) } } : {},
    redirects,
  )
  if (!r.ok) {
    await r.body?.cancel()
    throw Error('HTTP ' + r.status)
  }
  const bytes = []
  let size = 0
  for await (const chunk of r.body) {
    if (prefixOnly && size + chunk.length >= limit) {
      bytes.push(chunk.subarray(0, limit - size))
      break
    }
    if ((size += chunk.length) > limit) throw Error('용량 초과')
    bytes.push(chunk)
  }
  return Buffer.concat(bytes)
}
