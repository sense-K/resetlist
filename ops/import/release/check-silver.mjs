import { chromium } from 'playwright'
import { setTimeout as pause } from 'node:timers/promises'
const base = 'https://resetlist.kr',
  path = '/trade/silverpalace/',
  url = base + path
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome',
  headless: true,
})
try {
  const page = await browser.newPage({ locale: 'ko-KR' })
  const read = async (path) => {
    const r = await fetch(base + path, {
      redirect: 'error',
      headers: { 'Cache-Control': 'no-cache' },
      signal: AbortSignal.timeout(20000),
    })
    if (r.status !== 200) throw Error(path + ' HTTP ' + r.status)
    if (/noindex|none/i.test(r.headers.get('x-robots-tag') || '')) throw Error('indexing restricted')
    return r.text()
  }
  let last = 'HTTP',
    checked = false
  for (let n = 0; n < 40; n++) {
    try {
      const [html, robots, map] = await Promise.all([path, '/robots.txt', '/sitemap.xml'].map(read))
      const schema = JSON.parse(
        html.match(/<script type="application\/ld\+json">(.+?)<\/script>/)?.[1] || '{}',
      )
      const name = '실버 팰리스 리세계·돌계 판매계정'
      const icon = schema.image
      const checks = {
        title: html.includes('<title>' + name + ' | 리세리스트</title>'),
        description: /name="description" content="실버 팰리스[^"]+실버 돌계/.test(html),
        terms: ['실버 팰리스 돌계', '실버 팰리스 리세계', '실버 리세계', '실버 돌계'].every((k) =>
          html.includes(k),
        ),
        h1: /<h1 [^>]+>.*실버 팰리스 리세계·돌계 판매계정<\/h1>/.test(html),
        intro: /class="seo-intro">.*(구시아|그라티아|그림)/.test(html),
        canonical: html.includes('rel="canonical" href="' + url + '"'),
        schema:
          schema.url === url &&
          schema['@type'] === 'CollectionPage' &&
          schema.breadcrumb?.['@type'] === 'BreadcrumbList' &&
          schema.breadcrumb.itemListElement[1].item === url,
        robots:
          robots.includes('Sitemap: ' + base + '/sitemap.xml') &&
          robots.includes('Allow: /trade/') &&
          !robots.includes('Disallow: ' + path) &&
          !html.includes('noindex'),
        map: map.split('<loc>' + url + '</loc>').length === 2,
        icon:
          !!icon &&
          html.includes('property="og:image" content="' + icon + '"') &&
          html.includes('<img src="' + icon + '"') &&
          html.includes('name="twitter:image" content="' + icon + '"'),
      }
      last = Object.keys(checks)
        .filter((k) => !checks[k])
        .join(',')
      if (!checked || !last)
        console.log(
          '::notice::HTTP 200 verified ' +
            Object.keys(checks)
              .filter((k) => checks[k])
              .join(', ') +
            ' / pending ' +
            (last || 'none'),
        )
      checked = true
      if (!last) {
        const r = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 })
        if (r.status() !== 200) throw Error('Browser HTTP')
        await page.waitForFunction(
          (img) => {
            const h = document.querySelector('#game-page-title img')
            const side = document.querySelector('#sidebar-games a[href="/trade/silverpalace/"] img')
            return [h, side].every((x) => x?.complete && x.naturalWidth > 0 && x.currentSrc === img)
          },
          icon,
          { timeout: 15000 },
        )
        const dim = await page.locator('#game-page-title img').evaluate((i) => i.naturalWidth)
        console.log('::notice::Chrome verified icon in live header and sidebar ' + dim + 'px / ' + icon)
        break
      }
      if (last === 'icon' && n >= 3) break
    } catch (e) {
      last =
        e.name +
        ' ' +
        e.message
          .split('\n')[0]
          .replace(/[^a-zA-Z0-9 .,/:_-]/g, '')
          .slice(0, 100)
    }
    if (n < 39) await pause(8500)
  }
  if (last) {
    console.log('::error::Verification ' + last)
    process.exitCode = 1
  }
} finally {
  await browser.close()
}
