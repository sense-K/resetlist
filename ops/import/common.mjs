import ip from 'ipaddr.js'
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
      if (err?.pendingBatch || i >= attempts) throw err
      await new Promise((resolve) => setTimeout(resolve, i * 750))
    }
  }
}
export async function raw(path, json = true) {
  const r = await fetch('https://raw.githubusercontent.com/' + path, { signal: AbortSignal.timeout(35000) })
  if (!r.ok) throw Error('GitHub 원본 HTTP ' + r.status)
  return json ? r.json() : r.text()
}
