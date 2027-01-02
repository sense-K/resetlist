import pg from 'pg'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
const { SUPABASE_DB_URL: connectionString } = process.env
let stage='connect', db
const note = (msg) => console.log('::notice::' + msg)
function ensure(ok, code = 'assert') {
  if (!ok) throw Object.assign(new Error(code), { safeCode: code })
}
const check = async (sql, args = []) => (await db.query(sql, args)).rows[0]
try {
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
  await db.query('begin read only')
  const log = (label,rows)=>note(label+' '+JSON.stringify(rows).replace(/[%:\n\r]/g,' '))
  const summary=await db.query(`select g.slug, s.kind, s.enabled, s.result->>'mode' mode,s.result->>'total' total, s.failures, s.result->>'error' like '%30%' blocked,
   jsonb_array_length(s.result->'held') held, jsonb_array_length(s.result->'missing') missing, (select count(*) from public."Character" c where c."gameId"=g.id and c.kind=coalesce(s.kind,'character') and c."isActive") actual
   from public."Game" g left join public."CharacterSync" s on g.id=s.game_id where g."isActive" or s.enabled order by g.slug`)
  log('games',summary.rows.map(x=>Object.values(x)))
  const existing=(await db.query(`select c."nameKo",c."nameEn",c.tier,c.metadata->>'catalogId' cid from public."Character" c join public."Game" g on c."gameId"=g.id where g.slug='cookie-run'`)).rows
  log('existing',existing.map(c=>Object.values(c)))
  await db.query('commit')
  stage='fandom'
  let more={}, list=[]
  do{
    const params=new URLSearchParams({action:'query',format:'json',formatversion:2,generator:'categorymembers',gcmtitle:'Category:Playable Cookies',gcmtype:'page',gcmlimit:40,prop:'revisions|pageimages',rvslots:'main',rvprop:'content',piprop:'thumbnail|original',pithumbsize:400,pilimit:40,...more})
    const r=await fetch('https://cookierunkingdom.fandom.com/api.php?'+params)
    ensure(r.ok,'http '+r.status)
    const data=await r.json()
    list.push(...data.query.pages)
    more=data.continue
  }while(more&&list.length<400)
  const {cookiePage}=await import('../catalog.mjs')
  const tiers={},issue=[],unmatched=[]
  for(const p of list){
    const w=p.revisions[0].slots.main.content
    const rarity=w.match(/[|]\s*rarity\s*=\s*([^|\n}]+)/i)?.[1]?.trim()
    const c=cookiePage(p)
    const ko=c.nameKo||w.match(/([가-힣 ·:]+?쿠키)/)?.[1]
    ;(tiers[rarity]??=[]).push([p.pageid,ko||p.title])
    if(!c.nameKo||!p.thumbnail||!rarity)issue.push([p.title,!!p.thumbnail,w.split('\n').filter(s=>/korean|쿠키|rarity|^\|.*image/i.test(s)).slice(0,4).map(x=>x.slice(0,95))])
  }
  for(const [k,v] of Object.entries(tiers))log(k,v)
  for(let i=0;i<issue.length;i+=10)log('issues',issue.slice(i,i+10))
}catch(e){console.error('::error::'+stage+' '+(e.safeCode||e.code||e.name));process.exitCode=1}finally{await db?.end()}
