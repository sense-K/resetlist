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
  ensure(process.env.GITHUB_REF === 'refs/heads/ops/rl-two-games' && connectionString, 'Invalid release')
  await connect()
  const cfg = await one(
    `select token from rl.catalog_http where id=1 and live and endpoint=$1 and exists (select from cron.job where jobname='rl-catalog' and active)`,
    [endpoint],
  )
  ensure(cfg?.token, 'Expected active catalog')

  const ddl = readFileSync('queue.sql', 'utf8')
  const hash = (src) => createHash('sha256').update(src.trim()).digest('hex')
  const routines = [
    ['catalog_finish', 'uuid,text,jsonb', 'c883d9974270b704d363a487c8876af72b26e13a688f7b4f42fe9fc6f9602daa'],
    ['catalog_dispatch', '', 'e2d3ec958da80df86e104d8a4356b7d9349db6648e1ddffca4d2a706aa3f2939'],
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
  const { isUmaStaff } = await import('../games/umamusume.mjs')
  const legacy = (
    await db.query(`select c."nameKo",c."isActive" from public."Character" c
    join public."Game" g on g.id=c."gameId" where g.slug='umamusume' and c.kind='character' and c."imageUrl" is null`)
  ).rows
  report(
    'Uma without portrait ' +
      legacy.length +
      ' active ' +
      legacy.filter((c) => c.isActive).length +
      ' staff ' +
      legacy.filter((c) => isUmaStaff(c.nameKo)).length,
  )
  ensure(
    legacy.every((c) => isUmaStaff(c.nameKo) && !c.isActive),
    'Review active Uma roster',
  )
  const issues = await db.query(`select distinct l.game,case when n.timed_out then 'timeout'
    when n.error_msg ~* 'time(d ?out|out)' then 'request timeout'
    when n.error_msg ~* 'stream|HTTP/2' then 'HTTP2 stream'
    when n.error_msg ~* 'resolv' then 'dns'
    when n.error_msg ~* 'empty|no response|nothing' then 'empty'
    when n.error_msg ~* 'recv|send|data' then 'transfer error'
    when n.error_msg is null then 'no details' else 'unclassified' end detail
    from public."ImportLog" l join net._http_response n on n.created between l."ranAt"-interval '4 min' and l."ranAt" and n.status_code is null
    where l.game in ('genshin','umamusume') and l.error='수집기 HTTP timeout' and l."ranAt">now()-interval '6 hours'`)
  for (const x of issues.rows) report(x.game + ' transport near previous failure ' + x.detail)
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
          'Resume verified batches and scope Uma roster',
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
        if (health.version === 'catalog-resume-2' && (await call({ op: 'health' }, true)) === 403) {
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
       and g.slug='genshin' limit 1 for update of s skip locked`)
    ensure(test?.revision, 'No idle profile')
    const step = await one(`select game_id from public."CharacterSync" where revision=$1`, [test.revision])
    const split = await one(
      `select rl.catalog_finish($1,md5(rl.catalog_payload($1)::text),'{"pending":{"checked":{"sample":true}}}'::jsonb) as response`,
      [test.revision],
    )
    ensure(split.response === 'pending', 'Split check')
    const result = await one(
      `select rl.catalog_finish($1,md5(rl.catalog_payload($1)::text),'{"error":"수집기 HTTP 503"}'::jsonb) as response`,
      [test.revision],
    )
    const probe = await one(
      `select enabled and failures=1 and result#>>'{recovery,state}'='retry' and due=now()+interval '5 minutes' and exists(select from rl.catalog_batch b where b.revision=s.revision and b.snapshot=md5(rl.catalog_payload(s.revision)::text)
         and b.state#>>'{checked,sample}'='true') as ok from public."CharacterSync" s where game_id=$1 and kind='character'`,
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
  report('Production resume checkpoint matched the scheduled request')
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
    report(
      slug +
        ' request ' +
        (s.request || 'daily') +
        ' leased ' +
        !!s.leased +
        ' flight ' +
        s.flight +
        ' cached steps ' +
        (s.steps || 0) +
        ' details ' +
        Object.keys(s.cached?.details || {}).length +
        ' icons ' +
        Object.keys(s.cached?.checked || {}).length +
        ' last ' +
        s.checked?.toISOString() +
        ' due ' +
        s.due.toISOString(),
    )
    ensure(!s.request || s.request === 'sync', 'Operator request active')
    const body = s.body
    ensure(!s.leased && !s.flight && !s.steps, 'Concurrent sync')
    // Start from a fresh list even if the last weekly audit just succeeded.
    body.game.result.audited = null
    let reply,
      steps = 0
    do {
      ensure(++steps <= 120, 'Worker batch limit')
      for (let attempt = 0; ; attempt++) {
        try {
          reply = await call(body)
          if (reply.fault !== 'network' || attempt >= 2) break
        } catch (e) {
          if (attempt >= 2 || (e.safe && !/^Collector HTTP (5|429)/.test(e.safe))) throw e
        }
        await wait(2500 * (attempt + 1))
      }
      if (reply.pending) {
        if (steps === 1)
          report(
            slug +
              ' initial detail count ' +
              Object.keys(reply.pending.details || {}).length +
              ' icons ' +
              Object.keys(reply.pending.checked || {}).length,
          )
        body.state = reply.pending
        if (steps % 10 === 0)
          report(slug + ' step ' + steps + ' icons ' + Object.keys(reply.pending.checked || {}).length)
      }
    } while (reply.pending)
    const r = reply.result
    if (reply.error) report(slug + ' worker error ' + safe(reply.error) + ' after ' + steps)
    else {
      ensure(
        r?.mode === 'sync' && r.source === slug && reply.sources.length === 0 && r.total > 0,
        'Unexpected source',
      )
      if (r.held.length) report(slug + ' held ' + safe(r.held.map((c) => c.name).join(' ')))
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
    ensure(
      !reply.error &&
        r.total === s.active &&
        !r.held.length &&
        !r.missing.length &&
        !r.imageFailures &&
        !r.added.length,
      'Full roster check',
    )
    // Let an actual in-flight result finish. An idle, split task can be finished
    // from the same immutable snapshot, never replace the result of another run.
    for (let i = 0; i < 12; i++) {
      const check = await one(select, [slug])
      if (check.revision !== s.revision) {
        report(
          slug +
            ' concurrent finish failures ' +
            check.failures +
            ' active ' +
            check.active +
            ' recovered ' +
            check.recovered +
            ' ' +
            safe(check.error),
        )
        return !check.failures && check.recovered === 'true'
      }
      if (!check.flight && !check.leased) break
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
          !locked.leased &&
          !locked.flight &&
          locked.request === s.request,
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
    return !a.failures && !a.recovery && a.active === s.active && (!s.recovery || a.recovered === 'true')
  }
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
  ensure(ok, 'Review live checks')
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
