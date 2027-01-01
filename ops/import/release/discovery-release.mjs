import { register, lookup } from './discovery-register.mjs'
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
    process.env.GITHUB_REF === 'refs/heads/ops/rl-discovery-release' && connectionString,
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
    ['catalog_payload', 'uuid', '8a0249a28289c2b8543dcb540b530d6dae0ed774c40590a80f86636fb1207e87'],
    ['catalog_finish', 'uuid,text,jsonb', '0b890f5c3940bd51535dcf08e4ce750f6855823a42583c81b97b400fd4993845'],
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
  const migration = async (probe) => {
    await db.query('begin')
    try {
      await db.query("set local lock_timeout='5s'")
      await db.query('select id from rl.catalog_http where id=1 for update')
      await checkRoutines(false)
      await db.query('alter table public."CharacterSync" add column if not exists approved_recipe jsonb')
      for (const { stmt } of routines) await db.query(stmt)
      await checkRoutines(true)
      await db.query('select rl.catalog_payload(revision) from public."CharacterSync" limit 1')
      await db.query(probe ? 'rollback' : 'commit')
    } catch (e) {
      await db.query('rollback')
      throw e
    }
  }
  await migration(true)
  report('Schema rollback rehearsal OK')
  const targets = JSON.parse(readFileSync('discovery-reviewed.json', 'utf8'))
  for (const t of targets) {
    const prior = await lookup(db, t)
    report(
      t.slug +
        ' prior game ' +
        (prior?.slug || 'missing') +
        ' active ' +
        (prior?.isActive ?? false) +
        ' characters ' +
        (prior?.n ?? 0),
    )
  }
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
          'Reviewed discovery v3',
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
        if (health.version === 'catalog-discovery-3' && (await call({ op: 'health' }, true)) === 403) {
          ready = true
          break
        }
      } catch {}
      await wait(4000)
    }
    ensure(ready, 'New protected worker not ready')
    console.log('Live discovery v3 worker ready / invalid credential HTTP 403')
  }

  stage = 'DB migration'
  await migration(false)
  await db.query("notify pgrst, 'reload schema'")
  const failures = []
  for (const t of targets) {
    stage = 'Live ' + t.slug
    try {
      await register(db, call, t, report)
    } catch (e) {
      report(
        t.slug +
          ' ' +
          (e.safe || 'SQL or connection failure') +
          ' ' +
          (String(e.code || '').match(/^[A-Z0-9_]{3,40}$/)?.[0] || ''),
      )
      failures.push(t.slug)
    }
  }
  ensure(!failures.length, 'Check ' + failures.join(','))
  ensure(
    (await one("select count(*)::int as n from cron.job where jobname='rl-catalog' and active")).n === 1,
    'Scheduled task',
  )
  report('Both games verified, automatic schedules enabled')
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
