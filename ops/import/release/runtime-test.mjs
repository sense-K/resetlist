import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const token = 'runtime-test'
const js = readFileSync('dist/_worker.js', 'utf8').replace(
  '__RL_REQUEST_DIGEST__',
  createHash('sha256').update(token).digest('hex'),
)
const mf = new Miniflare(
  convertV4MiniflareOptions({
    name: 'check',
    modules: true,
    script: js,
    compatibilityDate: '2025-09-01',
    outboundService: async (req) => {
      if (req.url.endsWith('/utility/uid.py'))
        return new Response('STARRAIL_SERVER_RANGE: Mapping = { "prod_official_asia": ("8",) }')
      if (req.url.endsWith('/WikiOutput/items.json')) {
        assert.equal(req.headers.get('range'), 'bytes=0-131071')
        const item = {
          id: 770002,
          names: { ko: '리액터 결정' },
          type: { names: { en: 'Currency' } },
          icon: '/icons/Item_L/icon_item_770002.png',
        }
        return new Response(JSON.stringify({ items: [item], extra: 'a'.repeat(180000) }))
      }
      if (req.url.endsWith('.webp'))
        return new Response('RIFF1234WEBP', { headers: { 'content-type': 'image/webp' } })
      if (req.url.includes('characters.json'))
        return Response.json({ 501: { name: '별빛', rarity: 5, preview: 'star.png' } })
      if (req.url.endsWith('.png'))
        return new Response(Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]), {
          headers: { 'content-type': 'image/png' },
        })
      return Response.json({ games: [], results: [], results_html: '' })
    },
  }),
)
try {
  const check = async (body) =>
    (
      await mf.dispatchFetch('https://test.pages.dev/tick', {
        method: 'POST',
        headers: { 'x-catalog-token': token },
        body: JSON.stringify(body),
      })
    ).json()
  const r = await check({ op: 'probe' })
  console.log('Workerd', r)
  assert.ok(r.image)
  const server = await check({ op: 'server', game: { slug: 'starrail' } })
  assert.equal(server.candidates?.[0].nameKo, '아시아', server.error)
  const silver = await check({ op: 'currency', game: { slug: 'silver-palace' } })
  assert.equal(silver.candidates?.[0].nameKo, '리액터 결정', silver.error)
  assert.match(silver.candidates[0].imageUrl, /770002.webp$/)
  const c = await check({
    op: 'catalog',
    game: { slug: 'starrail', kind: 'character', request: 'preview', result: {}, sources: [] },
    existing: [],
  })
  assert.equal(c.result?.total, 1, c.error)
  assert.equal(c.result.candidates.length, 1)
} finally {
  await mf.dispose()
}
