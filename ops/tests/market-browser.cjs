const { chromium } = require('playwright-core')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const path = require('node:path')
const vm = require('node:vm')
const read = (file) => fs.readFileSync(file, 'utf8')
const source = read('js/config.js')
const gate = source.slice(source.indexOf('const ADSENSE'), source.indexOf('function makeAdUnit'))
for (const pathname of [
  '/',
  '/listing/',
  '/shop/example',
  '/chat/',
  '/trade/register/',
  '/privacy/',
  '/game/nikke/characters/',
  '/terms/',
  '/admin/',
  '/trade/price/nikke/',
  '/guide/',
]) {
  const ctx = { document: { querySelector: () => null }, location: { pathname } }
  assert.equal(vm.runInNewContext(gate + ';adsAllowed()', ctx), false)
}
assert.equal(read('ads.txt').trim(), 'google.com, pub-2411291444354261, DIRECT, f08c47fec0942fa0')
assert.ok(source.includes("client: 'ca-pub-2411291444354261'"))
const setup = () => {
  let rows = {
    Game: [
      { id: 'g', slug: 'nikke', nameKo: '니케' },
      { id: 'gg', slug: 'genshin', nameKo: '원신' },
    ],
    Server: [{ id: 'kr', nameKo: '한국' }],
    Character: [
      { id: 'a', nameKo: '소다' },
      { id: 'b', nameKo: '밀크' },
    ],
  }
  const db = {
    auth: {
      getUser: async () => ({ data: { user: null } }),
      getSession: async () => ({ data: { session: null } }),
    },
    from(table) {
      return {
        select() {
          return this
        },
        eq() {
          return this
        },
        order() {
          return this
        },
        range() {
          return this
        },
        then(resolve) {
          resolve({ data: rows[table] || [] })
        },
      }
    },
    async rpc(method, args) {
      window.last = args
      if (window.err) return { error: true }
      let n = window.empty ? 0 : args.p_ids.length > 1 ? 1 : 13
      return {
        data: {
          n,
          sellers: n ? 4 : 0,
          rank: n
            ? [
                { name: '홍련', n: 5 },
                { name: '레드 후드', n: 3 },
              ]
            : [],
          avg: n ? 41000 : null,
          min: n ? 9000 : null,
          max: n ? 80000 : null,
          median: n ? 40000 : null,
          q1: 26000,
          q3: 51000,
          bins: [1, 3, 5, 4, 0],
          checked: '2026-10-12T08:00:00Z',
          sales: n ? { recent: { median: 32000, n: 24 }, prior: { median: 29000, n: 18 } } : {},
        },
      }
    },
  }
  window.supabase = { createClient: () => db }
}
;(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args: ['--no-sandbox'],
  })
  try {
    const errors = []
    for (const width of [1280, 360]) {
      const page = await browser.newPage({ viewport: { width, height: 960 } })
      page.setDefaultTimeout(4000)
      page.on('pageerror', (e) => errors.push(e.message))
      await page.addInitScript(setup)
      const origin = 'https://local.test'
      const mod = await import(path.resolve('functions/game/nikke/characters/[slug].js'))
      const orig = global.fetch
      global.fetch = async (url) =>
        Response.json(url.includes('/Character?slug=') ? [{ id: 'a', nameKo: '소다', slug: 'soda' }] : [])
      const detail = await (await mod.onRequest({ params: { slug: 'soda' } })).text()
      global.fetch = orig
      await page.route('**/*', async (route) => {
        const url = new URL(route.request().url())
        if (url.origin !== origin) return route.abort()
        if (url.pathname.endsWith('/soda/')) return route.fulfill({ contentType: 'text/html', body: detail })
        const file = '.' + url.pathname + (url.pathname.endsWith('/') ? 'index.html' : '')
        if (!fs.existsSync(file)) return route.abort()
        return route.fulfill({ path: file })
      })
      const fits = async () =>
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          true,
          page.url(),
        )
      await page.goto(origin + '/trade/price/?game=nikke&server=kr&char=a&from=studio#price=32000')
      await page.getByText(/판매자 센터의 유사 매물/).waitFor()
      assert.equal(await page.inputValue('#market-price'), '32,000')
      assert.equal(await page.inputValue('#market-server'), 'kr')
      assert.equal(await page.locator('#market-picks button').count(), 1)
      await fits()
      await page.goto(origin + '/trade/price/nikke/?char=a')
      await page.locator('#market-picks button').waitFor()
      await page.fill('#market-price', '69000')
      await page.getByText(/상위 25%/).waitFor()
      await page.evaluate(() => document.fonts.ready)
      await fits()
      if (process.env.QA_DIR) await page.screenshot({ path: process.env.QA_DIR + '/price-' + width + '.png' })
      assert.equal(await page.locator('#rl-ad-loader').count(), 0)
      await page.fill('#market-query', '밀')
      await page.locator('#market-suggestions button').click()
      await page.getByText(/판매글 5건/).waitFor()
      assert.deepEqual(await page.evaluate(() => window.last.p_ids), ['a', 'b'])
      await page.evaluate(() => (window.empty = true))
      await page.selectOption('#market-server', 'kr')
      await page.getByText(/현재 일치하는/).waitFor()
      await page.evaluate(() => (window.err = true))
      await page.getByLabel('밀크 제외').click()
      await page.evaluate(() => {
        window.err = false
        window.empty = false
      })
      await page.getByText('다시 시도').click()
      await page.locator('.market-metrics').waitFor()
      await page.goto(origin + '/guide/')
      assert.equal(await page.locator('#rl-ad-loader').count(), 1)
      await fits()
      await page.goto(origin + '/game/nikke/characters/soda/')
      await page.locator('.market-metrics').waitFor()
      assert.equal(await page.locator('#rl-ad-loader').count(), 1)
      await fits()
      await page.addInitScript(() => (window.empty = true))
      await page.reload()
      await page.getByText(/현재 일치하는/).waitFor()
      assert.equal(await page.locator('#rl-ad-loader').count(), 0)
      await page.close()
    }
    assert.deepEqual(errors, [])
    console.log(
      'market responsive, comparison, retry, empty state, character details and ad eligibility passed',
    )
  } finally {
    await browser.close()
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
assert.doesNotMatch(read('_redirects'), /^\/guide\/\s+\S+/m)
