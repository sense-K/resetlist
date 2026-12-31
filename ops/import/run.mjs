// CLI compatibility. Import only drains enabled due jobs and explicit admin requests.
import { connect, prepare, drain } from './worker.mjs'
const { GAME, MODE = 'probe' } = process.env
if (!GAME || !['import', 'probe'].includes(MODE)) throw Error('GAME, MODE 확인 필요')
const slug = GAME === 'all' ? null : GAME === 'umamusume-support' ? 'umamusume' : GAME
const db = await connect()
try {
  if (MODE === 'import') process.exitCode = (await drain(db, slug)) ? 1 : 0
  else {
    const { rows } = await db.query(
      `select s.*,g."nameKo",g."nameEn",g.slug from "CharacterSync" s join "Game" g on g.id=s.game_id
      where ($1::text is null or g.slug=$1)`,
      [slug],
    )
    if (!rows.length) throw Error('대상 없음')
    for (const g of rows) {
      const { result: r } = await prepare(db, { ...g, request: 'preview' })
      console.log(g.slug, g.kind, {
        total: r.total,
        candidates: r.candidates.length,
        held: r.held.length,
        missing: r.missing.length,
      })
    }
  }
} finally {
  await db.end()
}
