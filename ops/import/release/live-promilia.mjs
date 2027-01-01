// Read-only end-to-end check of the production bundle. No Supabase, admin or deploy credentials.
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { strict as assert } from 'node:assert'
import sharp from 'sharp'
import { pool } from '../common.mjs'
const token = randomUUID()
const js = readFileSync(new URL('./dist/_worker.js', import.meta.url), 'utf8').replace(
  '__RL_REQUEST_DIGEST__',
  createHash('sha256').update(token).digest('hex'),
)
const { default: worker } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'))
const info = (message) => console.log('::notice::' + message.replace(/[\r\n%]/g, ' '))
const game = {
  nameKo: '아주르 프로밀리아',
  nameEn: 'Azur Promilia',
  kind: 'character',
  slug: 'azurpromilia',
  sources: [],
  request: 'preview',
  result: {},
}
async function run(g, existing = []) {
  const body = { op: 'catalog', game: g, existing }
  for (let i = 1; i <= 12; i++) {
    const response = await worker.fetch(
      new Request('https://test.invalid/tick', {
        method: 'POST',
        headers: { 'x-catalog-token': token },
        body: JSON.stringify(body),
      }),
    )
    const reply = await response.json()
    if (reply.error) throw Error(reply.error)
    if (!reply.pending) return { ...reply, steps: i }
    body.state = reply.pending
  }
  throw Error('분할 처리 한도 초과')
}
const original = globalThis.fetch
// Log only response status and public path patterns for the two optional HTML sources.
const seen = new Set()
globalThis.fetch = async (url, init) => {
  const res = await original(url, init)
  const host = new URL(url).hostname
  if (['azurpromilia.nexon.com', 'promi.gg'].includes(host) && !seen.has(host)) {
    seen.add(host)
    const markup = await res.clone().text()
    const links = [...markup.matchAll(/href=["'](\/[a-z0-9_/-]+)["']/gi)]
      .map((m) => m[1])
      .filter((p) => /char|hero|guide|game|intro|world|main/i.test(p))
    info(
      host +
        ' HTTP ' +
        res.status +
        ' / ' +
        markup.length +
        ' chars / Korean sample ' +
        markup.includes('난향자') +
        ' / paths ' +
        [...new Set(links)].slice(0, 4).join(','),
    )
  }
  return res
}
const preview = await run(game)
const { result } = preview
info(result.evidence.map((p) => p.label + ' ' + p.status + ' ' + p.count + '건').join(' / '))
info('preview ' + result.candidates.length + ' / held ' + result.held.length + ' / steps ' + preview.steps)
assert.equal(preview.changes.length, 0)
assert.ok(result.candidates.length >= 23)
const approved = await run({ ...game, request: 'apply', result })
assert.equal(approved.result.mode, 'apply')
assert.equal(approved.changes.length, result.candidates.length)
const characters = approved.changes.map(({ metadata, nameKo, imageUrl, tier }) => ({
  id: metadata.catalogId,
  nameKo,
  imageUrl,
  tier,
}))
for (const key of ['id', 'nameKo', 'imageUrl'])
  assert.equal(new Set(characters.map((c) => c[key])).size, characters.length)
const hashes = await pool(
  characters,
  async (c) => {
    const url = new URL(c.imageUrl)
    assert.equal(url.hostname, 'raw.githubusercontent.com')
    const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(18000) })
    assert.ok(r.ok)
    const bytes = await r.arrayBuffer()
    const { data, info } = await sharp(bytes, { limitInputPixels: 16000000 })
      .raw()
      .toBuffer({ resolveWithObject: true })
    assert.ok(info.width >= 32 && info.height >= 32)
    return createHash('sha256').update(data).digest('hex')
  },
  4,
)
assert.equal(new Set(hashes).size, characters.length)
info(
  'Unique Korean names + decoded portraits ' +
    hashes.length +
    ' / simulated approval ' +
    approved.changes.length,
)
const sync = await run(
  { ...game, request: 'sync', approved_sources: [], approved_slug: game.slug, result: approved.result },
  approved.changes.map((c, i) => ({ ...c, id: String(i) })),
)
assert.equal(sync.changes.length, 0)
info('Repeat daily sync changes ' + sync.changes.length + ' / DB writes 0')
globalThis.fetch = original
if (process.argv[2])
  writeFileSync(
    process.argv[2],
    JSON.stringify({ game: game.nameKo, characters, held: result.held, evidence: result.evidence }, null, 2) +
      '\n',
  )
