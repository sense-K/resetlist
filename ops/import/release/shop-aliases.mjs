import pg from 'pg'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
const site='https://resetlist.kr'
const { SUPABASE_DB_URL: connectionString } = process.env
const apply=process.argv[2]==='apply'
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
  await db.query("set lock_timeout='5s'")
  const migration=name=>readFileSync('ops/sql/migrations/'+name+'.sql','utf8')
  if (!apply) {
    stage='prepare alias registry'
    await db.query(migration('shop-aliases'))
    const key = readFileSync('js/config.js','utf8').match(/const SUPABASE_ANON_KEY = '([^']+)'/)[1]
    for(let i=0;i<16;i++){
      const res=await fetch('https://ltcibadxwkupwjikqzik.supabase.co/rest/v1/rpc/rl_shop_redirect?p_name=shop0000',
        {headers:{apikey:key,Authorization:'Bearer '+key},signal:AbortSignal.timeout(12000)})
      if(res.ok && await res.json()==='')break
      ensure(i<15,'rpc-not-ready')
      await delay(2500)
    }
    note('Private registry and single-link lookup ready')
  }
  stage=apply?'apply':'rehearsal'
  const sql=migration('shop-backfill')
  ensure(sql.startsWith('--') && sql.trim().endsWith('commit;'),'sql-boundary')
  let rows
  try {
    await db.query('begin; set local lock_timeout=\'5s\'; lock table public."User" in share row exclusive mode')
    await db.query('create temporary table original_names on commit drop as select id,username from public."User"')
    const before=await check(`select count(*)::int as total,count(*) filter(where username ~ '^shop[0-9]{4}$')::int as numbered from original_names`)
    await db.query(sql.replace(/^begin;$/m,'').replace(/commit;\s*$/,''))
    rows=(await db.query(`select a.old_name, u.id,u.username from rl.shop_aliases a join public."User" u on u.id=a.seller
      join original_names o on o.id=a.seller where a.old_name=o.username and u.username=public.rl_shop_redirect(a.old_name)
      order by a.old_name`)).rows
    const after=await check(`select count(*) filter(where o.username is distinct from u.username)::int as changed,
      count(*) filter(where u.username ~ '^shop[0-9]{4}$')::int as numbered
      from public."User" u join original_names o on o.id=u.id`)
    note(stage+' total='+before.total+' numbered='+before.numbered+' changed='+after.changed+' preserved='+after.numbered)
    ensure(rows.length===after.changed && rows.length>0 && before.numbered === after.numbered+rows.length, 'ownership-check')
    ensure(rows.every(r=>/^shop[0-9]{4}$/.test(r.old_name) && /^[가-힣a-z0-9-]{1,20}$/.test(r.username)), 'path-check')
    const mine=rows.find(r=>r.old_name==='shop0002')
    ensure(mine && /^zzabhm(?:-[a-z0-9]+)?$/.test(mine.username),'owner-check')
    await db.query(apply?'commit':'rollback')
    note((apply?'Committed':'Rolled back')+' with '+rows.length+' matching owners. shop0002 -> '+mine.username)
  } catch(e) {
    await db.query('rollback')
    throw e
  }
  await db.end()
  db=null
  if(apply) {
    stage='live-link-check'
    let passed=0, next=0
    const failed=[]
    const verify=async row=>{
      const url=site+'/shop/'+encodeURIComponent(row.username)
      const read=(url)=>fetch(url,{redirect:'manual',signal:AbortSignal.timeout(18000),cache:'no-store'})
      const moved=await read(site+'/shop/'+row.old_name)
      const location=moved.headers.get('location')
      ensure(moved.status===302 && location && new URL(location,site).href===url,'redirect-'+moved.status)
      const res=await read(url)
      ensure(res.status===200,'target-'+res.status)
      const page=await res.text()
      ensure(page.includes('data-owner="'+row.id+'"') && page.includes('rel="canonical" href="'+url+'"'),'owner-canonical')
    }
    const worker=async()=>{
      while(next<rows.length) {
        const row=rows[next++]
        for(let i=0;i<4;i++){
          try { await verify(row); passed++; break }
          catch(e){ if(i===3)failed.push(e.safeCode||e.name);else await delay(2000*(i+1)) }
        }
        await delay(120)
      }
    }
    await Promise.all(Array.from({length:5},worker))
    note('Live redirects, owner and canonical matched '+passed+'/'+rows.length+' including '+rows.filter(r=>/[가-힣]/.test(r.username)).length+' Hangul addresses. Failures '+failed.length)
    ensure(!failed.length,failed[0])
  }
} catch(e) {
  console.error('::error::'+stage+' '+(e.safeCode||e.code||e.name))
  process.exitCode=1
} finally {
  await db?.end().catch(()=>{})
}
