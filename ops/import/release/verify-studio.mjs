import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
const site = 'https://resetlist.kr'
const read = async (path) => {
  const res = await fetch(site + path, {
    headers: { 'cache-control': 'no-cache' },
    signal: AbortSignal.timeout(15000),
  })
  if (!res.ok) throw Error(path + ' status ' + res.status)
  return res.text()
}
const files = [
  'js/studio.js',
  'js/dashboard.js',
  'js/storefront.js',
  'js/shop-actions.js',
  'js/home.js',
  'js/account-cards.js',
  'js/shop-sales.js',
  'css/home.css',
  'css/storefront.css',
  'css/studio.css',
  'css/shop-settings.css',
]
const checks = [
  ['/', '최신 판매글'],
  ['/mypage/', '/js/studio.js'],
  ['/purchases/', '내 구매 내역'],
  ['/auth/', 'signup-email'],
  ['/trade/register/', '판매자 센터에서 확인하세요'],
  ['/trade/bulk/', '/mypage/'],
]
let failure
for (let i = 0; i < 24; i++) {
  try {
    await Promise.all(
      files.map(async (path) => {
        if ((await read('/' + path)).trim() !== readFileSync(path, 'utf8').trim())
          throw Error('stale ' + path)
      }),
    )
    await Promise.all(
      checks.map(async ([path, term]) => {
        if (!(await read(path)).includes(term)) throw Error('page ' + path)
      }),
    )
    const page = await read('/shop/shop0152')
    const raw = page.match(/<script id="shop-data" type="application\/json">([^<]*)<\/script>/)?.[1]
    if (
      !raw ||
      !page.includes('/js/storefront.js') ||
      /rl_inventory|rl_sales|매입가|매매 차익|shop-stats/.test(page)
    )
      throw Error('storefront check')
    const items = JSON.parse(raw)
    if (
      !Array.isArray(items) ||
      items.some((l) =>
        Object.keys(l).some(
          (k) =>
            ![
              'id',
              'type',
              'price',
              'createdAt',
              'bumpedAt',
              'images',
              'game',
              'server',
              'characters',
              'currencies',
            ].includes(k),
        ),
      )
    )
      throw Error('unexpected offer fields')
    const cover = await fetch(site + '/img/guild/moon.webp')
    if (!cover.ok || !cover.headers.get('content-type')?.includes('image/webp')) throw Error('cover')
    const config = readFileSync('js/config.js', 'utf8')
    const key = config.match(/const SUPABASE_ANON_KEY = '([^']+)'/)[1]
    const api = 'https://ltcibadxwkupwjikqzik.supabase.co/rest/v1/rpc/'
    const headers = { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }
    for (const [name, params] of [
      ['rl_banner_version', { p_owner: 'studio-smoke' }],
      ['rl_shop_days', {}],
      ['rl_inventory', {}],
      ['rl_sales', {}],
    ]) {
      const res = await fetch(api + name, { method: 'POST', headers, body: JSON.stringify(params) })
      if (name === 'rl_banner_version' ? !res.ok : ![401, 403, 404].includes(res.status))
        throw Error(name + ' anon ' + res.status)
    }
    console.log(
      'Verified production home, seller center, auth, purchases, registration, public store, cover, static assets and anonymous RPC restrictions',
    )
    failure = null
    break
  } catch (e) {
    failure = e
    console.log('Waiting for production:', e.message.slice(0, 100))
    await delay(6000)
  }
}
if (failure) process.exitCode = 1
