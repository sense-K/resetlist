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

  stage='Check inventory'
  await db.query('begin read only')
  const results=(await db.query(`select case when g."isActive" then g.slug else 'draft' end slug, case when g."isActive" then g."nameKo" else '비공개' end as game,j.resource,j.checked,j.due,j.found_count,j.attempts,
    j.request_id is not null as running,
    case when j.resource='server' then (select count(*)::int from public."Server" s where s."gameId"=g.id and s."isActive")
    else (select count(*)::int from public."Currency" c where c."gameId"=g.id and c."isActive") end as active,
    (select count(*)::int from jsonb_object_keys(j.candidates)) as pending,
    case when g."isActive" then (select jsonb_agg((value->>'nameKo')||(case when value->>'kind'='edition' then '*' else '' end)) from jsonb_each(j.candidates)) end as items
    from rl.inventory_jobs j join public."Game" g on g.id=j.game_id order by g.slug,j.resource`)).rows
  const clean=v=>String(v||'').replace(/[^가-힣a-zA-Z0-9._· ()*-]/g,'').slice(0,60)
  const out=[]
  for(let i=0;i<results.length;i+=2){
    const pair=results.slice(i,i+2)
    const row={slug:clean(pair[0].slug),game:clean(pair[0].game)}
    for(const r of pair)row[r.resource]={active:r.active,found:r.found_count,pending:r.pending,
      status:r.running?'waiting':r.attempts?'retry':r.found_count?'found':'empty',
      items:(r.items||[]).map(clean),due:r.due}
    out.push(row)
  }
  for(let i=0;i<out.length;i+=3)report('Inventory '+JSON.stringify(out.slice(i,i+3)))
  stage='Response breakdown'
  const hist=(await db.query(`select status_code,timed_out,case
   when content like '%재화 출처 조회 실패%' then 'currency source'
   when content like '%서버 출처 조회 실패%' then 'server source'
   when content like '%"candidates":%' then 'candidates'
   when content like '%1102%' then 'resource limit'
   when content like '%"fault":%' then 'other collector error'
   else 'other' end reason,count(*)::int as n
   from net._http_response where created >= '2027-01-01T13:32:22Z' and created <= '2027-01-01T13:33:20Z'
   group by 1,2,3 order by 1`)).rows
  report('Response breakdown '+JSON.stringify(hist))
  await db.query('rollback')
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
