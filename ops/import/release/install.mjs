// One-time provisioning. No account or database credential is embedded in the worker.
import pg from 'pg'
import { randomBytes, createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
process.chdir(fileURLToPath(new URL('.', import.meta.url)))
const {
  CLOUDFLARE_ACCOUNT_ID: account,
  CLOUDFLARE_API_TOKEN: cf,
  SUPABASE_DB_URL: connectionString,
} = process.env
const run = process.env.GITHUB_RUN_ID
const token = randomBytes(32).toString('hex')
let stage = 'Configuration',
  db,
  scheduled = false,
  success = false
const note = (msg) => console.log('::notice::' + msg)
function ensure(ok, msg) {
  if (!ok) throw Object.assign(new Error('check'), { safe: msg })
}
const one = async (q, args) => (await db.query(q, args)).rows[0]
async function cloud(path, body) {
  const res = await fetch(
    'https://api.cloudflare.com/client/v4/accounts/' + account + '/pages/projects' + path,
    {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + cf, 'content-type': 'application/json' },
      redirect: 'error',
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30000),
    },
  )
  const data = await res.json()
  ensure(res.ok && data.success, 'Pages HTTP ' + res.status + ' code ' + Number(data.errors?.[0]?.code))
  return data.result
}
async function deploy() {
  stage = 'Create isolated Pages project'
  const name = 'rl-catalog-' + randomBytes(6).toString('hex')
  const created = await cloud('', {
    name,
    production_branch: 'main',
    deployment_configs: {
      production: { compatibility_date: '2025-09-01' },
      preview: { compatibility_date: '2025-09-01' },
    },
  })
  ensure(created.name === name, 'unexpected project')
  note('Created ' + name)
  stage = 'Publish collector only'
  const path = 'dist/_worker.js'
  const src = readFileSync(path, 'utf8')
  ensure(src.split('__RL_REQUEST_DIGEST__').length === 2, 'build marker')
  writeFileSync(path, src.replace('__RL_REQUEST_DIGEST__', createHash('sha256').update(token).digest('hex')))
  try {
    for (let i = 0; i < 2; i++) {
      const { status, stderr, stdout } = spawnSync(
        './node_modules/.bin/wrangler',
        [
          'pages',
          'deploy',
          'dist',
          '--no-bundle',
          '--project-name',
          name,
          '--branch',
          'main',
          '--commit-dirty=true',
          '--commit-message',
          'Catalog runtime',
        ],
        {
          timeout: 85000,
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
      if (status === 0) break
      const code = (String(stderr) + String(stdout)).match(/code:\s*(\d+)/)?.[1]
      if (i) ensure(false, 'wrangler status ' + Number(status) + ' code ' + Number(code))
      await wait(5000)
    }
  } finally {
    writeFileSync(path, src)
  }
  for (let i = 0; i < 12; i++) {
    const project = await cloud('/' + name)
    if (
      project.canonical_deployment?.latest_stage?.status === 'success' ||
      project.latest_deployment?.latest_stage?.status === 'success'
    ) {
      ensure(/^[a-z0-9-]+\.pages\.dev$/.test(project.subdomain), 'project host')
      return 'https://' + project.subdomain + '/tick'
    }
    await wait(3000)
  }
  ensure(false, 'Pages activation timed out')
}
async function call(url, body, credential = token) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'x-catalog-token': credential, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(65000),
  })
  if (credential !== token) {
    await r.body?.cancel()
    return r.status
  }
  if (!r.ok) return { error: 'HTTP ' + r.status, status: r.status }
  return r.json()
}
async function preview(url, slug) {
  const data = await one(
    `select rl.catalog_payload(s.revision) as body from public."CharacterSync" s join public."Game" g on g.id=s.game_id where g.slug=$1 limit 1`,
    [slug],
  )
  if (!data?.body) {
    note(slug + ' profile missing')
    return false
  }
  const body = data.body
  body.game.request = 'preview'
  for (let n = 0; n < 10; n++) {
    const reply = await call(url, body)
    if (reply.pending) {
      body.state = reply.pending
      continue
    }
    const ok = reply.result?.mode === 'preview' && reply.result.total > 0 && reply.changes?.length === 0
    note(
      slug +
        ' read only: roster ' +
        Number(reply.result?.total || 0) +
        ', existing ' +
        Number(reply.result?.existing || 0) +
        ', held ' +
        Number(reply.result?.held?.length || 0) +
        ', candidates ' +
        Number(reply.result?.candidates?.length || 0) +
        ', HTTP ' +
        (reply.status || 200),
    )
    if (ok && slug === 'starrail') {
      await db.query('begin')
      try {
        const { revision } = await one(
          `update public."CharacterSync" set request='preview' where game_id=(select id from public."Game" where slug='starrail') and kind='character' returning revision`,
        )
        const { test } = await one(
          'select rl.catalog_finish($1,md5(rl.catalog_payload($1)::text),$2::jsonb) as test',
          [revision, JSON.stringify(reply)],
        )
        ensure(test === 'ok', 'preview validation')
        note('Preview DB write verified inside rollback')
      } finally {
        await db.query('rollback')
      }
    }
    return ok
  }
  note(slug + ' still processing after 10 batches')
  return false
}
async function main() {
  ensure(run && account && cf && connectionString, 'Missing GitHub configuration')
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
  const initial = await one(`select exists(select from cron.job where jobname='rl-catalog') as busy,
  exists(select from public."RadarStatus" where id=1) as radar,
  (select count(*) from public."CharacterSync" where enabled) as enabled,
  (select count(*) from public."CharacterSync" where request='preview') as previews,
  to_regclass('net._http_response') is not null as net`)
  ensure(
    !initial.busy && initial.radar && initial.net && Number(initial.enabled) > 0,
    'unexpected schedule or migration',
  )
  note('Profiles enabled ' + initial.enabled + ', previews ' + initial.previews)
  const ddl = readFileSync('queue.sql', 'utf8') + '\n' + readFileSync('currency.sql', 'utf8')
  stage = 'Validate schema'
  await db.query('begin')
  await db.query(ddl)
  await db.query('select rl.catalog_payload(revision) from public."CharacterSync" limit 1')
  await db.query('rollback')
  const url = await deploy()
  stage = 'Public endpoint and authorization'
  let ready = false,
    last = 0
  for (let i = 0; i < 16; i++) {
    try {
      last = await call(url, { op: 'probe' }, 'invalid')
      if (last === 403) {
        const res = await call(url, { op: 'probe' })
        if (res.image && res.count > 0) {
          note('Unauthorized HTTP 403, Star Rail ' + Number(res.count) + ' and portrait verified')
          ready = true
          break
        }
        last = res.status || 200
      }
    } catch {}
    await wait(4500)
  }
  ensure(ready, 'source or auth verification HTTP ' + last)
  stage = 'Install queue'
  await db.query('begin')
  await db.query(ddl)
  await db.query(
    `insert into rl.catalog_http(id,endpoint,token) values(1,$1,$2)
 on conflict(id) do update set endpoint=excluded.endpoint,token=excluded.token,live=false,request_id=null,last_check=null,last_result=null`,
    [url, token],
  )
  await db.query('commit')
  stage = 'Check live game profiles'
  const tests = await Promise.allSettled(['starrail', 'limbus', 'czn'].map((slug) => preview(url, slug)))
  if (tests[0].reason) throw tests[0].reason
  ensure(tests[0].value, 'Star Rail preview failed')
  if (tests.some((x) => x.value !== true))
    console.log('::warning::Some game previews incomplete. See per-game results.')
  stage = 'Verify pg_net and radar'
  await db.query('begin')
  await db.query('update public."RadarStatus" set due=now() where id=1')
  await db.query('select rl.catalog_dispatch()')
  await db.query('commit')
  let radar = false
  for (let i = 0; i < 45; i++) {
    await wait(2500)
    const q = await one(
      `select r.status_code,r.content from rl.catalog_http c join net._http_response r on r.id=c.request_id where c.id=1`,
    )
    if (!q) continue
    ensure(q.status_code === 200, 'pg_net HTTP ' + Number(q.status_code))
    const reply = JSON.parse(q.content)
    ensure(reply.ok, 'no live releases feed')
    note(
      'Feed counts: ' +
        Object.entries(reply.counts)
          .map(([name, n]) => name + '=' + Number(n))
          .join(', ') +
        ' / empty or failed: ' +
        reply.errors.join(', '),
    )
    note(
      'Radar: ' +
        Object.keys(reply.counts).filter((k) => reply.counts[k] > 0).length +
        ' nonempty feeds, ' +
        reply.items.length +
        ' candidates, ' +
        reply.errors.length +
        ' empty or failed feeds',
    )
    radar = true
    break
  }
  ensure(radar, 'no pg_net response')
  stage = 'Test real cron'
  await db.query(`select cron.schedule('rl-catalog','* * * * *','select rl.catalog_dispatch()')`)
  scheduled = true
  for (let i = 0; i < 36; i++) {
    await wait(2500)
    const status = await one(`select c.last_result,(select count(*) from public."GameRadar") as total,
   exists(select from cron.job j join cron.job_run_details d using(jobid) where j.jobname='rl-catalog' and j.active and d.status='succeeded' and d.start_time>=c.sent) as ok
   from rl.catalog_http c where id=1`)
    if (status.last_result === 'radar' && status.ok) {
      await db.query('update rl.catalog_http set live=true where id=1')
      success = true
      note('Cron verified; GameRadar ' + status.total + ' rows; automatic catalog enabled')
      try {
        await db.query('select rl.catalog_dispatch()')
        for (let i = 0; i < 15; i++) {
          await wait(2000)
          const t = await one(
            `select g.slug,r.status_code,r.content,c.last_result,c.request_id from rl.catalog_http c left join net._http_response r on r.id=c.request_id left join public."CharacterSync" s on c.revision=s.revision left join public."Game" g on s.game_id=g.id where c.id=1`,
          )
          if (!t.request_id) break
          if (!t.status_code) continue
          const done = JSON.parse(t.content)
          note(
            'First batch ' +
              String(t.slug).replace(/[^a-z0-9_-]/g, '') +
              ' HTTP ' +
              Number(t.status_code) +
              ' ' +
              (done.pending ? 'partial' : done.result ? 'complete' : 'check dashboard'),
          )
          await db.query('select rl.catalog_dispatch()')
          break
        }
      } catch {
        console.log('::warning::First batch needs dashboard verification')
      }
      return
    }
  }
  ensure(false, 'Cron did not finish the radar check')
}
try {
  await main()
} catch (e) {
  const code = String(e.code || '')
    .replace(/[^A-Za-z0-9_]/g, '')
    .slice(0, 24)
  console.log('::error::' + stage + ' ' + code + ' ' + (e.safe || 'operation failed'))
  process.exitCode = 1
  if (db) {
    await db.query('rollback').catch(() => {})
    if (scheduled && !success)
      await db
        .query("select cron.unschedule(jobid) from cron.job where jobname='rl-catalog'")
        .catch(() => console.log('::warning::Check radar-only schedule'))
  }
} finally {
  if (db) await db.end().catch(() => {})
}
