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
        if (health.version === 'catalog-discovery-3.3' && (await call({ op: 'health' }, true)) === 403) {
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
  stage='preview'
  const body=structuredClone(live.payload)
  body.game.request='preview'
  const first=await run(body)
  const state=first.pending
  ensure(state?.list?.source==='cookie-run','unexpected list')
  const rows=state.list.rows
  info('Live category totals',counts(rows))
  const issues=rows.filter(c=>c.review||!c.imageUrl||!c.nameKo)
  info('Source exceptions',issues.map(c=>[c.sourceId,c.nameEn,c.nameKo,c.review]))
  const valid=rows.filter(c=>!issues.includes(c))
  const oldSet=new Set(names(before))
  const fresh=valid.filter(c=>!oldSet.has(norm(c.nameKo)))
  const diff=before.filter(c=>!valid.some(x=>norm(x.nameKo)===norm(c.nameKo)&&x.tier===c.tier))
  info('Unmatched legacy names',diff.map(c=>[c.nameKo,c.tier]))
  ensure(rows.length===207&&new Set(rows.map(c=>c.sourceId)).size===rows.length&&fresh.length<=169&&fresh.length>=155,'category mismatch')
  ensure(new Set(names(valid)).size===valid.length&&diff.length===0,'duplicate name or legacy mismatch')
  stage='verify portraits'
  const {default:sharp}=await import('sharp')
  const {pool}=await import('../common.mjs')
  const failures=[]
  const verified=new Set()
  await pool(fresh,async c=>{
    const u=new URL(c.imageUrl)
    ensure(u.origin==='https://static.wikia.nocookie.net'&&u.pathname.startsWith('/cookierunkingdom/'),'portrait host')
    for(let i=0;i<3;i++){
      try{
        const resp=await fetch(c.imageUrl,{redirect:'error',signal:AbortSignal.timeout(14000)})
        if(resp.ok&&resp.headers.get('content-type')?.startsWith('image/')){
          const b=Buffer.from(await resp.arrayBuffer())
          const im=sharp(b,{limitInputPixels:16000000})
          const d=await im.metadata()
          if(d.width>=32&&d.height>=32){
            await im.resize(32).png().toBuffer()
            verified.add(c.imageUrl)
            state.checked[c.imageUrl]=true
            return
          }
        }
      }catch{}
      await wait(750*(i+1))
    }
    failures.push(c.nameKo)
  },5)
  info('Portrait checks',[verified.size,failures])
  body.state=state
  async function complete(input){
    let answer
    for(let i=0;i<32;i++){
      answer=await run(input)
      if(!answer.pending)return answer
      input.state=answer.pending
    }
    ensure(false,'batch timeout')
  }
  stage='approved preview'
  const preview=await complete(body)
  const r=preview.result
  info('Preview',[r.mode,r.total,r.candidates.length,r.held,r.missing])
  ensure(r.mode==='preview'&&r.token&&!preview.changes.length&&r.source==='cookie-run'&&!preview.sources.length,'preview mismatch')
  body.game.request='apply'
  body.game.result.token=r.token
  const apply=await complete(body)
  ensure(apply.result.mode==='apply'&&apply.result.token===r.token&&apply.result.source==='cookie-run'&&!apply.sources.length,'approval mismatch')
  const added=apply.changes.filter(c=>!c.id)
  const oldIds=new Map(before.map(c=>[c.id,c]))
  for(const c of apply.changes){
    if(c.id){
      const old=oldIds.get(c.id)
      ensure(old&&Object.keys(c).every(k=>k==='id'||(k==='nameEn'&&!old.nameEn)||(k==='metadata'&&(!old.metadata||!Object.keys(old.metadata).length))),'legacy overwrite')
    }else{
      ensure(fresh.some(f=>f.nameKo===c.nameKo&&f.nameEn===c.nameEn&&f.tier===c.tier&&f.imageUrl===c.imageUrl&&String(f.sourceId)===String(c.metadata.catalogId)),'new record mismatch')
      ensure(verified.has(c.imageUrl),'unverified image')
    }
  }
  ensure(added.length>=155&&added.length===verified.size&&new Set(names([...before,...added])).size===before.length+added.length,'unexpected changes')
  stage='register'
  await db.query('begin')
  await db.query("set local lock_timeout='5s'")
  ensure((await one('select enabled from public."CharacterSync" where revision=$1 and request is null and lease_until is null for update',[live.revision]))?.enabled,'profile changed')
  await db.query('lock table public."Character" in share row exclusive mode')
  const {isDeepStrictEqual}=await import('node:util')
  ensure(isDeepStrictEqual(live,await profile()),'stale data')
  for(const answer of [preview,apply]){
    const rev=await one(`update public."CharacterSync" set request=$2 where game_id=$1 and kind='character' and ($2='preview' or result->>'token'=$3) returning revision`,[live.id,answer.result.mode,r.token])
    const result=await one('select rl.catalog_finish($1,md5(rl.catalog_payload($1)::text),$2::jsonb) outcome',[rev.revision,JSON.stringify(answer)])
    ensure(result.outcome==='ok','commit rejected')
  }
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
