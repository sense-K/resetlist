// Public-source integration exercise. Queue, approval and writes stay in a
// temporary database. No credentials, deployed endpoint or GitHub Actions.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fixture, currencyFixture } from '../test/db.mjs'
const token = randomUUID()
const js = readFileSync(new URL('./dist/_worker.js', import.meta.url), 'utf8').replace(
  '__RL_REQUEST_DIGEST__',
  createHash('sha256').update(token).digest('hex'),
)
const { default: worker } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'))
const oneOf = async (db, q) => (await db.query(q)).rows[0]
const games = process.argv.slice(2)
const defaults = !games.length
if (defaults) games.push('스타세이비어', '소녀전선2', '이터널 리턴', '스텔라소라', '애니모')
for (const [index, title] of games.entries()) {
  const db = await fixture()
  try {
    await currencyFixture(db)
    await db.exec('update "RadarStatus" set due=now()+interval \'1 day\'')
    await db.query("select rl_catalog_create($1,'{}','{}',true)", [
      { slug: 'game-test-' + index, nameKo: title, nameEn: title },
    ])
    await db.exec('select rl.catalog_dispatch()')
    const one = (q) => oneOf(db, q)
    let preview
    for (const mode of ['preview', 'apply', 'sync']) {
      if (mode === 'apply')
        await db.exec(
          `select rl_catalog_request(game_id,'apply',sources,kind,result->>'token') from "CharacterSync";select rl.catalog_dispatch();`,
        )
      if (mode === 'sync') await db.exec(`update "CharacterSync" set due=now();select rl.catalog_dispatch();`)
      let batches = 0
      while (++batches <= 200) {
        const q = await one('select n.* from net.queue n join rl.catalog_http h on n.id=h.request_id')
        assert.equal(q.body.op, 'catalog')
        const response = await worker.fetch(
          new Request('https://test.invalid/tick', {
            method: 'POST',
            headers: { 'x-catalog-token': token },
            body: JSON.stringify(q.body),
          }),
        )
        const payload = await response.json()
        await db.query('insert into net._http_response values($1,200,$2)', [q.id, JSON.stringify(payload)])
        await db.exec('select rl.catalog_dispatch()')
        const { last_result } = await one('select last_result from rl.catalog_http')
        if (last_result === 'pending') continue
        if (last_result !== 'ok' && mode !== 'preview') throw Error(payload.error || last_result)
        break
      }
      assert.ok(batches <= 200)
      const { result, enabled, request, approved_recipe } = await one('select * from "CharacterSync"')
      const stats = await one(
        `select count(*)::int as n,count(distinct "imageUrl")::int as pics, count(distinct "nameKo")::int as names from "Character"`,
      )
      console.log(
        JSON.stringify({
          title,
          mode,
          batches,
          enabled,
          request,
          ...stats,
          source: result.source,
          by: result.recipe?.by,
          reused: result.reused,
          total: result.total,
          held: result.held?.length,
          issue: result.error,
          retry: result.recovery?.state,
          changes: result.candidates?.length,
          items: mode === 'preview' ? result.candidates?.map((c) => c.name) : undefined,
        }),
      )
      if (mode === 'preview' && result.error) {
        if (defaults && index < 4) throw Error(result.error)
        assert.equal(stats.n, 0)
        assert.equal(enabled, false)
        assert.equal(request, 'preview')
        assert.equal(result.recovery?.state, 'retry')
        break
      }
      assert.equal(result.mode, mode)
      if (mode === 'preview') {
        if (defaults && index < 3) assert.ok(result.recipe, 'expected a reusable mapping')
        preview = result.candidates.length
        assert.ok(preview > 0)
        assert.equal(stats.n, 0)
        assert.equal(enabled, false)
      } else {
        if (result.recipe) {
          assert.equal(result.reused, true)
          assert.deepEqual(approved_recipe, result.recipe)
        }
        assert.equal(enabled, true)
        assert.equal(stats.n, preview)
        assert.equal(stats.pics, preview)
        assert.equal(stats.names, preview)
        if (mode === 'sync') assert.equal(result.added.length, 0)
      }
    }
  } catch (e) {
    console.error(title, String(e.message).slice(0, 200))
    process.exitCode = 1
  } finally {
    await db.close()
  }
}
