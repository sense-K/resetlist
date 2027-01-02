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
  ensure(process.env.GITHUB_REF === 'refs/heads/ops/rl-banner-check' && connectionString, 'Invalid release')
  await connect()
  const cfg = await one(
    `select token from rl.catalog_http where id=1 and live and endpoint=$1 and exists (select from cron.job where jobname='rl-catalog' and active)`,
    [endpoint],
  )
  ensure(cfg?.token, 'Expected active catalog')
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
  {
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
          'Kingdom roster and grades',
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

    let ready = false
    for (let n = 0; n < 20; n++) {
      try {
        const health = await call({ op: 'health' })
        if (health.version === 'catalog-discovery-3.4' && (await call({ op: 'health' }, true)) === 403) {
          ready = true
          break
        }
      } catch {}
      await wait(4000)
    }
    ensure(ready, 'New protected worker not ready')
    report('Kingdom worker ready / invalid credential HTTP 403')
  }
  const info=(title,data)=>report(title+' '+JSON.stringify(data).replace(/[%:\n\r]/g,' ').slice(0,3000))
  const profile=()=>one(`select g.id,s.enabled,s.revision,s.request,s.lease_until,s.failures,rl.catalog_payload(s.revision) payload
    from public."Game" g join public."CharacterSync" s on s.game_id=g.id and s.kind='character' where g.slug='cookie-run' and g."isActive"`)
  const live=await profile()
  ensure(live.enabled&&!live.request&&!live.lease_until&&!live.payload.game.sources.length&&live.payload.game.approved_slug==='cookie-run','unexpected job')
  const before=live.payload.existing
  const norm=s=>s.replace(/[\s:：·]/g,'').replace(/쿠키$/,'').replace(/맛$/,'')
  const names=rows=>rows.map(c=>norm(c.nameKo))
  const counts=rows=>rows.reduce((a,c)=>({...a,[c.tier]:(a[c.tier]||0)+1}),{})
  const run=async(body)=>{
    for(let i=0;i<4;i++){
      try{
        const reply=await call(body)
        if(!reply.error)return reply
        info('worker issue',[reply.fault,reply.error.slice(0,100)])
      }catch(e){info('read failed',[e.safe||e.name])}
      await wait(1500*(i+1))
    }
    ensure(false,'collector read')
  }
  async function complete(input){
    let answer
    for(let i=0;i<32;i++){
      answer=await run(input)
      if(!answer.pending)return answer
      input.state=answer.pending
    }
    ensure(false,'batch timeout')
  }
  stage='live scheduled sync'
  const answer=await complete(structuredClone(live.payload))
  const result=answer.result
  info('Scheduled sync',[result.mode,result.total,result.added,result.updated,result.held,result.missing])
  ensure(result.mode==='sync'&&result.total===207&&result.source==='cookie-run'&&!answer.sources.length&&result.held.length===0&&!result.missing.length,'unexpected result')
  ensure(before.length===206&&answer.changes.length===1,'unexpected delta')
  const c=answer.changes[0]
  ensure(!c.id&&c.nameKo==='다크초코 쿠키'&&c.nameEn==='Dark Choco Cookie'&&c.tier==='에픽'&&String(c.metadata.catalogId)==='796'&&!names(before).includes(norm(c.nameKo)),'wrong character')
  ensure(new URL(c.imageUrl).origin==='https://static.wikia.nocookie.net','wrong origin')
  const {default:sharp}=await import('sharp')
  const img=await fetch(c.imageUrl,{redirect:'error',signal:AbortSignal.timeout(18000)})
  ensure(img.ok,'image unavailable')
  const pic=sharp(Buffer.from(await img.arrayBuffer()),{limitInputPixels:16000000})
  const d=await pic.metadata()
  await pic.resize(32).png().toBuffer()
  info('Verified Dark Choco image',[d.width,d.height])
  const added=answer.changes
  stage='register'
  await db.query('begin')
  await db.query("set local lock_timeout='5s'")
  ensure((await one('select enabled from public."CharacterSync" where revision=$1 and request is null and lease_until is null for update',[live.revision]))?.enabled,'profile changed')
  await db.query('lock table public."Character" in share row exclusive mode')
  const {isDeepStrictEqual}=await import('node:util')
  ensure(isDeepStrictEqual(live,await profile()),'stale data')
  const done=await one('select rl.catalog_finish($1,md5(rl.catalog_payload($1)::text),$2::jsonb) outcome',[live.revision,JSON.stringify(answer)])
  ensure(done.outcome==='ok','commit rejected')
  const post=await profile()
  const saved=post.payload.existing
  ensure(post.enabled&&!post.failures&&saved.length===before.length+added.length&&before.every(c=>saved.some(t=>t.id===c.id&&c.nameKo===t.nameKo&&c.tier===t.tier&&c.imageUrl===t.imageUrl)),'save mismatch')
  await db.query('commit')
  info('Committed existing added total',[before.length,added.length,saved.length,counts(saved)])
  stage='public roster'
  const key=readFileSync('../../../js/config.js','utf8').match(/SUPABASE_ANON_KEY = '([^']+)'/)[1]
  const resp=await fetch('https://ltcibadxwkupwjikqzik.supabase.co/rest/v1/Character?select=id,nameKo,tier,imageUrl&gameId=eq.'+encodeURIComponent(live.id)+'&isActive=eq.true&order=sortOrder',{headers:{apikey:key,Authorization:'Bearer '+key}})
  ensure(resp.ok,'public HTTP '+resp.status)
  const pub=await resp.json()
  ensure(pub.length===saved.length&&saved.every(c=>pub.some(p=>p.id===c.id&&p.nameKo===c.nameKo&&p.tier===c.tier&&p.imageUrl===c.imageUrl)),'anonymous mismatch')
  info('Public total dragon matches',[pub.length,pub.filter(c=>norm(c.nameKo).includes('파인드래곤')).length])
  ensure(new Set(names(pub)).size===207&&pub.every(p=>p.tier&&p.imageUrl),'duplicate or empty')
  const other=await db.query(`select g.slug,s.failures,jsonb_array_length(s.result->'held') held from public."CharacterSync" s join public."Game" g on g.id=s.game_id where s.enabled and s.kind='character' and g.slug<>'cookie-run'`)
  info('Other enabled games and failures',[other.rows.length,other.rows.filter(x=>x.failures>0).map(x=>x.slug)])
  stage='repeat fresh automatic sync'
  const next=await complete(post.payload)
  info('Repeat sync',[next.result.mode,next.result.total,next.result.added.length,next.result.updated,next.result.held,next.result.missing])
  ensure(next.result.mode==='sync'&&next.result.total===207&&!next.changes.length&&!next.result.held.length&&!next.result.missing.length&&saved.length===207,'review remaining candidates')
}
main().catch(async e=>{
  await db?.query('rollback').catch(()=>{})
  console.error('::error::'+stage+' '+(e.safe||e.code||e.name))
  process.exitCode=1
}).finally(async()=>await db?.end())
