import pg from 'pg'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
const site='https://resetlist.kr'
const { SUPABASE_DB_URL: connectionString } = process.env
import { chromium } from 'playwright'
import { onRequest as sitemap } from '../../../functions/sitemap.xml.js'
const prepare=process.argv[2]==='prepare'
let browser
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
  stage='public inventory'
  const rows=(await db.query(`select u.username,count(*)::int n from public."User" u join public."Listing" l on l."userId"=u.id
    join public."Game" g on g.id=l."gameId" and g."isActive"
    where l.status='active' and l.stock>0 and u.username is not null group by u.username`)).rows
  const shops = new Map(rows.map(r=>[site+'/shop/'+encodeURIComponent(r.username),r.n]))
  const own=site+'/shop/zzabhm'
  const empty=await check(`select username from public."User" u where username is not null and not exists (
    select 1 from public."Listing" l join public."Game" g on g.id=l."gameId" and g."isActive" where l."userId"=u.id and l.status='active' and l.stock>0) limit 1`)
  const matches = xml=>{
    const urls = [...xml.matchAll(/<loc>(https:\/\/resetlist.kr\/shop\/[^<]+)<\/loc>/g)].map(m=>m[1])
    return urls.length===shops.size && new Set(urls).size===shops.size && urls.every(s=>shops.has(s)) && xml.includes('/trade/price/genshin/')
  }
  if(prepare) {
    stage='sitemap preview'
    const res=await sitemap()
    ensure(res.ok && matches(await res.text()),'active-shop-count')
    stage='seller comparison migration'
    const sql=readFileSync('ops/sql/migrations/seller-prices.sql','utf8')
    ensure(sql.trim().endsWith('commit;'),'transaction')
    try {
      await db.query(sql.replace(/commit;\s*$/,''))
      const rights=await check(`select has_function_privilege('anon','public.rl_seller_prices()','execute') guest,
        has_function_privilege('authenticated','public.rl_seller_prices()','execute') member,
        public.rl_seller_prices()='{}'::jsonb as empty`)
      ensure(!rights.guest && rights.member && rights.empty,'access')
      await db.query('commit')
    } catch(e) {await db.query('rollback');throw e}
    note('Sitemap preview matches public inventory. Seller RPC installed, restricted to authenticated accounts, no unscoped records.')
  } else {
    await db.end()
    db = null
    stage='live sitemap and static assets'
    const read=async url=>{
      const res=await fetch(url,{headers:{'cache-control':'no-cache'},signal:AbortSignal.timeout(20000)})
      ensure(res.ok,'http-'+res.status)
      return res.text()
    }
    for (let i=0;i<25;i++){
      const xml=await read(site+'/sitemap.xml'+(i?'?release='+i:''))
      if(matches(xml))break
      ensure(i<24,'sitemap-coverage')
      await delay(5000)
    }
    note('Live sitemap has exactly '+shops.size+' active canonical shops including '+rows.filter(r=>/[가-힣]/.test(r.username)).length+' Hangul addresses. Price pages retained.')
    for (const file of ['js/config.js','js/listings.js','js/market.js','css/style.css']){
      ensure((await read(site+'/'+file)).trim()===readFileSync(file,'utf8').trim(),'stale-'+file)
    }
    stage='live SEO'
    if(empty) {
      const page=await read(site+'/shop/'+encodeURIComponent(empty.username))
      ensure(page.includes('noindex,follow') && !page.includes('application/ld+json'),'empty-shop')
      note('Empty public shop reachable and noindex')
    }
    let count=0
    for(const [url,n] of shops) {
      const page=await read(url)
      const ld=JSON.parse(page.match(/<script type="application\/ld\+json">(.+?)<\/script>/)?.[1]||'null')
      ensure(ld?.url===url && ld.mainEntity.itemListElement.length===n && ld.mainEntity.numberOfItems===n,'schema')
      ensure(page.includes('rel="canonical" href="'+url+'"') && page.includes('content="index,follow"') &&
         page.includes('property="og:image"') && page.includes('name="description"') && /<title>.*상점.*판매.*리세리스트/.test(page),'meta')
      count++
    }
    note('Title, description, canonical, OG, indexability and JSON-LD item counts verified for '+count+' shops. zzabhm offers '+(shops.get(own)||0))
    const alias=await fetch(site+'/shop/shop0002',{redirect:'manual'})
    ensure(alias.status===302 && new URL(alias.headers.get('location'),site).href===own,'alias')
    stage='anon-rpc'
    const key = readFileSync('js/config.js','utf8').match(/const SUPABASE_ANON_KEY = '([^']+)'/)[1]
    const denied=await fetch('https://ltcibadxwkupwjikqzik.supabase.co/rest/v1/rpc/rl_seller_prices',{method:'POST',body:'{}',
      headers:{apikey:key,Authorization:'Bearer '+key,'content-type':'application/json'}})
    ensure([401,403,404].includes(denied.status),'guest-access')
    note('Old shop0002 redirect and anonymous seller price protection passed')
    stage='live browser'
    browser=await chromium.launch({channel:'chrome',headless:true})
    const page=await browser.newPage({viewport:{width:390,height:844},locale:'ko-KR'})
    page.setDefaultTimeout(18000)
    await page.route('**//www.googletagmanager.com/**',r=>r.abort())
    await page.goto(site+'/trade/genshin/',{waitUntil:'domcontentloaded'})
    await page.waitForSelector('.game-price-link')
    ensure(await page.locator('.navbar-menu a[href*="/price/"],#mobile-menu a[href*="/price/"]').count()===0,'nav')
    await page.click('.game-price-link')
    await page.waitForSelector('#market-results .market-metrics')
    ensure((await page.inputValue('#market-game'))==='genshin','game')
    await page.setViewportSize({width:1440,height:950})
    await page.goto(site+'/trade/',{waitUntil:'domcontentloaded'})
    await page.waitForSelector('.listings-grid .card-main')
    note('Live mobile game -> price comparison, navigation and desktop exchange passed. Public seller links on first page '+await page.locator('.listings-grid a.card-shop-mini').count())
  }
} catch(e) {
  console.error('::error::'+stage+' '+(e.safeCode||e.code||e.name))
  process.exitCode=1
} finally {
  await browser?.close().catch(()=>{})
  await db?.end().catch(()=>{})
}
