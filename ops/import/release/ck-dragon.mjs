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
  const endpoint='https://rl-catalog-e87528f3038d.pages.dev/tick'
  const cfg=await check('select token from rl.catalog_http where id=1 and live and endpoint=$1',[endpoint])
  ensure(cfg?.token,'inactive collector')
  const norm=x=>String(x??'').replace(/\s/g,'').toLowerCase()
  const target=c=>/파인드래곤|파인애플드래곤|ananasdragon|pineappledragon/.test(norm([c.name,c.nameKo,c.nameEn,c.title].join(' ')))
  const safe=x=>JSON.stringify(x).replace(/[\r\n%:]/g,' ').slice(0,800)
  const summary=rows=>safe(rows.map(c=>[c.nameKo,c.nameEn,c.tier,c.isActive,!!c.imageUrl]))
  const profile=await check(`select g.id,s.enabled,s.revision,s.checked,s.result->>'mode' mode,s.result->'held' held,
    s.request,s.lease_until is null idle, rl.catalog_payload(s.revision) payload,md5(rl.catalog_payload(s.revision)::text) snap
    from public."Game" g join public."CharacterSync" s on s.game_id=g.id and s.kind='character'
    where g.slug='cookie-run' and g."isActive"`)
  ensure(profile,'profile')
  const body=profile.payload
  const readRows=async()=> (await db.query('select "nameKo","nameEn",tier,"isActive","imageUrl",metadata from public."Character" where "gameId"=$1 and kind=$2',[profile.id,'character'])).rows
  const before=await readRows()
  note('Before '+before.length+' active sync '+profile.enabled+' previous '+profile.mode+' target '+summary(before.filter(target))+' held '+safe(profile.held?.filter(target)??[]))
  ensure(profile.idle&&!profile.request&&!body.game.sources.length,'busy or custom source')
  if(!profile.enabled) body.game.request='preview'
  stage='live read'
  let reply
  for(let i=0;i<35;i++){
    const r=await fetch(endpoint,{method:'POST',headers:{'x-catalog-token':cfg.token,'content-type':'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(70000)})
    ensure(r.ok,'HTTP '+r.status)
    reply=await r.json()
    if(!reply.pending)break
    body.state=reply.pending
    if(!i)note('Source match '+summary((body.state.list?.rows||[]).filter(target)))
  }
  const res=reply.result
  if(res){
    note('Collector '+res.mode+' checked '+res.total+' new '+res.added.length+' updates '+res.updated+' held '+res.held.length+' target '+safe(res.candidates.filter(target).map(c=>[c.name,c.tier]))+' holds '+safe(res.held.slice(0,10)))
    ensure(res.source==='cookie-run'&&res.total>100&&!reply.sources.length,'unexpected source')
    if(profile.enabled){
      stage='live commit'
      ensure(res.mode==='sync'&&reply.changes.length<40,'review required')
      await db.query('begin')
      ensure((await check('select enabled from public."CharacterSync" where revision=$1 and request is null and lease_until is null for update',[profile.revision]))?.enabled,'changed')
      const out=await check('select rl.catalog_finish($1,$2,$3) status',[profile.revision,profile.snap,reply])
      ensure(out.status==='ok','commit rejected')
      await db.query('commit')
      note('Live sync committed')
    }
  }else note('Collector failed '+safe([reply.fault,reply.error?.replace(/https?:\S+/g,'url').slice(0,90)]))
  stage='target'
  let after=await readRows()
  note('After '+after.length+' target '+summary(after.filter(target))+' dragons '+summary(after.filter(c=>c.tier==='드래곤')))
  const sharp=(await import('sharp')).default
  async function image(url){
    const u=new URL(url)
    ensure(['static.wikia.nocookie.net','ltcibadxwkupwjikqzik.supabase.co','resetlist.kr'].includes(u.hostname)&&u.protocol==='https:','image origin')
    const r=await fetch(url,{signal:AbortSignal.timeout(15000)})
    ensure(r.ok,'image '+r.status)
    const buf=await r.arrayBuffer()
    ensure(buf.byteLength<12000000,'image size')
    const info=await sharp(Buffer.from(buf),{limitInputPixels:16000000}).metadata()
    ensure(Math.min(info.width,info.height)>31,'image dimensions')
    await sharp(Buffer.from(buf)).resize(64).png().toBuffer()
    note('Verified portrait '+info.width+'x'+info.height)
  }
  if(!after.some(target)){
    stage='check playable wiki'
    const q=new URLSearchParams({action:'query',format:'json',formatversion:2,titles:'Ananas Dragon Cookie|Pineapple Dragon Cookie',redirects:1,prop:'revisions|pageimages|categories',cllimit:100,rvprop:'content',rvslots:'main',piprop:'thumbnail|original',pithumbsize:400})
    const r=await fetch('https://cookierunkingdom.fandom.com/api.php?'+q,{signal:AbortSignal.timeout(25000)})
    note('Kingdom wiki HTTP '+r.status)
    if(r.ok){
      const pages=(await r.json()).query?.pages||[]
      for(const p of pages){
        const w=p.revisions?.[0]?.slots?.main?.content||''
        const cats=p.categories?.map(c=>c.title)||[]
        note('Source '+safe([p.title,p.pageid,!!p.thumbnail,w.split('\n').filter(x=>/파인|korean|rarity|release date/i.test(x)).slice(0,7).map(x=>x.slice(0,110)),cats.filter(x=>/playable|dragon|upcoming/i.test(x))]))
        const ko=w.match(/파인\s*드래곤\s*쿠키/)?.[0]
        const url=p.thumbnail?.source||p.original?.source
        if(p.title!=='Ananas Dragon Cookie'||!ko||!p.pageid||!url||!cats.includes('Category:Playable Cookies')||!/[|]\s*rarity\s*=\s*Dragon\b/i.test(w))continue
        await image(url)
        await db.query('begin')
        await db.query("set local lock_timeout='4s'")
        await db.query('lock table public."Character" in share row exclusive mode')
        const now=await readRows()
        ensure(!now.some(c=>target(c)||String(c.metadata?.catalogId)===String(p.pageid)||c.imageUrl===url),'conflicting identity')
        await db.query(`insert into public."Character"(id,"gameId","nameKo","nameEn",tier,metadata,"imageUrl","sortOrder",kind,"createdAt","updatedAt","basePrice","isActive","isLimited")
          select gen_random_uuid()::text,$1,$2,$3,'드래곤',$4,$5,coalesce(max("sortOrder"),0)+1,'character',now(),now(),0,true,false from public."Character" where "gameId"=$1`,[profile.id,ko,p.title,{catalogId:String(p.pageid)},url])
        await db.query('commit')
        note('Added verified playable character '+ko)
      }
    }
  }
  stage='public REST'
  const key=readFileSync('js/config.js','utf8').match(/SUPABASE_ANON_KEY = '([^']+)'/)[1]
  const r=await fetch('https://ltcibadxwkupwjikqzik.supabase.co/rest/v1/Character?select=id,nameKo,tier,imageUrl&gameId=eq.'+encodeURIComponent(profile.id)+'&isActive=eq.true&order=sortOrder',{headers:{apikey:key,Authorization:'Bearer '+key}})
  ensure(r.ok,'public '+r.status)
  const rows=await r.json()
  const found=rows.filter(target)
  note('Public roster '+rows.length+' matches '+summary(found))
  ensure(found.length===1,'public target missing or ambiguous')
  stage='public portrait'
  await image(found[0].imageUrl)
}catch(e){
  await db?.query('rollback').catch(()=>{})
  console.error('::error::'+stage+' '+(e.safeCode||e.code||e.name))
  process.exitCode=1
}finally{await db?.end()}
