// Temporary isolated QA account. All UI and storage operations use a regular authenticated browser.
import pg from 'pg'
import { randomBytes, randomUUID } from 'node:crypto'
import { chromium } from 'playwright'
import { readFileSync } from 'node:fs'
const { SUPABASE_DB_URL: connectionString } = process.env
const site = 'https://resetlist.kr'
const owner = randomUUID(),
  suffix = owner.replaceAll('-', '').slice(0, 12)
const email = 'rl-address-' + suffix + '@example.com',
  password = randomBytes(30).toString('hex') + 'Z!'
const nick = '별빛QA' + suffix.slice(0, 8)
let stage = 'connection',
  db,
  browser,
  created = false,
  admin,
  address
const note = (msg) => console.log('::notice::' + msg)
function ensure(ok, code = 'assert') {
  if (!ok) throw Object.assign(new Error(code), { safeCode: code })
}
const check = async (sql, args = []) => (await db.query(sql, args)).rows[0]
async function cleanup() {
  await browser?.close().catch(() => {})
  if (!created) return
  await db.query('begin')
  try {
    const marker = await check(
      "select id from auth.users where id=$1 and email=$2 and raw_user_meta_data->>'nickname'=$3 for update",
      [owner, email, nick],
    )
    ensure(marker?.id === owner, 'qa-guard')
    await db.query('delete from rl.shop_days where seller=$1', [owner])
    await db.query('delete from public."User" where id=$1', [owner])
    await db.query('delete from auth.users where id=$1 and email=$2', [owner, email])
    await db.query('commit')
  } catch (e) {
    await db.query('rollback')
    throw e
  }
  const row = await check(
    `select not exists(select from public."User" where id=$1) and not exists(select from auth.users where id=$1::text::uuid) and not exists(select from rl.shop_days where seller=$1) as removed`,
    [owner],
  )
  ensure(row.removed, 'cleanup-check')
  note('Cleanup passed: temporary auth account, profile, visit stats removed')
}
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
  stage = 'check site readiness'
  for (let i=0;i<18;i++) {
    const [config, signup, probe] = await Promise.all(['/js/config.js','/auth/','/shop/'+encodeURIComponent('테스트'+suffix)].map(path=>fetch(site+path,{cache:'no-store'})))
    if (config.ok && (await config.text()).trim() === readFileSync('js/config.js','utf8').trim()
        && signup.ok && (await signup.text()).includes('shop-address-hint')
        && probe.status === 404 && (await probe.text()).includes('주소를 다시 확인해 주세요.')) break
    ensure(i<17, 'site-stale')
    await new Promise(resolve=>setTimeout(resolve,4000))
  }
  note('New signup hint, account script and Hangul route live')
  const legacy = await check(`select id from public."User" where username='shop0002'`)
  ensure(legacy?.id, 'legacy-address')
  stage = 'chrome'
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  admin = await browser.newPage({
    locale: 'ko-KR',
    viewport: { width: 1440, height: 960 },
    permissions: ['clipboard-read', 'clipboard-write'],
  })
  admin.setDefaultTimeout(15000)
  await admin.context().route('**//www.googletagmanager.com/**', (r) => r.abort())
  await admin.goto(site + '/mypage/', { waitUntil: 'domcontentloaded' })
  await admin.waitForSelector('#login-email')
  async function seed(owner, email, nick) {
    await db.query('set local search_path=pg_catalog,extensions,public')
    await db.query(
      `insert into auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,confirmation_token,email_change,email_change_token_new,recovery_token)
   values('00000000-0000-0000-0000-000000000000',$1,'authenticated','authenticated',$2,crypt($3,gen_salt('bf',10)),now(),'{"provider":"email","providers":["email"]}',jsonb_build_object('nickname',$4::text),now(),now(),'','','','')`,
      [owner, email, password, nick],
    )
    await db.query(
      `insert into auth.identities(id,user_id,identity_data,provider,provider_id,created_at,updated_at)
  values(gen_random_uuid(),$1::uuid,jsonb_build_object('sub',($1::uuid)::text,'email',$2::text,'email_verified',true),'email',($1::uuid)::text,now(),now())`,
      [owner, email],
    )
  }
  stage = 'migration and rollback-only test accounts'
  const sql = readFileSync('ops/sql/migrations/shop-nickname.sql','utf8')
  ensure(sql.trim().endsWith('commit;'), 'transaction')
  try {
    await db.query("set lock_timeout='5s'")
    await db.query(sql.replace(/commit;\s*$/, ''))
    await db.query('savepoint fixtures')
    const insert = async (nickname) => {
      const id = randomUUID()
      await seed(id, 'rl-test-' + id + '@example.com', nickname)
      const row = await check(`insert into public."User"(id,nickname) values ($1,$2)
          on conflict(id) do update set nickname=excluded.nickname returning username`, [id, nickname])
      return row.username
    }
    const test = 'Name' + suffix
    ensure(await insert(test) === test.toLowerCase(), 'latin')
    ensure(await insert(test.toLowerCase() + '!') === test.toLowerCase() + '-2', 'duplicate')
    ensure(await insert(nick) === nick.toLowerCase(), 'korean')
    await db.query('rollback to savepoint fixtures')
    ensure((await check(`select id from public."User" where username='shop0002'`)).id === legacy.id, 'legacy-change')
    await db.query('commit')
    note('Supabase migration committed: Latin, duplicate suffix and Korean passed; test inserts rolled back; legacy address unchanged')
  } catch(e) {
    await db.query('rollback')
    throw e
  }
  stage = 'seed auth only'
  await db.query('begin')
  try {
    await seed(owner, email, nick)
    await db.query('commit')
    created = true
  } catch(e) {
    await db.query('rollback')
    throw e
  }
  stage = 'password login'
  await admin.fill('#login-email', email)
  await admin.fill('#login-pw', password)
  const login = admin
    .waitForResponse((r) => r.url().includes('/auth/v1/token?grant_type=password'))
    .catch(() => null)
  await admin.click('#login-btn')
  const result = await login
  ensure(result?.ok(), 'login-' + result?.status())
  await admin.waitForURL(site + '/mypage/', { waitUntil: 'domcontentloaded' })
  stage = 'seller center'
  await admin.waitForSelector('.side a.action')
  ensure(
    await admin.evaluate(async (id) => (await db.auth.getUser()).data.user?.id === id, owner),
    'account-scope',
  )
  stage = 'copy first address'
  const username = nick.toLowerCase()
  const path = '/shop/' + encodeURIComponent(username)
  const actual = await check('select username from public."User" where id=$1', [owner])
  ensure(actual?.username === username, 'signup-profile')
  await admin.click('.address [data-job-name=copy]')
  address = await admin.evaluate(() => navigator.clipboard.readText())
  ensure(address === site + path && await admin.textContent('.address-url') === decodeURIComponent(address)
    && await admin.getAttribute('.address .shop-shortcut','href') === path, 'copy')
  note('First authenticated login created a Korean nickname address, dashboard display, copy and shortcut match')
  stage = 'guest'
  const guest = await browser.newPage({viewport:{width:390,height:844},locale:'ko-KR'})
  await guest.context().route('**//www.googletagmanager.com/**',r=>r.abort())
  const res = await guest.goto(address, {waitUntil:'domcontentloaded'})
  ensure(res.status() === 200 && await guest.textContent('.shophero h1') === nick &&
    await guest.getAttribute('link[rel=canonical]','href') === address &&
    await guest.getAttribute('.shopfront','data-owner') === owner, 'public-shop')
  await guest.waitForSelector('.shopfront .filters button',{timeout:10000})
  ensure(await guest.isHidden('.shop-owner-actions') && await guest.evaluate(async()=>!(await db.auth.getSession()).data.session), 'guest-access')
  await guest.waitForFunction(() => !!localStorage.getItem('shop-day:' + document.querySelector('.shopfront').dataset.owner),null,{timeout:10000}).catch(()=>{})
  note('Signed-out mobile visit to copied address passed, owner and canonical match')
  const old = await fetch(site + '/shop/shop0002')
  ensure(old.ok && (await old.text()).includes('data-owner="' + legacy.id + '"'), 'legacy-public')
  note('Existing shop0002 public link still resolves to its original seller')
} catch (e) {
  console.error('::error::QA stage ' + stage + ' ' + (e.safeCode || e.code || e.name))
  process.exitCode = 1
} finally {
  try {
    await cleanup()
  } catch (e) {
    console.error('::error::Cleanup failed ' + (e.safeCode || e.code || e.name) + ' for fixture ' + suffix)
    process.exitCode = 1
  }
  await db?.end().catch(() => {})
}
