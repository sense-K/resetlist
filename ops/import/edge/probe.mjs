import { fetchCharacters } from '../games/starrail.mjs'
import { sources } from '../radar.mjs'
import { download } from './net-edge.mjs'
import { compress } from './images.mjs'

// This path cannot claim jobs, notify webhooks, upload files, or modify the catalog.
export async function probe({ roster = fetchCharacters, feeds = sources, get = download } = {}) {
  const [rows, results] = await Promise.all([
    roster(),
    Promise.all(
      Object.entries(feeds).map(async ([name, read]) => {
        try {
          return [name, (await read()).length]
        } catch {
          return [name, null]
        }
      }),
    ),
  ])
  const sample = rows.find((row) => row.imageUrl && /[가-힣]/.test(row.nameKo))
  if (!sample) throw Error('한국어 도감 자료 없음')
  const bytes = await compress(await get(sample.imageUrl, 4000000))
  const radar = Object.fromEntries(results)
  const ok = results.some(([, n]) => n > 0)
  return { result: ok ? 'verified' : 'no-feeds', characters: rows.length, imageBytes: bytes.length, radar }
}
