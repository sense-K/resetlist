import { setTimeout as pause } from 'node:timers/promises'
import { readFileSync } from 'node:fs'
const site = 'https://resetlist.kr'
const files = [
  '/admin/catalog.js',
  '/admin/catalog.css',
  '/admin/radar.js',
  '/admin/characters.css',
  '/admin/characters.js',
  '/admin/currencies.js',
]
const expected = files.map((path) => readFileSync(new URL('../../..' + path, import.meta.url), 'utf8').trim())
const routes = ['/trade/silverpalace/', '/trade/azurpromilia/']
async function read(path) {
  const r = await fetch(site + path, {
    headers: { 'Cache-Control': 'no-cache' },
    signal: AbortSignal.timeout(15000),
  })
  if (r.status !== 200) throw Error(path + ' HTTP ' + r.status)
  return r.text()
}
let failed
for (let n = 0; n < 24; n++) {
  try {
    const [admin, js, css, radar, charCss, charJs, inventory, register, bulk, silver, azur, map] =
      await Promise.all(
        ['/admin/', ...files, '/trade/register/', '/trade/bulk/', ...routes, '/sitemap.xml'].map(read),
      )
    const checks = {
      admin:
        admin.includes('id="game-tabs"') &&
        admin.includes('id="server-drawer"') &&
        admin.includes('id="catalog-issues"') &&
        files.every((f) => admin.includes(f)),
      listing: [register, bulk].every((html) =>
        html.includes(".eq('isActive', true).order('sortOrder').order('nameKo')"),
      ),
      assets: [js, css, radar, charCss, charJs, inventory].every((file, i) => file.trim() === expected[i]),
      recovery: js.includes('오류 보고서 복사') && js.includes('자동 복구 중'),
      trades: [silver, azur].every(
        (html, i) =>
          html.includes('rel="canonical" href="' + site + routes[i] + '"') &&
          html.includes('리세계·돌계 판매계정') &&
          html.includes('property="og:image"'),
      ),
      sitemap: routes.every((path) => map.split('<loc>' + site + path + '</loc>').length === 2),
    }
    failed = Object.keys(checks)
      .filter((k) => !checks[k])
      .join(',')
    if (!failed) break
  } catch (e) {
    failed = e.message.replace(/[^a-z0-9 ._/-]/gi, '').slice(0, 90)
  }
  await pause(5000)
}
if (failed) {
  console.log('::error::Public verification ' + failed)
  process.exitCode = 1
} else
  console.log(
    '::notice::Production inventory, register, bulk, JS/CSS match, recovery UI, Silver Palace and Azur Promilia HTTP 200, icons, canonical and sitemap OK',
  )
