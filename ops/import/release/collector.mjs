import { findServers } from '../servers.mjs'
import { findCurrencies } from '../currencies.mjs'
import { findIcon } from './store-icon.mjs'
// Stateless Pages worker. Only Supabase can schedule work and commit changes.
// The deployment replaces the marker with a digest. Database credentials never leave Supabase/CI.
import { prepare } from '../worker.mjs'
import { collect } from '../catalog.mjs'
import { candidates, sources } from '../radar.mjs'
import { sourceFetch } from '../edge/net-edge.mjs'
import { fetchCharacters } from '../games/starrail.mjs'
import { createHash } from './hash.mjs'
const sha = (s) => createHash('sha256').update(s).digest('hex')
const expected = '__RL_REQUEST_DIGEST__'
const json = (x) => Response.json(x, { headers: { 'Cache-Control': 'no-store' } })
// A forbidden range or a throttled server is not evidence of a deleted file.
export function classifyFault(message) {
  if (/허용되지|공개 HTTPS|설정이 변경|미리보기가 필요/.test(message)) return 'config'
  if (
    /timeout|timed out|fetch failed|network|connection|일시 오류|조회 실패|API 장애|\b(408|425|429|5\d\d)\b/i.test(
      message,
    )
  )
    return 'network'
  if (/구조 변경|형식 변경|목록 급감|신규 30% 초과|수집 수량|소스 변경|대조 실패|JSON|파싱|못 찾았|404|410/.test(message))
    return 'source'
  return 'unknown'
}
async function checkImage(url, range = true) {
  if (!/^https:\/\/[^\s<>"'\\`]+$/u.test(url)) throw Error('이미지 주소')
  const res = await sourceFetch(url, range ? { headers: { Range: 'bytes=0-1023' } } : {})
  if (range && [400, 403, 405, 416].includes(res.status)) {
    await res.body?.cancel()
    return checkImage(url, false)
  }
  try {
    if (!res.ok && ![404, 410].includes(res.status)) throw Error('원본 일시 오류')
    if (
      !res.ok ||
      !/^image\/(webp|png|jpeg|gif|avif)(;|$)/i.test(res.headers.get('content-type') || '') ||
      !res.body
    )
      throw Error('이미지 응답')
    const reader = res.body.getReader()
    let signature = ''
    try {
      while (signature.length < 12) {
        const { done, value } = await reader.read()
        if (done) throw Error('이미지 누락')
        signature += String.fromCharCode(...value.subarray(0, 12 - signature.length))
      }
    } finally {
      await reader.cancel()
    }
    if (!/^(\x89PNG|GIF8|\xff\xd8\xff|RIFF....WEBP|....ftypavi)/s.test(signature)) throw Error('이미지 형식')
  } finally {
    if (res.body && !res.body.locked) await res.body.cancel()
  }
  return true
}
async function catalog({ game: g, existing, state = {} }) {
  let remaining = 12,
    deferred = false
  // Yield between requests well before pg_net's 100s limit. Even a slow
  // start must allow one new item, otherwise the queue could loop forever.
  const deadline = Date.now() + 25000
  const loads = []
  const reserve = () => {
    if (remaining <= 0 || (remaining < 12 && Date.now() >= deadline)) {
      deferred = true
      throw Object.assign(Error('pending'), { pendingBatch: true })
    }
    remaining--
  }
  const details = (state.details ??= {})
  const checked = (state.checked ??= {})
  const detail = async (name, load) => {
    const k = 'k' + name
    if (Object.hasOwn(details, k)) return details[k]
    reserve()
    const job = load().then((value) => (details[k] = value))
    loads.push(job)
    return job
  }
  const read = async (url, audit = false) => {
    // Local files, operator-managed uploads and unknown hosts must not be replaced on a transient error.
    if (audit && (!url.startsWith('https:') || url.includes('/storage/'))) return true
    if (Object.hasOwn(checked, url)) {
      if (checked[url] === true || (audit && checked[url] === 'unknown')) return true
      throw Error('이미지 재확인')
    }
    reserve()
    try {
      return (checked[url] = await checkImage(url))
    } catch (e) {
      if (audit && !/이미지 응답|이미지 형식|이미지 누락/.test(e.message)) {
        // Never replace a manual or temporarily inaccessible image. Retry transient checks later.
        checked[url] = classifyFault(e.message) === 'config' ? true : 'unknown'
        return true
      }
      checked[url] = false
      throw e
    }
  }
  try {
    const p = await prepare({ query: async () => ({ rows: existing }) }, g, {
      collect: async (...args) => {
        state.list ??= await collect(...args, { offlineBrowser: true, detail, probe: checkImage })
        delete state.details
        return state.list
      },
      read,
      digest: () => true,
    })
    if (!deferred) {
      const { result, notice, fingerprint, sources } = p
      result.imageFailures =
        result.held.filter((h) => /이미지/.test(h.reason)).length +
        Object.values(checked).filter((v) => v === 'unknown').length
      result.fallback = !!state.list.fallback
      result.repaired = p.selected.filter((c) => c.id && c.fields.imageUrl).length
      return {
        result,
        notice,
        fingerprint,
        sources,
        changes: p.selected.map(({ id, fields }) => ({ id, ...fields })),
      }
    }
  } catch (e) {
    if (!deferred) throw e
  }
  // Promise.all may reject on the batch boundary while other Genshin
  // details are still loading. Persist those successful calls too.
  await Promise.allSettled(loads)
  return { pending: state }
}
async function radar(games) {
  const errors = [],
    counts = {}
  const data = await Promise.all(
    Object.entries(sources).map(async ([name, fn]) => {
      try {
        const rows = await fn()
        counts[name] = rows.length
        if (rows.length) return rows
      } catch {}
      errors.push(name)
      return []
    }),
  )
  return {
    items: [...candidates(data.flat(), games)].map(([key, item]) => ({ key, item })),
    errors,
    counts,
    ok: Object.values(counts).some((n) => n > 0),
  }
}
export default {
  async fetch(request) {
    if (
      request.method !== 'POST' ||
      new URL(request.url).pathname !== '/tick' ||
      sha(request.headers.get('x-catalog-token') || '') !== expected
    )
      return new Response(null, { status: 403 })
    try {
      const body = await request.json()
      if (body.op === 'health') return json({ version: 'catalog-discovery-3.4' })
      if (body.op === 'probe') {
        const rows = await fetchCharacters()
        const sample = rows.find((r) => r.imageUrl && /[가-힣]/.test(r.nameKo))
        return json({ count: rows.length, image: !!sample && (await checkImage(sample.imageUrl)) })
      }
      if (body.op === 'server') return json(await findServers(body.game))
      if (body.op === 'currency') return json(await findCurrencies(body.game, checkImage))
      if (body.op === 'icon') return json(await findIcon(body.game, checkImage))
      if (body.op === 'radar') return json(await radar(body.games))
      if (body.op === 'catalog') return json(await catalog(body))
      return new Response(null, { status: 400 })
    } catch (e) {
      return json({
        fault: classifyFault(String(e.message)),
        diagnostics: e.diagnostics,
        issue: e.issue,
        retryDiscovery: e.retryDiscovery,
        error: String(e.message)
          .replace(/https?:\S+/g, '[주소]')
          .replace(/[<>"'\x00-\x1f]/g, '')
          .slice(0, 120),
      })
    }
  },
}
