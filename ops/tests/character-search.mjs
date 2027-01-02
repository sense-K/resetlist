import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const { chromium } = createRequire(new URL('../import/package.json', import.meta.url))('playwright')
const read = (path) => readFileSync(path, 'utf8')
function part(s, from, to) {
  const a = s.indexOf(from),
    b = s.indexOf(to, a + 1)
  assert.ok(a >= 0 && b > a, from)
  return s.slice(a, b)
}
const config = part(read('js/config.js'), 'function characterSearchKey', 'function renderFooter')
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' })
try {
  for (const width of [360, 1280]) {
    for (const [route, id, grid] of [
      ['cookierunkingdom', 'cf-search-input', 'cf-char-list'],
      ['register', 'char-search', 'char-grade-list'],
      ['bulk', 'modal-char-search', 'modal-char-list'],
    ]) {
      const s = read('trade/' + route + '/index.html')
      const page = await browser.newPage({ viewport: { width, height: 840 } })
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      const input = s.match(new RegExp('<input[^>]*id="' + id + '"[^>]*>'))[0]
      await page.setContent(input + '<div id="cf-selected-bar"></div><div id="' + grid + '"></div>')
      const setup = `const allCurrencies=[], GAME_SLUG='cookie-run', selectedGame={slug:GAME_SLUG},charStore={},filterChars={},modalTempChars={},selectedChars={};
  const allChars= [{id:'a',nameKo:'용감한 쿠키',tier:'커먼'},{id:'b',nameKo:'파인 드래곤 쿠키',tier:'드래곤'},{id:'c',nameKo:'용과 드래곤',tier:'드래곤'}],allFilterChars=allChars;`
      const code =
        route === 'cookierunkingdom'
          ? part(s, 'const GRADE_ORDER_MAP', 'let filterChars') +
            part(s, 'function filterCharsBySearch', 'function applyCharFilter')
          : route === 'bulk'
            ? part(s, 'const GRADE_ORDER_MAP', 'async function init') +
              part(s, 'function renderModalCharGrid', 'function clickModalChar')
            : part(s, 'const GRADE_ORDER_MAP', 'function clickChar')
      await page.addScriptTag({ content: config + setup + code })
      for (const term of ['파인드래곤', ' 파 인  드래곤 ', '파인　드래곤 쿠키', '파인 드 래 곤']) {
        await page.fill('#' + id, term)
        assert.deepEqual(errors, [])
        assert.deepEqual(await page.locator('.char-name-label').allTextContents(), ['파인 드래곤 쿠키'])
      }
      await page.fill('#' + id, '없는이름')
      assert.match(await page.locator('#' + grid).innerText(), /검색 결과/)
      await page.fill('#' + id, ' ')
      assert.deepEqual(await page.locator('.char-name-label').allTextContents(), [
        '파인 드래곤 쿠키',
        '용과 드래곤',
        '용감한 쿠키',
      ])
      if (route === 'bulk') {
        await page.addScriptTag({ content: read('js/import-sales.js') })
        assert.equal(
          await page.evaluate(
            () => parseSales([saleHeaders, ['12000', '', '파인드래곤쿠키:2', '']])[0].chars.b.count,
          ),
          2,
        )
      }
      await page.close()
    }
  }
  console.log('Character spacing, empty results, grade order and bulk import passed at 360px and 1280px')
} finally {
  await browser.close()
}
