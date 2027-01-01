import assert from 'node:assert/strict'
import { test } from 'node:test'
import { onRequest as sitemap } from '../../functions/sitemap.xml.js'
import { onRequest as trade } from '../../functions/trade/[slug].js'
test('Only published trade URLs are discoverable, including games with no guide', async (t) => {
  const azur = { id: 'azur', slug: 'azurpromilia', nameKo: '아주르 프로밀리아', isActive: false }
  const games = [
    azur,
    ...['epicseven', 'epic7', 'genshin', 'cookie-run', 'price', 'bad&slug'].map((slug) => ({
      id: slug,
      slug,
      isActive: true,
    })),
  ]
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input)
    const filter = url.searchParams
    if (url.pathname.endsWith('/Listing')) return Response.json([])
    assert.equal(filter.get('isActive'), 'eq.true')
    if (url.pathname.endsWith('/Character')) {
      if (filter.get('gameId') === 'eq.azur') return Response.json([{ nameKo: '난향자' }])
      assert.equal(filter.get('gameId'), 'in.("genshin")')
      return Response.json([{ gameId: 'genshin', slug: 'test' }])
    }
    return Response.json(
      games.filter((g) => g.isActive && (!filter.has('slug') || filter.get('slug') === 'eq.' + g.slug)),
    )
  })
  const page = () => trade({ params: { slug: azur.slug } })
  assert.equal((await page()).status, 404)
  assert.doesNotMatch(await (await sitemap()).text(), /azurpromilia/)
  azur.isActive = true
  azur.imageUrl = 'https://is1-ssl.mzstatic.com/azur.jpg'
  const xml = await (await sitemap()).text()
  assert.match(xml, /\/trade\/azurpromilia\/<\/loc>/)
  assert.doesNotMatch(xml, /bad&|\/game\/azurpromilia|\/trade\/epicseven\//)
  for (const part of [
    'trade/epic7',
    'trade/cookierunkingdom',
    'trade/price',
    'game/genshin/characters/test',
  ]) {
    assert.equal(xml.split('https://resetlist.kr/' + part + '/</loc>').length, 2)
  }
  const html = await (await page()).text()
  assert.match(html, /<title>.*아주르 프로밀리아/)
  assert.match(html, /name="description" content="아주르 프로밀리아/)
  assert.match(html, /<title>아주르 프로밀리아 리세계·돌계 판매계정 [|] 리세리스트<[/]title>/)
  assert.match(html, /<h1 .*아주르 프로밀리아 리세계·돌계 판매계정/)
  assert.match(html, /class="seo-intro".*난향자.*아주르 돌계/)
  assert.match(html, /name="keywords" content=".*아주르 리세계, 아주르 돌계/)
  const structured = JSON.parse(html.match(/ld[+]json">(.+?)<[/]script>/)[1])
  assert.equal(structured.image, azur.imageUrl)
  assert.ok(html.includes(`property="og:image" content="${azur.imageUrl}"`))
  assert.ok(html.includes(`<img src="${azur.imageUrl}"`))
  assert.equal(structured['@type'], 'CollectionPage')
  assert.equal(structured.breadcrumb.itemListElement[1].item, structured.url)
  azur.nameKo = '</script><script>alert(1)</script>'
  assert.ok(!(await (await page()).text()).includes('<script>alert(1)'))
  assert.ok(html.includes('rel="canonical" href="https://resetlist.kr/trade/azurpromilia/"'))
})
test('Sitemap database errors are transient, not cacheable empty results', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 500 }))
  const res = await sitemap()
  assert.equal(res.status, 503)
  assert.equal(res.headers.get('Cache-Control'), 'no-store')
})

import { onRequest as storefront } from '../../functions/shop/[username].js'
test('Shop sitemap deduplicates paged active inventory, excludes bad handles and fails safely', async (t) => {
  const entry = (username, isActive = true) => ({ shop: { username }, game: { isActive } })
  let offline = false
  t.mock.method(globalThis, 'fetch', async (input) => {
    const { pathname, searchParams: q } = new URL(input)
    if (pathname.endsWith('/Game')) return Response.json([])
    assert(pathname.endsWith('/Listing'))
    assert.equal(q.get('status'), 'eq.active')
    assert.equal(q.get('stock'), 'gt.0')
    assert.equal(q.get('game.isActive'), 'eq.true')
    if (offline) return new Response(null, { status: 500 })
    return Response.json(
      q.get('offset') === '0'
        ? Array(500).fill(entry('한글'))
        : [entry('한글'), entry('zzabhm'), entry('hidden', false), entry('bad&'), { shop: null }],
    )
  })
  const xml = await (await sitemap()).text()
  assert.equal(xml.match(/\/shop\//g).length, 2)
  assert(xml.includes('/shop/' + encodeURIComponent('한글') + '</loc>'))
  assert(xml.includes('/shop/zzabhm</loc>'))
  offline = true
  assert.equal((await sitemap()).status, 503)
})

test('Shop metadata follows the live catalog and never embeds private fields or an executable bio', async (t) => {
  const user = {
    id: 'owner',
    username: '달빛',
    nickname: '별빛',
    shopBio: '소개</script><script>alert(1)</script>',
  }
  let listings = ['원신', '원신', '니케'].map((nameKo, i) => ({
    id: 'id' + i,
    type: i === 2 ? 'currency' : 'reroll',
    price: 15000,
    status: 'active',
    game: { nameKo },
    note: 'hidden-note',
    cost: 123,
    tradeCount: 123,
  }))
  t.mock.method(globalThis, 'fetch', async (input) => {
    const { pathname, searchParams: q } = new URL(input)
    if (pathname.endsWith('/User')) return Response.json([user])
    if (pathname.includes('/rpc/')) return Response.json(123)
    assert.equal(q.get('status'), 'eq.active')
    assert.equal(q.get('stock'), 'gt.0')
    assert.equal(q.get('game.isActive'), 'eq.true')
    return Response.json(listings)
  })
  const html = async () => (await storefront({ params: { username: user.username } })).text()
  const page = await html()
  assert.match(page, /<title>별빛 상점 \| 원신·니케 리세계·돌계 판매 - 리세리스트/)
  assert.match(page, /name="description".*별빛.*원신.*니케.*소개/)
  assert.match(page, /name="robots" content="index,follow"/)
  assert.doesNotMatch(page, /<script>alert|hidden-note|tradeCount|"cost"/)
  const ld = JSON.parse(page.match(/ld\+json">(.+?)<\/script>/)[1])
  assert.equal(ld.url, 'https://resetlist.kr/shop/' + encodeURIComponent(user.username))
  assert.equal(ld.mainEntity.numberOfItems, 3)
  assert.equal(ld.mainEntity.itemListElement[0].item.priceCurrency, 'KRW')
  listings = listings.slice(2)
  assert.match(await html(), /<title>별빛 상점 \| 니케 돌계 판매/)
  listings = []
  const empty = await html()
  assert.match(empty, /name="robots" content="noindex,follow"/)
  assert.doesNotMatch(empty, /ld\+json/)
})
