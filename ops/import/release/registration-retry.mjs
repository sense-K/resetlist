// Retries are confined to read-only worker calls before catalog_finish, never DB writes.
import { setTimeout as wait } from 'node:timers/promises'
export function reliableRead(call, report, manifest, pause = wait) {
  const portraits = new Set(manifest.characters.map((c) => c.imageUrl))
  return async function read(body) {
    for (let attempt = 1; attempt <= 4; attempt++) {
      let reply
      try {
        reply = await call(body)
      } catch (e) {
        if (attempt === 4) throw e
        report('Worker request interrupted, retry ' + attempt)
        await pause(3000 * attempt)
        continue
      }
      const result = reply.result
      const reason = reply.error
        ? /^실버 팰리스 (출시 명단|한국어 도감|플레이 가능 캐릭터) 조회 실패$/.test(reply.error)
          ? reply.error
          : 'worker error'
        : result?.held?.some((c) => c.reason === '이미지 재시도')
          ? 'portrait unavailable'
          : reply.pending &&
              Object.entries(reply.pending.checked || {}).some(([url, ok]) => !ok && portraits.has(url))
            ? 'portrait range request failed'
            : result?.source && result.source !== 'silverpalace'
              ? 'unexpected source'
              : null
      if (!reason) return reply
      if (attempt < 4) {
        report(reason + ' / retry ' + attempt)
        await pause(3000 * attempt)
        continue
      }
      // The release manifest is created only after full decoding and pixel
      // deduplication of all 21 images, then checked against the reviewed URLs.
      // Reuse those checks if the worker could not read a partial HTTP range.
      if (reason.startsWith('portrait ') && body.game.request && !body.existing.length) {
        report('Using fully decoded portraits for ' + body.game.request)
        return call({
          ...body,
          state: { ...body.state, checked: Object.fromEntries([...portraits].map((url) => [url, true])) },
        })
      }
      throw Object.assign(Error(reason), { safe: reason })
    }
  }
}
