import sharp from 'sharp'
import { findIcon } from './store-icon.mjs'
import pg from 'pg'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { preflight } from './promilia-register.mjs'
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
  ensure(process.env.GITHUB_REF === 'refs/heads/ops/rl-icons-publish' && connectionString, 'Invalid release')
  await connect()
  const cfg = await one(
    `select token from rl.catalog_http where id=1 and live and endpoint=$1 and exists (select from cron.job where jobname='rl-catalog' and active)`,
    [endpoint],
  )
  ensure(cfg?.token, 'Expected active catalog')
  const candidate = await preflight(db)
  ensure(candidate.slug === 'azurpromilia', 'Game')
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
  if (process.argv[2] === 'publish') {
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
          'Store icon worker',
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
    stage = 'Check protected icon worker'
    for (let i = 0; i < 15; i++) {
      // Probe with no titles, which makes no store requests.
      try {
        const data = await call({ op: 'icon', game: {} })
        if (Array.isArray(data.attempts) && (await call({}, true)) === 403) {
          report('Store worker active and auth enforced')
          return
        }
      } catch {}
      await wait(4000)
    }
    ensure(false, 'Worker not ready')
  }
  ensure(process.argv[2] === 'activate', 'Mode')
  const game = {
    slug: candidate.slug,
    nameKo: candidate.payload.game.nameKo,
    nameEn: candidate.payload.game.nameEn,
  }
  stage = 'Live store lookup'
  let result
  try {
    result = await call({ op: 'icon', game })
  } catch {}
  const verifyImage = async (url) => {
    if (
      !/^https:\/\/(?:is[1-9](?:-ssl)?\.mzstatic\.com|play-lh\.googleusercontent\.com)\/[a-z0-9_/.~+=-]+$/i.test(
        url,
      )
    )
      return false
    try {
      const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) })
      if (!res.ok || !res.headers.get('content-type')?.startsWith('image/')) return false
      const bytes = await res.arrayBuffer()
      if (bytes.byteLength > 5e6) return false
      const { info } = await sharp(bytes, { limitInputPixels: 4000000 })
        .raw()
        .toBuffer({ resolveWithObject: true })
      if (info.width !== info.height || info.width < 64) return false
      report('Store image decoded ' + info.width + 'x' + info.height + ' ' + new URL(url).hostname)
      return true
    } catch {
      return false
    }
  }
  let icon = result?.icon
  if (!icon || !(await verifyImage(icon.url))) {
    report('Worker lookup ' + (result?.attempts || ['no response']).join(','))
    const backup = await findIcon(game, verifyImage)
    icon = backup.icon
    if (!icon) report('Secondary lookup ' + backup.attempts.join(','))
  }
  if (icon) report('Store ' + icon.store + ' id ' + icon.id.replace(/[^A-Za-z0-9._-]/g, '').slice(0, 100))
  stage = 'Apply icon jobs and publish only verified game'
  const sql = readFileSync('queue.sql', 'utf8')
  const migration = sql.slice(sql.indexOf('-- Store icon work'))
  ensure(migration.startsWith('-- Store icon work'), 'migration')
  await db.query('begin')
  try {
    await db.query("set local lock_timeout='5s'")
    const previous = await one("select prosrc from pg_proc where oid='rl.catalog_dispatch()'::regprocedure")
    const dispatcher = migration.split('create or replace function rl.catalog_dispatch()')[1].split('$$')[1]
    ensure(
      [
        dispatcher,
        dispatcher.replace(
          / if cfg.live then\n   begin\n     perform rl.icon_tick\(\);[\s\S]+? end if;\n/,
          '',
        ),
      ].some((s) => s.trim() === previous.prosrc.trim()),
      'Dispatcher changed',
    )
    await db.query(migration)
    const state = await one(
      `select g.id,g."imageUrl" as image, s.enabled, (select count(*)::int from public."Character" c where c."gameId"=g.id and c."isActive" and c.kind='character' and c."imageUrl" like 'https://%') as portraits
     from public."Game" g join public."CharacterSync" s on s.game_id=g.id and s.kind='character'
     where g.id=$1 and g.slug='azurpromilia' and g."nameKo"=$2 and exists(select from public."Server" where "gameId"=g.id) for update of g,s`,
      [candidate.id, game.nameKo],
    )
    ensure(state?.enabled && state.portraits >= 23, 'Missing game, server, active roster or sync')
    const saved = await one(
      `update public."Game" set "isActive"=true, "imageUrl"=coalesce(nullif("imageUrl",''),$2) where id=$1 returning "imageUrl" as image`,
      [state.id, icon?.url || null],
    )
    if (!saved.image)
      await db.query('insert into rl.game_icon_jobs(game_id) values ($1) on conflict do nothing', [state.id])
    else await db.query('delete from rl.game_icon_jobs where game_id=$1', [state.id])
    await db.query('commit')
    report(
      'Published azurpromilia / portraits ' +
        state.portraits +
        ' / sync enabled / icon ' +
        (saved.image ? (saved.image === icon?.url ? 'store' : 'existing') : 'pending'),
    )
  } catch (e) {
    await db.query('rollback')
    throw e
  }
  const saved = await one(`select "imageUrl" as image,"isActive" as live from public."Game" where id=$1`, [
    candidate.id,
  ])
  ensure(saved.live, 'Failed publish')
  if (!saved.image) process.exitCode = 2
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
