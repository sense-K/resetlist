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
  const safe = (msg) =>
    String(msg || 'none')
      .replace(/https?:\S+/g, 'URL')
      .replace(/[^a-zA-Z0-9가-힣 ._/-]/g, ' ')
      .slice(0, 140)
  await db.query('begin read only')
  const row=await one(`select s.result->'held' held from public."CharacterSync" s join public."Game" g on g.id=s.game_id where g.slug='umamusume' and s.kind='character'`)
  const pics=await db.query(`select split_part(c."imageUrl",'/',3) host,min(split_part(c."imageUrl",'?',1)) example,count(*) n from public."Character" c join public."Game" g on g.id=c."gameId" where g.slug='umamusume' and kind='character' group by 1`)
  for(const p of pics.rows) report('host '+safe(p.host)+' '+p.n+' '+(/kakaogames.com$/.test(p.host)?safe(new URL(p.example).pathname):''))
  const names=row.held.map(h=>h.name)
  report('held '+safe(names.join(', ')))
  const issues=await db.query(`select l.game,l."ranAt",l.error,(select string_agg(distinct case when timed_out then 'timeout' when error_msg ilike '%ssl%' then 'ssl' when error_msg ilike '%resolv%' then 'dns' when error_msg ilike '%connect%' then 'connect' else 'net' end,',') from net._http_response where created between l."ranAt"-interval '4 min' and l."ranAt" and status_code is null) detail from public."ImportLog" l where l.game in ('genshin','umamusume') and l.error is not null order by "ranAt" desc limit 4`)
  for(const i of issues.rows)report(i.game+' '+i.ranAt.toISOString()+' '+safe(i.error)+' net window '+safe(i.detail))
  await db.query('rollback')
  const {extractCharacters}=await import('../games/umamusume.mjs')
  const home='https://umamusume.kakaogames.com/'
  const get=async path=>{
    const u=new URL(path,home)
    ensure(u.origin+'/'===home,'Origin')
    const r=await fetch(u,{redirect:'error',signal:AbortSignal.timeout(12000)})
    ensure(r.ok,'Kakao '+r.status)
    return r.text()
  }
  const html=await get(home)
  const scripts=[...html.matchAll(/["']([^"']*\/[^"']+\.js[^"']*)["']/g)].map(m=>m[1]).filter(u=>u.length<200)
  const chars=extractCharacters(await get(scripts.find(u=>u.includes('/data.v'))))
  for(const c of chars.filter(c=>names.includes(c.name.trim()))) report(safe([c.idx,c.name,c.eng,c.icon,c.header].join(' / ')))
  report('example '+safe(JSON.stringify([chars[0].icon,chars[0].header])))
  for(const u of scripts.filter(u=>!u.includes('data.v')).slice(0,20)){
    const js=await get(u).catch(()=>'')
    if(!js)continue
    const paths=[...new Set([...js.matchAll(/.{0,55}(?:\.icon\b|character\/|\.header\b|characterData).{0,24}/gi)].map(m=>safe(m[0])))]
    for(const p of paths.slice(0,6))report(safe(u)+' '+p)
  }
}
try {
  await main()
} catch (e) {
  console.log('::error::' + stage + ' ' + (e.safe || (/^[A-Z0-9_]{3,48}$/.test(e.code) ? e.code : 'failed')))
  process.exitCode = 1
} finally {
  await db?.end().catch(() => {})
}
