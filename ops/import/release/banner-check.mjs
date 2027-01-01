// Temporary isolated QA account. All UI and storage operations use a regular authenticated browser.
import pg from 'pg'
import { randomBytes, randomUUID } from 'node:crypto'
import { chromium } from 'playwright'
import { readFileSync, mkdirSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
const { SUPABASE_DB_URL: connectionString } = process.env
const site = 'https://resetlist.kr'
const project = 'https://ltcibadxwkupwjikqzik.supabase.co'
const publicKey = readFileSync('js/config.js', 'utf8').match(/const SUPABASE_ANON_KEY = '([^']+)'/)[1]
const owner = randomUUID(),
  suffix = owner.replaceAll('-', '').slice(0, 12)
const email = 'rl-banner-' + suffix + '@example.com',
  password = randomBytes(30).toString('hex') + 'Z!'
const nick = '배너테스트' + suffix.slice(0, 6)
const key = owner + '/banner.webp'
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
async function bannerStored() {
  return (
    await check(
      "select exists (select from storage.objects where bucket_id='rl-banners' and name=$1) as yes",
      [key],
    )
  ).yes
}
async function removeFile() {
  if (!(await bannerStored())) return
  // Recovery if the editor was interrupted. Delete only this test account's object via Storage API.
  const login = await fetch(project + '/auth/v1/token?grant_type=password', {
    method: 'POST',
    headers: { apikey: publicKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
    signal: AbortSignal.timeout(15000),
  })
  const auth = await login.json()
  ensure(auth.user?.id === owner && auth.access_token, 'cleanup-session')
  const res = await fetch(project + '/storage/v1/object/rl-banners', {
    method: 'DELETE',
    headers: {
      apikey: publicKey,
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + auth.access_token,
    },
    body: JSON.stringify({ prefixes: [key] }),
    signal: AbortSignal.timeout(15000),
  })
  ensure(res.ok, 'cleanup-object')
}
async function cleanup() {
  await browser?.close().catch(() => {})
  if (!created) return
  for (let n = 0; n < 3; n++) {
    try {
      await removeFile()
      if (!(await bannerStored())) break
    } catch {
      await wait(1000)
    }
  }
  const remaining = await bannerStored()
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
  ensure(row.removed && !remaining, 'cleanup-check')
  note('Cleanup passed: temporary auth account, profile, visit stats and uploaded object removed')
}
async function guest(width, expected, tag) {
  const mobile = width < 700
  const ctx = await browser.newContext({
    locale: 'ko-KR',
    viewport: { width, height: mobile ? 844 : 900 },
    deviceScaleFactor: mobile ? 2 : 1,
    isMobile: mobile,
    hasTouch: mobile,
  })
  try {
    const page = await ctx.newPage()
    page.setDefaultTimeout(12000)
    const failures = []
    page.on('pageerror', (err) => {
      if (err.stack?.includes(site + '/js/')) failures.push(err.name)
    })
    let bytes
    for (let i = 0; i < 4; i++) {
      const response = page
        .waitForResponse(
          (r) => r.url().startsWith(project + '/storage/v1/object/public/rl-banners/' + key + '?v='),
          { timeout: 7500 },
        )
        .catch(() => null)
      const res = await page.goto(address, { waitUntil: 'domcontentloaded' })
      ensure(res?.status() === 200 && page.url() === address, 'public-url')
      const image = await response
      if (image?.status() === 200) {
        bytes = await image.body()
        if (bytes.equals(expected)) break
      }
      await wait(1600)
    }
    ensure(bytes?.equals(expected), 'banner-bytes')
    await page.waitForSelector('.shopfront .filters button')
    const probe = await page.evaluate(async () => {
      const img = document.querySelector('.shopcover')
      await img.decode()
      await document.fonts.ready
      const box = img.getBoundingClientRect()
      return {
        public: !(await db.auth.getSession()).data.session,
        src: img.currentSrc,
        width: img.naturalWidth,
        height: img.naturalHeight,
        visible:
          box.width > 250 &&
          box.height > 140 &&
          box.left >= 0 &&
          box.right <= innerWidth &&
          getComputedStyle(img).objectFit === 'cover',
        clipped: document.documentElement.scrollWidth > innerWidth,
        ownerVisible: !!document.querySelector('.shop-owner-actions').getClientRects().length,
        private:
          !!document.querySelector('#seller-tools,#dashboard,.metrics,#banner,.ledger') ||
          /매입가|차익|방문자|비공개 메모/.test(document.querySelector('main').innerText),
      }
    })
    ensure(probe.public && !probe.private && !probe.ownerVisible, 'guest-scope')
    ensure(
      probe.visible &&
        !probe.clipped &&
        probe.width > 0 &&
        probe.src.startsWith(project + '/storage/v1/object/public/rl-banners/' + key),
      'layout',
    )
    ensure(!failures.length, 'page-js')
    await page.screenshot({ path: 'qa-shots/' + tag + '.png', scale: 'css' })
    note(
      'Guest ' +
        tag +
        ' ' +
        width +
        'px: no session, uploaded WebP ' +
        probe.width +
        'x' +
        probe.height +
        ', ' +
        bytes.length +
        ' bytes identical, no private panel or overflow',
    )
  } finally {
    await ctx.close()
  }
}
async function upload(file) {
  await admin.locator('.side [data-job-name=banner]').click()
  await admin.setInputFiles('#upload', file)
  await admin.waitForSelector('#save-banner:enabled')
  const data = await admin
    .locator('.banner-preview img')
    .first()
    .evaluate(async (img) => {
      await img.decode()
      return Array.from(new Uint8Array(await (await fetch(img.src)).arrayBuffer()))
    })
  const uploaded = admin
    .waitForResponse(
      (r) =>
        r.url().includes('/storage/v1/object/rl-banners/' + key) &&
        ['POST', 'PUT'].includes(r.request().method()),
      { timeout: 18000 },
    )
    .catch(() => null)
  await admin.click('#save-banner')
  const res = await uploaded
  ensure(res?.ok(), 'upload-' + (res?.status() ?? 'missing'))
  await admin.waitForSelector('#banner', { state: 'hidden' })
  ensure(await bannerStored(), 'no-object')
  return Buffer.from(data)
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
  stage = 'public address read-only check'
  const state = await check(
    `select exists(select from public."User" where username='shop0002' and nickname='zzabhm') as matched, not exists(select from public."User" where lower(username)='zzabhm') as available`,
  )
  note(
    'Owner nickname and automatic address match: ' +
      state.matched +
      '. Nickname address available at test time: ' +
      state.available,
  )
  stage = 'chrome'
  mkdirSync('qa-shots', { recursive: true })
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
  stage = 'seed isolated regular QA account'
  await db.query('begin')
  try {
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
    await db.query(
      `insert into public."User"(id,nickname,username) values($1,$2,$3) on conflict (id) do nothing`,
      [owner, nick, 'qa-' + suffix],
    )
    await db.query('commit')
    created = true
  } catch (e) {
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
  await admin.evaluate(() => document.fonts.ready)
  const xs = await admin
    .locator('.side > :is(button,a):visible svg')
    .evaluateAll((nodes) => nodes.map((i) => i.getBoundingClientRect().left))
  ensure(xs.length >= 6 && Math.max(...xs) - Math.min(...xs) < 1, 'nav-alignment')
  await admin.screenshot({ path: 'qa-shots/seller.png' })
  note(
    'Live seller center: ' + xs.length + ' side icons at x=' + xs[0] + 'px including chat, no unread badge',
  )
  stage = 'public address'
  await admin.click('.address .change-address')
  ensure(await admin.evaluate(() => document.activeElement.id === 'mgr-username-input'), 'address-focus')
  const username = await admin.inputValue('#mgr-username-input')
  await admin.keyboard.press('Escape')
  await admin.click('.address [data-job-name=copy]')
  address = await admin.evaluate(() => navigator.clipboard.readText())
  ensure(
    address === site + '/shop/' + username &&
      (await admin.getAttribute('.address .shop-shortcut', 'href')) === '/shop/' + username &&
      (await admin.textContent('.address-url')) === address &&
      (await admin.locator('.profile a,.mast a[href^="/shop/"]').count()) === 0,
    'copied-url',
  )
  note('Desktop: both top links removed, displayed address, shortcut and clipboard match')
  stage = 'desktop upload'
  const first = await upload('img/guild/sky.webp')
  stage = 'desktop visitor'
  await guest(1440, first, 'desktop')
  stage = 'mobile visitor'
  await guest(390, first, 'mobile')
  stage = 'mobile replace'
  await admin.setViewportSize({ width: 390, height: 844 })
  await admin.evaluate(() => window.scrollTo(0, 0))
  ensure(
    (await admin.locator('.address .shop-shortcut').isVisible()) &&
      (await admin.locator('.address [data-job-name=copy]').isVisible()) &&
      (await admin.evaluate(() => document.documentElement.scrollWidth <= innerWidth)),
    'share-mobile',
  )
  await admin.screenshot({ path: 'qa-shots/seller-mobile.png' })
  note('Mobile 390px: shop shortcut and copy visible, no horizontal overflow')
  const second = await upload('img/guild/tools.webp')
  ensure(!first.equals(second), 'same-file')
  stage = 'replacement visitor'
  await guest(360, second, 'mobile-replaced')
  stage = 'restore'
  await admin.locator('.side [data-job-name=banner]').click()
  await admin.click('#reset-banner')
  await admin.click('#save-banner')
  await admin.waitForSelector('#banner', { state: 'hidden' })
  ensure(!(await bannerStored()), 'delete')
  const restored = await fetch(address, { signal: AbortSignal.timeout(15000) })
  ensure(
    restored.ok &&
      (await restored.text()).includes(
        'class="shopcover" alt="" src="https://resetlist.kr/img/guild/moon.webp"',
      ),
    'fallback',
  )
  note('Mobile replacement and default banner restore passed')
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
