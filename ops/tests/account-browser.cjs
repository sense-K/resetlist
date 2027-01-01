// Run from repository root with playwright-core. No requests leave the test browser.
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path')
const base = 'https://local.test'
const setup = () => {
  if (location.origin !== 'https://local.test' || window.top !== window) return
  const mode = localStorage.mode
  const user = mode ? { id: 'me', email: 'seller@example.invalid' } : null
  const me = {
    id: 'me',
    username: mode === 'first' ? localStorage.shopName : 'seller',
    nickname: '별빛모험가',
    avgRating: mode === 'first' ? null : 4.2,
    sellerGrade: mode === 'first' ? null : '우수 판매자',
  }
  const games = ['원신', '블루 아카이브', '니케', '명일방주 엔드필드'].map((nameKo, i) => ({
    id: 'g' + i,
    slug: ['genshin', 'bluearchive', 'nikke', 'endfield'][i],
    nameKo,
    isActive: true,
    imageUrl: '/test/g' + i,
    artImageUrl: '/favicon.svg',
  }))
  const server = { id: 'asia', gameId: 'g0', nameKo: '아시아' }
  const names = [
    '푸리나 나히다 카즈하',
    '미카 수시노 드히나',
    '흑련 레드후드 크라운',
    '레바테인 아델리아 로시',
  ]
  const ads = Array.from({ length: 32 }, (_, i) => ({
    id: 'l' + i,
    game: games[i % 4],
    gameId: games[i % 4].id,
    serverId: i % 2 ? 'kr' : 'asia',
    server: i % 2 ? { nameKo: '한국' } : server,
    userId: i < 8 ? 'me' : 'other',
    user: { username: '별빛모험가', nickname: '별빛모험가' },
    price: 10000 + 1000 * i,
    status: i === 1 ? 'trading' : i === 6 ? 'paused' : i === 7 ? 'sold' : 'active',
    chatLocked: i === 1,
    stock: i === 5 ? 0 : 1,
    type: i === 8 ? 'currency' : 'reroll',
    createdAt: new Date(Date.now() - (i + 1) * 60000).toISOString(),
    characters: (i === 31 ? '마지막캐릭터' : names[i % 4])
      .split(' ')
      .map((nameKo, j) => ({ character: { nameKo, imageUrl: '/test/c' + (i % 4) + j } })),
    currencies: i === 8 ? [{ amount: 12000, currency: { nameKo: '원석', imageUrl: '/favicon.svg' } }] : [],
  }))
  const trades = [
    { id: 'done1', status: 'completed', listing: ads[3], dealPrice: 11500 },
    { id: 'old', status: 'seller_confirmed', listing: ads[4] },
    { id: 'old2', status: 'cancelled', listing: { ...ads[5], game: { ...games[1], imageUrl: '/missing' } } },
  ].map((t) => ({
    ...t,
    createdAt: new Date().toISOString(),
    buyerId: 'me',
    sellerId: 'other',
    listingId: t.listing.id,
  }))
  const rooms = [
    { id: 'r1', trade_id: 'done1', stage: 'done', listing: 'l3' },
    { id: 'r2', stage: 'delivered', listing: 'l2' },
    { id: 'r3', stage: 'cancelled', listing: 'l0' },
  ].map((r) => ({
    ...r,
    buyer: 'me',
    seller: 'other',
    amount: 11000,
    nickname: '구매 상대',
    changed: new Date().toISOString(),
  }))
  rooms.push({
    id: 'sale',
    seller: 'me',
    buyer: 'other',
    stage: 'sent',
    checked_at: 'now',
    title: '블루 아카이브',
    amount: 11000,
    unread: 1,
  })
  const session = user ? { user } : null
  if (mode === 'legacy') {
    ads[0].status = 'trading'
    ads[7].autoCompletedAt = new Date().toISOString()
    trades.push({ id: 'pending', buyerId: 'other', sellerId: 'me', listingId: 'l0', status: 'active' })
  }
  const db = {
    storage: {
      from(bucket) {
        return {
          async upload(path, blob, options) {
            if (
              bucket !== 'rl-banners' ||
              path !== 'me/banner.webp' ||
              !options.upsert ||
              blob.type !== 'image/webp' ||
              blob.size > 2097152
            )
              throw Error()
            localStorage.banner = Date.now()
            return {}
          },
          async remove(paths) {
            if (paths[0] !== 'me/banner.webp') throw Error()
            localStorage.removeItem('banner')
            return {}
          },
        }
      },
    },

    auth: {
      getSession: async () => ({ data: { session } }),
      getUser: async () => ({ data: { user } }),
      onAuthStateChange() {},
      signInWithPassword: async () => {
        localStorage.mode = 'full'
        return {}
      },
      signUp: async (input) => {
        localStorage.mode = 'first'
        localStorage.confirmURL = input.options.emailRedirectTo
        return { data: { session: { user: { id: 'me' } }, user: { id: 'me' } } }
      },
      signInWithOAuth: async (input) => {
        window.oauthTarget = input.options.redirectTo
        return {}
      },
      resetPasswordForEmail: async () => ({}),
      signOut: async () => localStorage.clear(),
    },
    from(t) {
      let rows =
        {
          Game: games,
          Server: [server, { gameId: 'g1', nameKo: '한국' }],
          Listing: mode === 'first' ? [] : ads,
          User: mode ? [me, { id: 'other', nickname: '구매 상대' }] : [],
          Trade: mode === 'first' ? [] : trades,
        }[t] || []
      return {
        select() {
          return this
        },
        limit(n) {
          rows = rows.slice(0, n)
          return this
        },
        insert(data) {
          if (t !== 'User' || 'username' in data) throw Error('Expected a DB-assigned shop name')
          localStorage.shopName = data.nickname.toLowerCase()
          rows = [{ ...data, username: localStorage.shopName }]
          return this
        },
        update(data) {
          localStorage.write = JSON.stringify({ t, data })
          return this
        },
        order(k, opt) {
          if (k === 'price') rows = [...rows].sort((a, b) => (a.price - b.price) * (opt.ascending ? 1 : -1))
          return this
        },
        eq(k, v) {
          rows = rows.filter((r) => k.split('.').reduce((x, k) => x?.[k], r) === v)
          return this
        },
        in(k, vs) {
          rows = rows.filter((r) => vs.includes(r[k]))
          return this
        },
        gt(k, v) {
          rows = rows.filter((r) => r[k] > v)
          return this
        },
        gte(k, v) {
          rows = rows.filter((r) => r[k] >= v)
          return this
        },
        lte(k, v) {
          rows = rows.filter((r) => r[k] <= v)
          return this
        },
        range(a, b) {
          return { data: rows.slice(a, b + 1) }
        },
        then(resolve) {
          resolve({ data: rows })
        },
        single() {
          return { data: rows[0] }
        },
        maybeSingle() {
          return { data: rows[0] }
        },
      }
    },
    rpc: async (k, args) => {
      if (k === 'rl_seller_prices') {
        window.priceCalls = (window.priceCalls || 0) + 1
        return {
          data: {
            l0: { median: 12500, n: 7, chars: ['a', 'b'] },
            l2: { median: 10000, n: 6, chars: [] },
            l3: { median: null, n: 2, chars: ['c'] },
            l4: { median: 14000, n: 5, chars: [] },
          },
        }
      }
      if (k === 'rl_banner_version') return { data: Number(localStorage.banner) || null }
      if (k === 'rl_sales' && mode === 'full')
        return {
          data: [
            { time: new Date().toISOString(), amount: 31000, cost: 20000 },
            { time: new Date().toISOString(), amount: 2000 },
          ],
        }
      if (k === 'rl_shop_days')
        return { data: { [new Date(Date.now() + 32400000).toISOString().slice(0, 10)]: 23 } }
      if (args) localStorage.rpc = JSON.stringify({ k, args })
      return {
        data:
          k === 'rl_inventory'
            ? { l0: { number: 1, note: 'private' } }
            : k === 'rl_inbox' && mode === 'full'
              ? rooms
              : [],
      }
    },
    channel() {
      return this
    },
    on() {
      return this
    },
    subscribe() {},
  }
  window.supabase = { createClient: () => db }
}
;(async () => {
  const b = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args: ['--no-sandbox'],
  })
  try {
    const p = await b.newPage({ viewport: { width: 1440, height: 960 } })
    const errors = []
    p.on('pageerror', (e) => {
      console.error(e.message)
      errors.push(e.message)
    })
    p.setDefaultTimeout(5000)
    await p.addInitScript(setup)
    await p.route('**/*', (r) => {
      const url = new URL(r.request().url())
      if (url.origin !== base) return r.abort()
      if (url.pathname.startsWith('/test/')) {
        const asset = process.env.RL_ART && path.join(process.env.RL_ART, url.pathname.slice(6))
        return r.fulfill({ path: asset && fs.existsSync(asset) ? asset : 'favicon.svg' })
      }
      const file = '.' + url.pathname + (url.pathname.endsWith('/') ? 'index.html' : '')
      return fs.existsSync(file) ? r.fulfill({ path: file }) : r.fulfill({ status: 404, body: '' })
    })
    const shot = async (name) => {
      for (const width of [320, 390, 768, 880, 1024, 1440]) {
        await p.setViewportSize({ width, height: 960 })
        await p.evaluate(() => document.fonts.ready)
        assert(await p.evaluate(() => document.body.scrollWidth <= innerWidth), name + ' ' + width)
        if (name === 'seller' || name === 'first') {
          assert(await p.isVisible('.address'))
          assert.equal(await p.locator('.mast a[href^="/shop/"],.profile a[href^="/shop/"]').count(), 0)
          assert.equal(await p.locator('main a[href^="/shop/"]').count(), 1)
          assert(await p.isVisible('.address [data-job-name=copy]'))
        }
        if (width > 970 && ['first', 'seller'].includes(name)) {
          const columns = await p.locator('.side > :is(button,a):visible').evaluateAll((nodes) =>
            nodes.map((n) => {
              const icon = n.querySelector('svg')
              return [icon.getBoundingClientRect().left, parseFloat(getComputedStyle(n).gap)]
            }),
          )
          assert(columns.length >= 5)
          for (const column of columns) assert.deepEqual(column, columns[0], name + ' nav ' + width)
        }
        if (process.env.RL_SHOTS && [390, 1440].includes(width))
          await p.screenshot({ path: path.join(process.env.RL_SHOTS, name + width + '.png') })
      }
    }
    await p.goto(base + '/trade/genshin/')
    await p.waitForSelector('.card-shop-mini[href]')
    assert.equal(
      await p.locator('.card-shop-mini').first().getAttribute('href'),
      '/shop/' + encodeURIComponent('별빛모험가'),
    )
    assert.equal(await p.locator('.card-main').first().getAttribute('href'), '/listing/?id=l0')
    await p.selectOption('#server-filter', 'asia')
    assert.equal(await p.getAttribute('.game-price-link', 'href'), '/trade/price/?game=genshin&server=asia')
    await shot('trade')
    await p.goto(base + '/')
    await p.waitForSelector('#feed article')
    assert.equal(
      await p.locator('.navbar-menu a[href*="/price/"],#mobile-menu a[href*="/price/"]').count(),
      0,
    )
    await shot('home')
    assert.equal(await p.locator('#feed article').count(), 24)
    await p.click('.load-more')
    assert.equal(await p.locator('#feed article').count(), 28)
    await p.fill('#query', '마 지 막')
    await p.waitForFunction(() => document.querySelectorAll('#feed article').length === 1)
    assert.match(await p.innerText('#feed'), /마지막캐릭터/)
    await p.fill('#query', '')
    await p.click('[data-game=g0]')
    await p.waitForFunction(() => document.querySelectorAll('#feed article').length === 8)
    await p.click('#filter')
    await p.fill('#max', '15000')
    await p.selectOption('#server', '아시아')
    await p.click('#options button[type=submit]')
    assert.equal(await p.locator('#feed article').count(), 2)
    await p.selectOption('#sort', { index: 2 })
    assert.equal(await p.locator('#feed article').first().getAttribute('data-id'), 'l4')
    await p.click('.fav')
    await p.reload()
    await p.click('#filter')
    await p.check('#liked')
    await p.click('#options button[type=submit]')
    assert.equal(await p.locator('#feed article').count(), 1)
    await p.click('#filter')
    await p.click('.reset')
    await p.click('[data-type=currency]')
    await p.click('#options button[type=submit]')
    assert.equal(await p.locator('#feed article').count(), 1)
    assert.match(await p.innerText('#feed'), /원석/)
    await p.click('#seller')
    await p.waitForURL('**/auth/?next=*')
    assert.equal(new URL(p.url()).searchParams.get('next'), '/mypage/')
    await shot('auth')
    await p.click('.btn-google')
    assert.equal(await p.evaluate(() => window.oauthTarget), base + '/mypage/')
    await p.click('.auth-tab:nth-child(2)')
    await shot('signup')
    await p.fill('#signup-email', 'test@example.invalid')
    await p.fill('#signup-nickname', '별빛모험가')
    await p.fill('#signup-pw', 'fakepassword')
    await p.fill('#signup-pw-confirm', 'fakepassword')
    await p.click('#signup-btn')
    await p.waitForSelector('.noitems')
    assert.equal(await p.evaluate(() => localStorage.confirmURL), base + '/mypage/')
    assert.equal(await p.locator('.post-card').count(), 0)
    await shot('first')
    const firstPath = '/shop/' + encodeURIComponent('별빛모험가')
    assert.equal(await p.textContent('.address-url'), 'https://resetlist.kr/shop/별빛모험가')
    assert.equal(await p.getAttribute('.address .shop-shortcut', 'href'), firstPath)
    await p.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await p.click('.address [data-job-name=copy]')
    assert.equal(await p.evaluate(() => navigator.clipboard.readText()), 'https://resetlist.kr' + firstPath)
    await p.click('[data-job-name=settings]')
    await p.waitForSelector('#mgr-username-input')
    assert.equal(await p.inputValue('#mgr-username-input'), '별빛모험가')
    await p.keyboard.press('Escape')
    await p.evaluate(() => localStorage.clear())
    await p.goto(base + '/mypage/')
    await p.fill('#login-email', 'test@example.invalid')
    await p.fill('#login-pw', 'fakepassword')
    await p.click('#login-btn')
    await p.waitForSelector('.mine .post-card')
    await p.waitForSelector('.price-band .lower')
    assert.equal(await p.locator('.mine .price-band').count(), 4)
    assert.match(await p.innerText('[data-id=l0] .price-band'), /12,500원.*7건.*20% 낮음/s)
    assert.match(await p.innerText('[data-id=l2] .price-band'), /20% 높음/)
    assert.match(await p.innerText('[data-id=l3] .price-band'), /표본 부족/)
    assert.match(await p.innerText('[data-id=l4] .price-band'), /같음/)
    assert.equal(
      await p.getAttribute('[data-id=l0] .price-band a', 'href'),
      '/trade/price/?game=genshin&from=studio&server=asia&char=a&char=b#price=10000',
    )
    await shot('seller')
    if (process.env.RL_SHOTS) {
      for (const width of [390, 1440]) {
        await p.setViewportSize({ width, height: 1500 })
        await p
          .locator('.ledger')
          .screenshot({ path: path.join(process.env.RL_SHOTS, 'ledger' + width + '.png') })
      }
    }
    await p.click('.address .change-address')
    assert(await p.evaluate(() => document.activeElement.id === 'mgr-username-input'))
    assert.equal(await p.inputValue('#mgr-username-input'), 'seller')
    await p.keyboard.press('Escape')
    assert.equal(await p.getAttribute('.address .shop-shortcut', 'href'), '/shop/seller')
    assert.equal(await p.textContent('.address-url'), 'https://resetlist.kr/shop/seller')
    assert.match(await p.innerText('.address'), /내가 판매 중인 계정들을 다른 사람에게 전달해 주세요/)
    await p.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await p.click('.address [data-job-name=copy]')
    assert.equal(await p.evaluate(() => navigator.clipboard.readText()), 'https://resetlist.kr/shop/seller')
    assert.match(await p.innerText('.metrics'), /이번 달 판매/)
    assert.match(await p.innerText('.metrics'), /33,000/)
    assert.match(await p.innerText('.metrics'), /11,000/)
    assert.match(await p.innerText('.metrics'), /매입가 미기록 1건 제외/)
    await p.click('[data-job-name=view]')
    await p.waitForSelector('.mine.grid .post-card')
    assert.equal(await p.locator('.mine.grid .price-band').count(), 4)
    assert.equal(await p.evaluate(() => window.priceCalls), 1)
    await shot('sellerGrid')
    await p.click('[data-job-name=view]')
    await p.click('.chartTab button:last-child')
    await p.click('.period')
    assert.equal(await p.locator('.svgbox circle').count(), 30)
    await p.click('.side [data-job-name=banner]')
    await p.setInputFiles('#upload', {
      name: 'invalid.png',
      mimeType: 'image/png',
      buffer: Buffer.from('broken'),
    })
    await p.waitForSelector('#banner [role=status]:has-text("다른 사진")')
    assert(await p.isDisabled('#save-banner'))
    await p.setInputFiles('#upload', 'img/guild/sky.webp')
    await p.waitForSelector('#save-banner:enabled')
    await shot('banner')
    await p.click('#save-banner')
    await p.waitForSelector('#banner', { state: 'hidden' })
    assert(await p.evaluate(() => !!localStorage.banner))
    await p.click('.side [data-job-name=banner]')
    await p.click('#reset-banner')
    await p.click('#save-banner')
    await p.waitForSelector('#banner', { state: 'hidden' })
    assert(!(await p.evaluate(() => !!localStorage.banner)))
    assert.equal(await p.locator('.notice a').getAttribute('href'), '/chat/?id=sale')
    assert(await p.isDisabled('#bump-btn-l0'))
    assert.equal(await p.locator('[data-id=l1] [data-job-name=more]').count(), 0)
    await p.click('[data-id=l0] .more')
    assert.equal(await p.locator('#item-menu a').first().getAttribute('href'), '/trade/register/?copy=l0')
    await p.keyboard.press('Escape')
    await p.click('[data-status=paused]')
    assert.equal(await p.locator('.mine article').count(), 1)
    await p.click('[data-job-name=manage]')
    await p.waitForSelector('#inventory-search')
    await p.setViewportSize({ width: 390, height: 900 })
    await p.evaluate(() => scrollTo(0, 0))
    await p.click('.account-dropdown summary')
    await p.click('.account-dropdown a[href="/purchases/"]')
    await p.waitForSelector('.order')
    await shot('buy')
    assert.equal(await p.locator('.order').count(), 5)
    assert.equal(await p.locator('.order [data-job-name=receive]').count(), 1)
    assert.equal(await p.locator('.order a[href*="tradeId=done1"]').count(), 1)
    assert.equal(await p.locator('.order a[href="/chat/?id=r2"]').count(), 1)
    assert.equal(await p.locator('.order[data-trade=old2] .info img').getAttribute('src'), '/favicon.svg')
    assert.doesNotMatch(await p.innerText('main'), /private/)
    await p.click('[data-status=cancelled]')
    assert.equal(await p.locator('.order').count(), 2)
    await p.evaluate(() => (localStorage.mode = 'legacy'))
    await p.goto(base + '/mypage/')
    p.on('dialog', (d) => d.accept())
    assert.equal(await p.locator('[data-job-name=confirm]').innerText(), '계정 전달 완료')
    await p.click('[data-job-name=settings]')
    await p.fill('#mgr-username-input', 'test-shop')
    await p.fill('#mgr-bio-input', '상점 소개')
    await p.click('#mgr-save-btn')
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.write).data.shopBio), '상점 소개')
    await p.waitForEvent('load')
    await Promise.all([p.waitForEvent('load'), p.click('[data-job-name=confirm]')])
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.write).data.status), 'seller_confirmed')
    await Promise.all([p.waitForEvent('load'), p.click('[data-job-name=ack]')])
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.write).data.autoCompletedAt), null)
    await Promise.all([p.waitForEvent('load'), p.locator('[data-job-name=revert]').first().click()])
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.rpc).k), 'revert_auto_completed_listing')
    await p.click('[data-id=l2] .more')
    await Promise.all([p.waitForEvent('load'), p.click('[data-job-name=delete]')])
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.rpc).args.p_listing), 'l2')
    await p.goto(base + '/purchases/')
    await Promise.all([p.waitForEvent('load'), p.click('[data-job-name=receive]')])
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.write).data.status), 'sold')
    await p.evaluate(() => localStorage.clear())
    await p.goto(base + '/auth/?next=//elsewhere.invalid')
    await p.click('.btn-google')
    assert.equal(await p.evaluate(() => window.oauthTarget), base + '/')
    await p.goto(base + '/auth/#type=recovery')
    await p.waitForSelector('#reset-btn')
    await p.evaluate(() => localStorage.clear())
    const mod = await import('../../functions/shop/[username].js')
    const safeFetch = global.fetch
    const stamp = new Date().toISOString()
    const offers = ['원신', '명조', '원신'].map((nameKo, i) => ({
      id: 'o' + i,
      game: { nameKo, slug: 'g' + (i % 2) },
      price: 2000 - i,
      characters: [{ character: { nameKo: '푸리나' + i, imageUrl: '/favicon.svg' } }],
      status: 'active',
      createdAt: stamp,
      stock: 9,
      note: 'private',
      cost: 233,
    }))
    const offersFetch = async (url) => {
      if (url.includes('User?'))
        return Response.json([
          {
            id: 'me',
            username: 'luna',
            nickname: '달빛상점',
            shopBio: '가장 좋아하는 게임을 찾아보세요.',
            tradeCount: 2222,
          },
        ])
      if (url.includes('rpc/')) return Response.json(1725123456)
      assert(url.includes('status=eq.active&game.isActive=eq.true&stock=gt.0'))
      return Response.json([...offers, { id: 'hidden-sale', status: 'sold' }])
    }
    global.fetch = async (url) => {
      if (url.includes('User?')) {
        assert.equal(new URL(url).searchParams.get('username'), 'eq.별빛모험가')
        return Response.json([{ id: 'me', username: '별빛모험가', nickname: '별빛모험가' }])
      }
      return Response.json([])
    }
    for (const username of ['별빛모험가', encodeURIComponent('별빛모험가')]) {
      const shop = await mod.onRequest({ params: { username } })
      assert.equal(shop.status, 200)
      const body = await shop.text()
      assert(body.includes('href="https://resetlist.kr' + firstPath + '"'))
      assert(body.includes('data-name="별빛모험가"'))
    }
    for (const username of ['%zz', 'a%2Fb', 'abc&or=x', 'a'.repeat(21)]) {
      assert.equal((await mod.onRequest({ params: { username } })).status, 404)
    }
    const oldShop = () =>
      mod.onRequest({
        params: { username: 'SHOP0002' },
        request: new Request('https://resetlist.kr/shop/SHOP0002?ref=chat'),
      })
    for (const name of ['zzabhm', '별빛-2', '새주소']) {
      global.fetch = async (url) => {
        if (url.includes('User?')) return Response.json([])
        assert(url.endsWith('/rpc/rl_shop_redirect?p_name=shop0002'))
        return Response.json(name)
      }
      const moved = await oldShop()
      assert.equal(moved.status, 302)
      assert.equal(moved.headers.get('location'), '/shop/' + encodeURIComponent(name) + '?ref=chat')
      assert.equal(moved.headers.get('cache-control'), 'no-store')
    }
    for (const target of ['', 'shop0002', '//elsewhere.invalid', '../admin']) {
      global.fetch = async (url) => Response.json(url.includes('User?') ? [] : target)
      assert.equal((await oldShop()).status, 404)
    }
    global.fetch = async (url) =>
      url.includes('User?') ? Response.json([]) : new Response(null, { status: 500 })
    assert.equal((await oldShop()).status, 503)
    global.fetch = offersFetch
    assert.equal((await oldShop()).status, 200)
    const response = await mod.onRequest({ params: { username: 'luna' } })
    const html = await response.text()
    global.fetch = safeFetch
    assert.equal(response.status, 200)
    assert.doesNotMatch(html, /private|tradeCount|hidden-sale|매입가|차익|rl_inventory|rl_sales|stock|2222/)
    assert.match(html, /rl-banners\/me\/banner.webp\?v=1725123456/)
    await p.route('**/rl-banners/me/**', (r) => r.fulfill({ path: 'img/guild/moon.webp' }))
    await p.route(base + '/shop/luna', (r) => r.fulfill({ contentType: 'text/html', body: html }))
    await p.goto(base + '/shop/luna')
    await p.waitForSelector('#offers .post-card')
    await shot('shop')
    assert(await p.isHidden('.shop-owner-actions'))
    await p.click('[data-game=g0]')
    assert.equal(await p.locator('#offers .post-card').count(), 2)
    await p.selectOption('.sort select', { index: 1 })
    assert.equal(await p.locator('#offers article').first().getAttribute('data-id'), 'o2')
    await p.fill('.search input', '푸리나 0')
    assert.equal(await p.locator('#offers article').count(), 1)
    await p.click('#ask')
    assert.equal(await p.getAttribute('.choices a', 'href'), '/chat/?listing=o0')
    assert.deepEqual(errors, [])
    console.log('Home filters, auth returns, seller states, purchase merge, mobile menu and recovery passed')
  } finally {
    await b.close()
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
