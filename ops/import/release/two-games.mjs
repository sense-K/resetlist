import pg from 'pg'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
process.chdir(fileURLToPath(new URL('.', import.meta.url)))
const project = 'rl-catalog-e87528f3038d'
const endpoint = 'https://' + project + '.pages.dev/tick'
const { SUPABASE_DB_URL: connectionString } = process.env
const report = (msg) => console.log('::notice::' + msg)
let db,
  stage = 'preflight'
const ensure = (ok, msg) => {
  if (!ok) throw Object.assign(Error(msg), { safe: msg })
}
const one = async (q, params) => (await db.query(q, params)).rows[0]
async function connect() {
  const u = new URL(connectionString)
  ensure(
    (u.username === 'postgres.ltcibadxwkupwjikqzik' && u.hostname.endsWith('.pooler.supabase.com')) ||
      u.hostname === 'db.ltcibadxwkupwjikqzik.supabase.co',
    'unexpected database',
  )
  stage = 'DB preflight'
  u.searchParams.set('sslmode', 'verify-full')
  db = new pg.Client({ connectionString: u.href, connectionTimeoutMillis: 20000, statement_timeout: 30000 })
  try {
    await db.connect()
  } catch (e) {
    if (
      ![
        'SELF_SIGNED_CERT_IN_CHAIN',
        'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
        'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
      ].includes(e.code)
    )
      throw e
    const root = await fetch(
      'https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt',
      { redirect: 'error' },
    )
    ensure(root.ok, 'DB CA unavailable')
    u.searchParams.delete('sslmode')
    db = new pg.Client({
      connectionString: u.href,
      ssl: { ca: await root.text(), rejectUnauthorized: true },
      connectionTimeoutMillis: 20000,
      statement_timeout: 30000,
    })
    await db.connect()
  }
}
async function main() {
  ensure(process.env.GITHUB_REF === 'refs/heads/ops/rl-two-games' && connectionString, 'Invalid release')
  await connect()
  const cfg = await one(
    `select token from rl.catalog_http where id=1 and live and endpoint=$1 and exists (select from cron.job where jobname='rl-catalog' and active)`,
    [endpoint],
  )
  ensure(cfg?.token, 'Expected active catalog')

  async function call(body, bad = false) {
    const r = await fetch(endpoint, {
      method: 'POST',
      headers: { 'x-catalog-token': bad ? 'invalid' : cfg.token, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(70000),
    })
    if (bad) {
      await r.body?.cancel()
      return r.status
    }
    ensure(r.ok, 'Collector HTTP ' + r.status)
    return r.json()
  }
  const safe = (msg) =>
    String(msg || 'none')
      .replace(/https?:\S+/g, 'URL')
      .replace(/[^a-zA-Z0-9가-힣 ._/-]/g, ' ')
      .slice(0, 140)
  const select = `select s.game_id,s.enabled,s.revision,s.failures,s.request,s.lease_until,s.due,
  s.result->>'error' as error,s.result->'recovery' as recovery,s.result->>'recovered' as recovered,
  s.approved_slug=g.slug and s.approved_sources=s.sources as approved,
  md5(rl.catalog_payload(s.revision)::text) as snap,rl.catalog_payload(s.revision) as body,
  (select steps from rl.catalog_batch where revision=s.revision) as steps,
  (select state from rl.catalog_batch where revision=s.revision and snapshot=md5(rl.catalog_payload(s.revision)::text)) as cached,
  exists(select from rl.catalog_http where revision=s.revision and request_id is not null) as flight,
  s.checked, s.lease_until>now() as leased,
  (select count(*)::int from public."Character" c where c."gameId"=s.game_id and c.kind=s.kind and c."isActive") as active
  from public."CharacterSync" s join public."Game" g on g.id=s.game_id
  where g.slug=$1 and s.kind='character'`
  async function sync(slug) {
    let s = await one(select, [slug])
    ensure(s?.enabled && s.approved && s.body.game.slug === slug, 'Expected approved game')
    console.log(
      slug +
        ' before active ' +
        s.active +
        ' failures ' +
        s.failures +
        ' / ' +
        safe(s.error) +
        ' / ' +
        (s.recovery?.state || 'no recovery marker'),
    )
    report(slug+' request '+(s.request||'daily')+' leased '+!!s.leased+' flight '+s.flight+' cached steps '+(s.steps||0)+' details '+Object.keys(s.cached?.details||{}).length+' icons '+Object.keys(s.cached?.checked||{}).length+' last '+s.checked?.toISOString()+' due '+s.due.toISOString())
    ensure(!s.request || s.request==='sync','Operator request active')
    const body = s.body
    if(s.cached)body.state=s.cached
    let reply,
      steps = 0
    do {
      ensure(++steps <= 120, 'Worker batch limit')
      try {
        reply = await call(body)
      } catch (e) {
        if (!/^Collector HTTP /.test(e.safe || '')) throw e
        reply = { error: e.safe, fault: 'network' }
      }
      if (reply.pending) {
        if(steps===1)report(slug+' initial detail count '+Object.keys(reply.pending.details||{}).length+' icons '+Object.keys(reply.pending.checked||{}).length)
        body.state = reply.pending
        if (steps % 10 === 0) console.log(slug + ' step ' + steps)
      }
    } while (reply.pending)
    const r = reply.result
    if (reply.error) report(slug + ' worker error ' + safe(reply.error) + ' after ' + steps)
    else {
      ensure(
        r?.mode === 'sync' && r.source === slug && reply.sources.length === 0 && r.total > 0,
        'Unexpected source',
      )
      const ids = new Set(body.existing.map((c) => c.id))
      ensure(
        reply.changes.every((c) => !c.id || ids.has(c.id)),
        'Unexpected ID',
      )
      report(
        slug +
          ' worker ' +
          steps +
          ' batches / rows ' +
          r.total +
          ' / new ' +
          r.added.length +
          ' updates ' +
          r.updated +
          ' missing ' +
          r.missing.length +
          ' held ' +
          r.held.length +
          ' ' +
          safe([...new Set(r.held.map((x) => x.reason))].join(' ')) +
          ' images ' +
          r.imageFailures,
      )
    }
    if(reply.error && (s.steps || s.flight || s.leased))return false
    // Let an actual in-flight result finish. An idle, split task can be finished
    // from the same immutable snapshot, never replace the result of another run.
    for(let i=0;i<12;i++){
      const check=await one(select,[slug])
      if(check.revision!==s.revision){
        report(slug+' concurrent finish failures '+check.failures+' active '+check.active+' recovered '+check.recovered+' '+safe(check.error))
        return !check.failures && check.recovered==='true'
      }
      if(!check.flight && !check.leased)break
      await wait(5500)
    }
    await db.query('begin')
    try {
      await db.query("set local lock_timeout='6s'")
      const locked = await one(select + ' for update of s,g', [slug])
      ensure(
        locked.revision === s.revision &&
          locked.snap === s.snap &&
          locked.enabled &&
          locked.approved &&
          !locked.leased && !locked.flight && locked.request===s.request,
        'Concurrent update',
      )
      const result = await one('select rl.catalog_finish($1,$2,$3::jsonb) done', [
        s.revision,
        s.snap,
        JSON.stringify(reply),
      ])
      ensure(result.done === (reply.error ? 'failed' : 'ok'), 'Queue changed')
      const saved = await one(select, [slug])
      ensure(
        saved.enabled && saved.approved && saved.active === s.active + (r?.added.length || 0),
        'Roster check',
      )
      await db.query('commit')
    } catch (e) {
      await db.query('rollback')
      if (e.code)
        report(
          slug +
            ' rollback SQL ' +
            safe(e.code) +
            ' constraint ' +
            safe(e.constraint) +
            ' column ' +
            safe(e.column) +
            ' ' +
            safe(e.message),
        )
      throw e
    }
    const a = await one(select, [slug])
    report(
      slug +
        ' committed active ' +
        a.active +
        ' failures ' +
        a.failures +
        ' recovered ' +
        (a.recovered || 'false') +
        ' status ' +
        (a.recovery?.state || 'ok') +
        ' due ' +
        a.due.toISOString(),
    )
    return !reply.error && !a.recovery
  }
  const cron=await one(`select h.last_result,h.last_check,h.sent,h.request_id is not null as pending,
     coalesce((select count(*) from rl.catalog_batch),0) as batches,
     (select count(*) from public."CharacterSync" where (enabled or request is not null) and due<now()) as backlog
     from rl.catalog_http h where h.id=1`)
  report('cron '+safe(cron.last_result)+' at '+cron.last_check?.toISOString()+' pending '+cron.pending+' batches '+cron.batches+' backlog '+cron.backlog)
  let ok = true
  for (const slug of ['genshin', 'umamusume']) {
    stage = slug
    try {
      if (!(await sync(slug))) ok = false
    } catch (e) {
      ok = false
      report(slug + ' stopped ' + (e.safe || safe(e.code || e.name)))
    }
  }
  if (!ok) report('Review needed; no further requests in this run')
}
try {
  await main()
} catch (e) {
  console.log('::error::' + stage + ' ' + (e.safe || (/^[A-Z0-9_]{3,48}$/.test(e.code) ? e.code : 'failed')))
  process.exitCode = 1
} finally {
  await db?.end().catch(() => {})
}
