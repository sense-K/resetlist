import { reliableRead } from './registration-retry.mjs'
import { target, silver } from './registration-target.mjs'
import pg from 'pg'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { preflight, register } from './promilia-register.mjs'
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
  ensure(process.env.GITHUB_REF === target.ref && connectionString, 'Invalid release')
  await connect()
  const cfg = await one(
    `select token from rl.catalog_http where id=1 and live and endpoint=$1 and exists (select from cron.job where jobname='rl-catalog' and active)`,
    [endpoint],
  )
  ensure(cfg?.token, 'Expected active catalog')
  const candidate = await preflight(db)
  if (silver && process.argv[2] === 'publish') {
    const history = await one(
      `select count(*)::int as failures,
        (array_agg(case
          when error like '%찾지 못%' or error like '%못 찾%' then 'no compatible roster'
          when error like '%HTTP%' then 'HTTP or timeout'
          when error like '%저장%' then 'save failed'
          else 'other' end order by "ranAt" desc))[1] as reason
      from public."ImportLog" where game=$1 and error is not null`,
      [candidate.slug],
    )
    report(
      'Prior failures ' +
        history.failures +
        ' / last ' +
        (history.reason || 'none') +
        ' / existing ' +
        candidate.payload.existing.length +
        ' / public ' +
        candidate.public,
    )
  }
  const manifest = JSON.parse(readFileSync('dist-review.json', 'utf8'))
  const approved = JSON.parse(readFileSync(target.manifest, 'utf8'))
  ensure(
    approved.length === target.count &&
      manifest.characters.length === target.count &&
      approved.every(([id, name, en, tier]) =>
        manifest.characters.some(
          (c) =>
            c.id === id &&
            c.nameKo === name &&
            c.imageUrl === target.image(id) &&
            (!silver || (c.nameEn === en && c.tier === tier)),
        ),
      ),
    'Reviewed set changed',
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
          'Roster discovery',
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
    for (let n = 0; n < 14; n++) {
      try {
        const req = structuredClone(candidate.payload)
        req.game.request = 'preview'
        req.game.sources = []
        const check = await call(req)
        const list = check.pending?.list || check.result
        if (list?.source === target.source && list.evidence?.length >= 3 && (await call({}, true)) === 403) {
          report(
            'Collector deployed, protected, live sources ' +
              list.evidence.map((p) => p.label + '=' + p.count).join(' '),
          )
          return
        }
      } catch (e) {
        if (n === 13) throw e
      }
      await wait(4000)
    }
    ensure(false, 'No new collector response')
  } else {
    ensure(process.argv[2] === 'register', 'Mode')
    stage = 'Register ' + target.source
    const live = silver ? reliableRead(call, report, manifest) : call
    const p = await register(db, live, manifest, report)
    stage = 'Verify schedule'
    const state = await one(
      `select s.enabled and s.approved_slug=g.slug and s.approved_sources=s.sources and s.request is null and s.failures=0 as ready,
  to_char(s.due at time zone 'Asia/Seoul','YYYY-MM-DD HH24:MI') as due from public."CharacterSync" s join public."Game" g on g.id=s.game_id where s.game_id=$1 and s.kind='character'`,
      [p.id],
    )
    ensure(state.ready, 'Schedule')
    const body = p.payload
    let res
    for (let i = 0; i < 10; i++) {
      res = await live(body)
      if (!res.pending) break
      body.state = res.pending
    }
    ensure(res?.result?.mode === 'sync' && res.changes?.length === 0, 'Repeat sync check')
    if (silver) {
      const totals = await one(
        `select count(*)::int as n, count(distinct "nameKo")::int as names,
      count(distinct "imageUrl")::int as images,count(distinct metadata->>'catalogId')::int as ids
      from public."Character" where "gameId"=$1 and kind='character' and "isActive" and metadata->>'catalogId'=any($2::text[])`,
        [p.id, approved.map((c) => c[0])],
      )
      ensure(
        Object.values(totals).every((n) => n === target.count),
        'Committed roster totals',
      )
      report(
        'Live active ' +
          totals.n +
          ' unique names ' +
          totals.names +
          ' distinct images ' +
          totals.images +
          ' distinct IDs ' +
          totals.ids,
      )
    }
    report('Daily scheduled ' + state.due + ' KST / repeat sync changes 0')
    stage = 'Verify trade visibility'
    const trade = 'https://resetlist.kr/trade/' + p.slug + '/'
    for (let n = 0; n < 10; n++) {
      const [page, map] = await Promise.all(
        [trade, 'https://resetlist.kr/sitemap.xml?v=' + process.env.GITHUB_RUN_ID].map((url) =>
          fetch(url, { signal: AbortSignal.timeout(10000), headers: { 'Cache-Control': 'no-cache' } }),
        ),
      )
      await page.body?.cancel()
      const xml = await map.text()
      if (
        map.ok &&
        xml.includes('공개 게임 거래소') &&
        xml.includes('<loc>' + trade + '</loc>') === p.public &&
        page.status === (p.public ? 200 : 404)
      ) {
        report('Trade visibility ' + p.slug + ' HTTP ' + page.status + ' sitemap ' + p.public)
        return
      }
      await wait(4000)
    }
    ensure(false, 'Check production trade visibility')
  }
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
