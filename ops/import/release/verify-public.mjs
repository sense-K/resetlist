import { setTimeout as wait } from 'node:timers/promises'
const site = 'https://resetlist.kr'
const path = '/trade/azurpromilia/'
const canonical = site + path
async function read(path) {
  const r = await fetch(site + path, {
    headers: { 'Cache-Control': 'no-cache' },
    signal: AbortSignal.timeout(14000),
  })
  if (!r.ok) throw Error(path + ' HTTP ' + r.status)
  if (path.startsWith('/trade/') && r.headers.get('x-robots-tag')?.includes('noindex')) throw Error('noindex')
  return r.text()
}
let last
for (let i = 0; i < 18; i++) {
  try {
    const [page, map, robots, admin] = await Promise.all(
      [path, '/sitemap.xml', '/robots.txt', '/admin/'].map(read),
    )
    const schema = JSON.parse(page.match(/<script type="application\/ld\+json">(.+?)<\/script>/)?.[1] || '{}')
    const checks = {
      title: page.includes('<title>아주르 프로밀리아 리세계·돌계 판매계정 | 리세리스트</title>'),
      alias: page.includes('아주르 돌계') && page.includes('아주르 리세계'),
      description: /name="description" content="아주르 프로밀리아.*아주르 돌계/.test(page),
      h1: /<h1[^>]+>.*아주르 프로밀리아 리세계·돌계 판매계정/.test(page),
      seoIntro: /class="seo-intro".*난향자/.test(page),
      canonical: page.includes('rel="canonical" href="' + canonical + '"'),
      schema:
        schema.url === canonical &&
        schema['@type'] === 'CollectionPage' &&
        schema.breadcrumb?.['@type'] === 'BreadcrumbList',
      sitemap: map.split('<loc>' + canonical + '</loc>').length === 2,
      robots:
        robots.includes('Sitemap: ' + site + '/sitemap.xml') &&
        !robots.includes('Disallow: ' + path) &&
        !page.includes('noindex'),
      admin: admin.includes('스토어 자동 검색'),
    }
    last = Object.keys(checks)
      .filter((k) => !checks[k])
      .join(', ')
    if (!last) {
      const icon =
        schema.image &&
        page.includes('property="og:image" content="' + schema.image + '"') &&
        page.includes('<img src="' + schema.image + '"')
      console.log(
        '::notice::Live HTTP 200 / Korean title, alias, description, H1, character names, canonical, JSON-LD, robots OK / sitemap once / icon ' +
          Boolean(icon),
      )
      if (icon) {
        const image = await fetch(schema.image, { redirect: 'error', signal: AbortSignal.timeout(15000) })
        if (!image.ok || !image.headers.get('content-type')?.startsWith('image/'))
          throw Error('Store icon inaccessible')
        await image.body.cancel()
      }
      process.exit(0)
    }
  } catch (e) {
    last = e.message.slice(0, 80)
  }
  await wait(5000)
}
console.log('::error::Public verification ' + last)
process.exitCode = 1
