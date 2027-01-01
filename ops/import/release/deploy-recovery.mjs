import pg from 'pg'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
process.chdir(fileURLToPath(new URL('.', import.meta.url)))
const project = 'rl-catalog-e87528f3038d'
const endpoint = 'https://' + project + '.pages.dev/tick'
const {
  SUPABASE_DB_URL: connectionString,
  CLOUDFLARE_ACCOUNT_ID: account,
  CLOUDFLARE_API_TOKEN: cf,
} = process.env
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
  ensure(process.env.GITHUB_REF === 'refs/heads/ops/rl-recovery' && connectionString, 'Invalid release')
  await connect()
  const cfg = await one(
    `select token from rl.catalog_http where id=1 and live and endpoint=$1 and exists (select from cron.job where jobname='rl-catalog' and active)`,
    [endpoint],
  )
  ensure(cfg?.token, 'Expected active catalog')

  const ddl = readFileSync('queue.sql', 'utf8')
  const hash = (src) => createHash('sha256').update(src.trim()).digest('hex')
  const routines = [
    ['catalog_finish', 'uuid,text,jsonb', '4c208b49aedf4f6a852b33121d51ab5253c0d5a54633cb02f9045efd6631b0f0'],
    ['catalog_dispatch', '', 'b4d996f804dd9f868e7bad57acfb9a935ac744d5cb54415da2394fbdf793604b'],
  ].map(([name, args, baseline]) => {
    const prefix = 'create or replace function rl.' + name + '('
    const stmt = prefix + ddl.split(prefix)[1].split('$$;')[0] + '$$;'
    return { signature: 'rl.' + name + '(' + args + ')', baseline, stmt, expected: hash(stmt.split('$$')[1]) }
  })
  const checkRoutines = async (updated) => {
    for (const { signature, expected, baseline } of routines) {
      const row = await one('select prosrc from pg_proc where oid=$1::regprocedure', [signature])
      const actual = hash(row.prosrc)
      ensure(actual === expected || (!updated && actual === baseline), 'Unexpected routine ' + signature)
    }
  }
  await checkRoutines(false)
  const baseline = await one(`select count(*)::int total,count(*) filter(where enabled)::int active,
    count(*) filter(where enabled and failures>0)::int failing from public."CharacterSync"`)
  report(
    'Before deployment profiles ' +
      baseline.total +
      ' / active ' +
      baseline.active +
      ' / existing failed active ' +
      baseline.failing,
  )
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
  {
    stage = 'Update collector'
    const file = 'dist/_worker.js',
      src = readFileSync(file, 'utf8')
    ensure(src.split('__RL_REQUEST_DIGEST__').length === 2 && account && cf, 'Configuration')
    writeFileSync(
      file,
      src.replace('__RL_REQUEST_DIGEST__', createHash('sha256').update(cfg.token).digest('hex')),
    )
    try {
      const res = spawnSync(
        './node_modules/.bin/wrangler',
        [
          'pages',
          'deploy',
          'dist',
          '--no-bundle',
          '--project-name',
          project,
          '--branch',
          'main',
          '--commit-dirty=true',
          '--commit-message',
          'Automatic recovery',
        ],
        {
          timeout: 110000,
          encoding: 'utf8',
          env: {
            PATH: process.env.PATH,
            HOME: process.env.HOME,
            CI: 'true',
            WRANGLER_SEND_METRICS: 'false',
            CLOUDFLARE_ACCOUNT_ID: account,
            CLOUDFLARE_API_TOKEN: cf,
          },
        },
      )
      ensure(
        res.status === 0,
        'Wrangler status ' + Number(res.status) + ' ' + (String(res.stderr).match(/code:\s*\d+/)?.[0] || ''),
      )
    } finally {
      writeFileSync(file, src)
    }
    stage = 'Live worker readiness'

    let ready = false
    for (let n = 0; n < 20; n++) {
      try {
        const health = await call({ op: 'health' })
        if (health.version === 'catalog-recovery-1' && (await call({ op: 'health' }, true)) === 403) {
          ready = true
          break
        }
      } catch {}
      await wait(4000)
    }
    ensure(ready, 'New protected worker not ready')
    report('Live recovery worker ready / invalid credential HTTP 403')
  }
  stage = 'Upgrade scheduler'
  await db.query('begin')
  try {
    await db.query("set local lock_timeout='6s'")
    await db.query('select id from rl.catalog_http where id=1 for update')
    await checkRoutines(false)
    for (const { stmt } of routines) await db.query(stmt)
    await checkRoutines(true)
    // Check a retry against a real profile inside a savepoint. No dispatch,
    // character change, user-visible log or pending request survives the probe.
    await db.query('savepoint check_schedule')
    const test =
      await one(`select s.revision from public."CharacterSync" s join public."Game" g on g.id=s.game_id
      where s.enabled and s.request is null and s.lease_until is null and s.failures=0
       and s.kind='character' and s.approved_slug=g.slug and s.approved_sources=s.sources
       order by (g.slug='silverpalace') desc limit 1 for update of s skip locked`)
    ensure(test?.revision, 'No idle profile')
    const step = await one(`select game_id from public."CharacterSync" where revision=$1`, [test.revision])
    const result = await one(
      `select rl.catalog_finish($1,md5(rl.catalog_payload($1)::text),'{"error":"수집기 HTTP 503"}'::jsonb) as response`,
      [test.revision],
    )
    const probe = await one(
      `select enabled and failures=1 and result#>>'{recovery,state}'='retry' and due=now()+interval '5 minutes' as ok from public."CharacterSync" where game_id=$1 and kind='character'`,
      [step.game_id],
    )
    ensure(result.response === 'failed' && probe.ok, 'Retry check')
    await db.query('rollback to check_schedule')
    ensure(
      (await one('select failures from public."CharacterSync" where revision=$1', [test.revision]))
        ?.failures === 0,
      'Savepoint',
    )
    await db.query('commit')
  } catch (e) {
    await db.query('rollback')
    throw e
  }
  stage = 'Production readback'
  await checkRoutines(true)
  const state = await one(`select count(*)::int jobs from cron.job where active and jobname='rl-catalog'`)
  ensure(state.jobs === 1, 'Cron')
  report('Two functions updated / simulated HTTP 503 scheduled +5m, probe rolled back / 1 active Cron job')
  // A stateless request from live data only. The production cron is the sole writer.
  const sample =
    await one(`select rl.catalog_payload(s.revision) body from public."CharacterSync" s join public."Game" g on g.id=s.game_id
    where s.kind='character' and g.slug='silverpalace' and g."isActive" and s.enabled`)
  ensure(sample?.body?.existing?.length >= 21, 'Missing Silver Palace roster')
  const body = sample.body
  body.game.request = 'preview'
  let live
  for (let n = 0; n < 3; n++) {
    try {
      live = await call(body)
      if (live.result?.source === 'silverpalace' && live.result.total >= 21 && !live.changes.length) break
    } catch {}
    await wait(3500)
  }
  if (live?.result?.source === 'silverpalace' && !live.changes?.length)
    report(
      'Live Silver Palace read-only preview ' +
        live.result.total +
        ' / stored ' +
        body.existing.length +
        ' / image failures ' +
        live.result.imageFailures,
    )
  else report('Live roster upstream unavailable, preview not verified')
  const failed =
    await db.query(`select g.slug,s.kind,s.failures from public."CharacterSync" s join public."Game" g on g.id=s.game_id
    where s.enabled and s.failures>0 and g.slug ~ '^[a-z0-9_-]{1,60}$' limit 8`)
  if (failed.rows.length)
    report(
      'Previous active failures awaiting daily sync ' +
        failed.rows.map((x) => x.slug + '-' + x.kind + '(' + x.failures + ')').join(', '),
    )
}
try {
  await main()
} catch (e) {
  const code = /^[A-Z0-9_]{3,48}$/.test(e.code) ? e.code : ''
  console.log('::error::' + stage + ' ' + (e.safe || code || 'failed'))
  process.exitCode = 1
} finally {
  await db?.end().catch(() => {})
}
