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
  ensure(
    process.env.GITHUB_REF === 'refs/heads/ops/rl-inventory-release' && connectionString,
    'Invalid release',
  )
  await connect()
  const cfg = await one(
    `select token from rl.catalog_http where id=1 and live and endpoint=$1 and exists (select from cron.job where jobname='rl-catalog' and active)`,
    [endpoint],
  )
  ensure(cfg?.token, 'Expected active catalog')

  const ddl = readFileSync('queue.sql', 'utf8')
  const hash = (src) => createHash('sha256').update(src.trim()).digest('hex')
  const routines = [
    ['catalog_dispatch', '', 'a493626761fb9d4270fe389136f3e8e706d683fbb1ebb8204c1d150b9fb9165e'],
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
  await checkRoutines(true)

  const migration = readFileSync('currency.sql', 'utf8')
  const games = (await db.query('select id,slug,"nameKo","isActive" from public."Game" order by slug')).rows
  ensure(games.length > 0 && games.length <= 200, 'Unexpected catalog size')
  const ids = games.map((g) => g.id)
  const runMigration = async (probe) => {
    await db.query('begin')
    try {
      await db.query("set local lock_timeout='5s'")
      await db.query('select id from rl.catalog_http where id=1 for update')
      await checkRoutines(true)
      await db.query(migration)

      await checkRoutines(true)
      await db.query(
        `insert into rl.inventory_jobs(game_id,resource)
        select g.id,r from public."Game" g cross join unnest(array['server','currency']) r
        where g.id=any($1) on conflict(game_id,resource) do update set due=now(), attempts=0
        where rl.inventory_jobs.request_id is null`,
        [ids],
      )
      const test = await one(
        `select count(*)::int total,
        has_function_privilege('authenticated','public.rl_server_admin(text,text,jsonb)','execute') and
        not has_function_privilege('anon','public.rl_server_admin(text,text,jsonb)','execute') and
        not has_function_privilege('anon','public.rl_currency_admin(text,text,jsonb)','execute') and
        not has_table_privilege('authenticated','rl.inventory_jobs','select') and
        not has_table_privilege('anon','rl.inventory_jobs','select') as protected
        from rl.inventory_jobs where game_id=any($1)`,
        [ids],
      )
      ensure(test.total === games.length * 2 && test.protected, 'Inventory permissions or coverage')
      await db.query('select rl.server_rows(id),rl.currency_rows(id) from public."Game" limit 1')
      await db.query(probe ? 'rollback' : 'commit')
    } catch (e) {
      await db.query('rollback')
      throw e
    }
  }
  stage = 'Schema rehearsal'
  await runMigration(true)
  report('Rollback probe passed / roles checked / ' + games.length + ' games')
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
          'Inventory v2 source expansion',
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
        if (health.version === 'catalog-inventory-2' && (await call({ op: 'health' }, true)) === 403) {
          ready = true
          break
        }
      } catch {}
      await wait(4000)
    }
    ensure(ready, 'New protected worker not ready')
    console.log('Live inventory v2 worker ready / invalid credential HTTP 403')
  }

  stage = 'Deploy database'
  const cutoff = (await one('select clock_timestamp()::text as t')).t
  await runMigration(false)
  await checkRoutines(true)
  await db.query("notify pgrst, 'reload schema'")
  console.log('Inventory installed, ' + games.length + ' games queued for both resources')
  stage = 'Run live discovery'
  const requests = new Map()
  const oldRequests = (
    await db.query(
      'select game_id,resource from rl.inventory_jobs where game_id=any($1) and sent<$2::timestamptz and request_id is not null',
      [ids, cutoff],
    )
  ).rows
  for (const job of oldRequests) {
    for (let i = 0; i < 65; i++) {
      const state = await one(
        'select request_id,due<=now() as ready from rl.inventory_jobs where game_id=$1 and resource=$2',
        [job.game_id, job.resource],
      )
      if (!state.request_id) break
      if (state.ready) await db.query('select rl.inventory_tick($1)', [job.resource])
      await wait(2000)
    }
    await db.query(
      'update rl.inventory_jobs set due=now() where game_id=$1 and resource=$2 and request_id is null',
      [job.game_id, job.resource],
    )
  }
  const snapshot = async () =>
    (
      await db.query(
        `select j.game_id,j.resource,j.request_id,j.attempts,j.checked,j.due,
      j.issue,j.candidates,j.found_count,j.due<=now() as ready, j.due>now() and j.request_id is null and j.checked >= $2::timestamptz as finished,
      (select count(*)::int from jsonb_object_keys(j.candidates)) pending
      from rl.inventory_jobs j where j.game_id=any($1) order by game_id,resource`,
        [ids, cutoff],
      )
    ).rows
  const start = Date.now()
  let retried = false
  let states
  for (;;) {
    states = await snapshot()
    for (const s of states) if (s.request_id) requests.set(s.game_id + '/' + s.resource, s.request_id)
    if (states.every((s) => s.finished)) {
      if (!retried && states.some((s) => s.attempts || !s.found_count) && Date.now() - start < 190000) {
        retried = true
        await db.query(
          `update rl.inventory_jobs set due=now() where game_id=any($1) and request_id is null and (attempts>0 or found_count=0)`,
          [ids],
        )
        await wait(2500)
        continue
      }
      break
    }
    if (Date.now() - start > 315000) break
    for (const resource of ['server', 'currency']) {
      const due = states.filter((s) => s.resource === resource && s.ready).length
      if (due)
        await db.query('select rl.inventory_tick($1) from generate_series(1,$2::int)', [
          resource,
          Math.min(3, due),
        ])
    }
    await wait(2300)
  }
  stage = 'Production readback'
  const responses = (
    await db.query(
      `select id,status_code,timed_out,case when octet_length(content)<65536 then content end as body
    from net._http_response where id=any($1::bigint[])`,
      [Array.from(requests.values())],
    )
  ).rows
  const registered = (
    await db.query(
      `select id,
      (select count(*)::int from public."Server" s where s."gameId"=g.id and s."isActive") servers,
      (select count(*)::int from public."Currency" c where c."gameId"=g.id and c."isActive") currencies
      from public."Game" g where id=any($1)`,
      [ids],
    )
  ).rows
  const clean = (v) =>
    String(v || '')
      .replace(/[^가-힣a-zA-Z0-9._· ()-]/g, '')
      .slice(0, 60)
  const output = []
  for (const g of games) {
    const counts = registered.find((r) => r.id === g.id)
    const row = g.isActive
      ? { slug: clean(g.slug), game: clean(g.nameKo) }
      : { slug: 'draft', game: '비공개' }
    for (const r of ['server', 'currency']) {
      const s = states.find((x) => x.game_id === g.id && x.resource === r)
      const res = responses.find((n) => n.id === requests.get(g.id + '/' + r))
      let body
      try {
        body = JSON.parse(res?.body)
      } catch {}
      const status = !s.finished
        ? 'waiting'
        : s.attempts
          ? res?.timed_out
            ? 'timeout'
            : res?.status_code !== 200
              ? 'http-' + Number(res?.status_code || 0)
              : /출처 조회 실패/.test(body?.error)
                ? 'source'
                : 'error'
          : s.found_count
            ? 'found'
            : 'empty'
      row[r] = {
        status,
        active: r === 'server' ? counts.servers : counts.currencies,
        found: s.attempts ? null : s.found_count,
        issue: clean(s.issue),
        checked: s.checked,
        review: g.isActive
          ? Object.values(s.candidates).map((x) => clean(x.nameKo) + (x.kind === 'edition' ? '*' : ''))
          : [],
        pending: s.pending,
        due: s.due,
        items: ((g.isActive && body?.candidates) || [])
          .slice(0, 64)
          .map((x) => clean(x.nameKo) + (x.kind === 'edition' ? '*' : '')),
      }
    }
    output.push(row)
  }
  ensure(
    states.length === games.length * 2 && states.every((s) => s.finished && s.checked),
    'Unfinished discovery',
  )
  for (let i = 0; i < output.length; i += 4) report('InventoryV2 ' + JSON.stringify(output.slice(i, i + 4)))
  for (const r of ['server', 'currency']) {
    const part = states.filter((s) => s.resource === r)
    console.log(
      r +
        ' jobs ' +
        part.length +
        ' / found ' +
        part.filter((s) => s.found_count && !s.attempts).length +
        ' / empty ' +
        part.filter((s) => !s.found_count && !s.attempts).length +
        ' / retries ' +
        part.filter((s) => s.attempts).length +
        ' / pending ' +
        part.reduce((a, s) => a + s.pending, 0),
    )
    ensure(
      part.some((s) => !s.attempts && s.found_count),
      'No results for ' + r,
    )
  }
  ensure(
    (await one("select count(*)::int as n from cron.job where jobname='rl-catalog' and active")).n === 1,
    'Scheduled task',
  )
  report('All live jobs checked / existing cron active / no auto approvals')
}
try {
  await main()
} catch (e) {
  const code = /^[A-Z0-9_]{3,48}$/.test(e.code) ? e.code : ''
  if (code && /^[0-9A-Z]{5}$/.test(code))
    console.log(
      'Schema check',
      code,
      [e.table, e.column, e.constraint, e.position]
        .map((x) => String(x || '').replace(/[^A-Za-z0-9_]/g, ''))
        .join(' '),
    )
  console.log('::error::' + stage + ' ' + (e.safe || code || 'failed'))
  process.exitCode = 1
} finally {
  await db?.end().catch(() => {})
}
