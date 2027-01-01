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
import { publicUrl } from './common.mjs'
export * from './common.mjs'
export async function download(url, limit = 8e6, redirects = 3, prefixOnly = false) {
  const r = await guardedFetch(publicUrl(url), {
    dispatcher: publicAgent,
    headers: prefixOnly ? { Range: 'bytes=0-' + (limit - 1) } : {},
    redirect: 'manual',
    signal: AbortSignal.timeout(15000),
  })
  if (!r.ok) {
    await r.body?.cancel()
    if (r.status >= 300 && r.status < 400 && redirects && r.headers.has('location'))
      return download(new URL(r.headers.get('location'), url), limit, redirects - 1, prefixOnly)
    throw Error('HTTP ' + r.status)
  }
  const chunks = []
  let size = 0
  for await (const part of r.body) {
    if (prefixOnly && size + part.length >= limit) {
      chunks.push(part.subarray(0, limit - size))
      break
    }
    if ((size += part.length) > limit) throw Error('용량 초과')
    chunks.push(part)
  }
  return Buffer.concat(chunks)
}
