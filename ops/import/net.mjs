import { Agent, fetch as guardedFetch } from 'undici'
import { lookup } from 'node:dns'
import ip from 'ipaddr.js'

// Pin the connection to a validated DNS result, including on every redirect.
const publicAgent = new Agent({
  connect: {
    lookup(host, opts, done) {
      lookup(host, { ...opts, all: true }, (err, list) => {
        if (err) return done(err)
        if (!list.length || list.some((x) => ip.process(x.address).range() !== 'unicast'))
          return done(Error('비공개 주소'))
        return opts.all ? done(null, list) : done(null, list[0].address, list[0].family)
      })
    },
  },
})
export function publicUrl(value) {
  const u = new URL(value)
  if (
    u.protocol !== 'https:' ||
    u.username ||
    u.password ||
    u.port ||
    !u.hostname.includes('.') ||
    ip.isValid(u.hostname) ||
    u.hostname.includes(':') ||
    u.href.length > 2048
  )
    throw Error('공개 HTTPS 주소만 지원')
  return u.href
}
export async function download(url, limit = 8e6, redirects = 3) {
  const r = await guardedFetch(publicUrl(url), {
    dispatcher: publicAgent,
    redirect: 'manual',
    signal: AbortSignal.timeout(15000),
  })
  if (!r.ok) {
    await r.body?.cancel()
    if (r.status >= 300 && r.status < 400 && redirects && r.headers.has('location'))
      return download(new URL(r.headers.get('location'), url), limit, redirects - 1)
    throw Error('HTTP ' + r.status)
  }
  const chunks = []
  let size = 0
  for await (const part of r.body) {
    if ((size += part.length) > limit) throw Error('용량 초과')
    chunks.push(part)
  }
  return Buffer.concat(chunks)
}
export async function pool(items, fn, n = 5) {
  let next = 0
  const out = []
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        out[i] = await fn(items[i], i)
      }
    }),
  )
  return out
}
export async function retry(fn, attempts = 2) {
  for (let i = 1; ; i++) {
    try {
      return await fn()
    } catch (err) {
      if (i >= attempts) throw err
      await new Promise((resolve) => setTimeout(resolve, i * 750))
    }
  }
}
export async function raw(path, json = true) {
  const r = await fetch('https://raw.githubusercontent.com/' + path, { signal: AbortSignal.timeout(35000) })
  if (!r.ok) throw Error('GitHub 원본 HTTP ' + r.status)
  return json ? r.json() : r.text()
}
