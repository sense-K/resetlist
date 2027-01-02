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
  const other=await db.query(`select g."nameKo",s.kind,x->>'reason' reason,count(*) from public."Game" g join public."CharacterSync" s on g.id=s.game_id cross join lateral jsonb_array_elements(s.result->'held') x where s.enabled group by 1,2,3`)
  log('holds',other.rows.map(x=>Object.values(x)))
  log('manual',(await db.query(`select g."nameKo",g.slug from public."Game" g where g."isActive" and not exists(select from public."CharacterSync" s where s.game_id=g.id)`)).rows.map(x=>Object.values(x)))
  const existing=(await db.query(`select c."nameKo",c."nameEn",c.tier,c.metadata->>'catalogId' cid from public."Character" c join public."Game" g on c."gameId"=g.id where g.slug='cookie-run'`)).rows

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
    if(!c.nameKo||!p.thumbnail||!rarity||!['dragon','epic','rare','common','ancient','legendary','beast','super epic','witch'].includes(rarity.toLowerCase()))issue.push([p.pageid,p.title,!!p.thumbnail,rarity,w.split('\n').find(s=>/korean|쿠키/i.test(s))?.slice(0,145)])
  }
  log('counts',Object.entries(tiers).map(([k,v])=>[k,v.length]))
  log('unknown',issue)
  log('tiers',Object.fromEntries(Object.entries(tiers).filter(([k])=>!['dragon','epic','rare','common','ancient','legendary','beast','super epic','witch'].includes(k.toLowerCase()))))
  const nm=s=>s?.replace(/\s/g,'').replace(/쿠키$/,'').replace(/맛$/,'')
  log('unmatched',existing.filter(x=>!list.some(p=>nm(cookiePage(p).nameKo)===nm(x.nameKo))).map(x=>x.nameKo))
  log('duplicate',list.map(cookiePage).filter((c,i,v)=>c.nameKo&&v.findIndex(y=>nm(y.nameKo)===nm(c.nameKo))!==i).map(c=>c.nameKo))
}catch(e){console.error('::error::'+stage+' '+(e.safeCode||e.code||e.name));process.exitCode=1}finally{await db?.end()}
