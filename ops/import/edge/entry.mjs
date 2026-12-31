import { probe } from './probe.mjs'
import { connect } from '../worker.mjs'
import { tick } from './tick.mjs'
import { timingSafeEqual, createHash } from 'node:crypto'
const sum = (text) => createHash('sha256').update(text).digest()
Deno.serve(async (req) => {
  const token = Deno.env.get('CATALOG_TOKEN')
  if (
    req.method !== 'POST' ||
    !token ||
    token.length < 32 ||
    !timingSafeEqual(sum(req.headers.get('x-catalog-token') || ''), sum(token))
  )
    return new Response(null, { status: 403 })
  let db
  try {
    if (req.headers.has('x-catalog-check') && req.headers.get('x-catalog-check') !== '1')
      return new Response(null, { status: 400 })
    db = await connect()
    if (req.headers.get('x-catalog-check') === '1') {
      await db.query('select id from "RadarStatus" where id=1')
      await db.query('select revision from rl.catalog_stage limit 0')
      const storage = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
      if (!storage || !Deno.env.get('SUPABASE_URL')) throw Error('storage settings')
      const bucket = await fetch(Deno.env.get('SUPABASE_URL') + '/storage/v1/bucket/rl-characters', {
        headers: { apikey: storage, Authorization: 'Bearer ' + storage },
        redirect: 'error',
      })
      if (!bucket.ok) throw Error('storage unavailable')
      await bucket.body?.cancel()
      if (req.headers.get('x-catalog-probe') === '1') return Response.json(await probe())
      return Response.json({ result: 'ready' })
    }
    const result = await tick(db)
    return Response.json({ result })
  } catch (e) {
    console.error('catalog failed', String(e.code || 'runtime').slice(0, 12))
    return new Response(null, { status: 503 })
  } finally {
    if (db) await db.end().catch(() => {})
  }
})
