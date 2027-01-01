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
  await checkRoutines(true)
  const targets = JSON.parse(readFileSync('discovery-reviewed.json', 'utf8'))
  const prior = await lookup(db, targets[1])
  ensure(prior?.slug === 'game-1xneo2q' && !prior.isActive, 'GFL2 draft changed')
  const st = await lookup(db, targets[0])
  ensure(st?.n === 44 && st.enabled, 'Stella changed')
  report('Stella 44 enabled / GFL2 prior ' + prior.n)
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
        if (health.version === 'catalog-discovery-3.2' && (await call({ op: 'health' }, true)) === 403) {
          ready = true
          break
        }
      } catch {}
      await wait(4000)
    }
    ensure(ready, 'New protected worker not ready')
    console.log('Live discovery v3 worker ready / invalid credential HTTP 403')
  }

  stage = 'GFL2'
  await register(db, call, targets[1], report)
  const both = await db.query(
    `select g.slug,g."isActive",s.enabled,s.failures,
    (select count(*) from public."Server" where "gameId"=g.id and "isActive") servers,
    (select count(*) from public."Currency" where "gameId"=g.id and "isActive") currencies,
    (select count(*) from public."Character" where "gameId"=g.id and "isActive" and "imageUrl" is not null) chars,
    (select count(*) from rl.inventory_jobs where game_id=g.id and issue is null) jobs
    from public."Game" g join public."CharacterSync" s on s.game_id=g.id and s.kind='character'
    where g.id=any($1)`,
    [[st.id, prior.id]],
  )
  for (const x of both.rows)
    report(
      [
        x.slug,
        'public',
        x.isActive,
        'auto',
        x.enabled,
        'failures',
        x.failures,
        'chars',
        x.chars,
        'servers',
        x.servers,
        'currencies',
        x.currencies,
        'schedules',
        x.jobs,
      ].join(' '),
    )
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
