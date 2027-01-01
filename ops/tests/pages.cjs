// Run from the repo root. Exercise the actual home links, not a copy of the slug mapping.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const read = (path) => fs.readFileSync(path, 'utf8')
const files = require('node:child_process')
  .execSync('git ls-files "*.html" "functions/*.js"', { encoding: 'utf8' })
  .trim()
  .split('\n')
let count = 0
for (const file of files) {
  const source = read(file)
  if (!source.includes('/css/style.css') && file.endsWith('.js')) continue
  for (const [, head] of source.matchAll(/<head[^>]*>([\s\S]*?)<\/head>/g)) {
    assert(head.includes('/css/style.css'), file)
    assert(head.includes(file === 'index.html' ? '/css/home.css' : '/css/pages.css'), file)
    count++
  }
}
const html = read('index.html')
assert.ok(html.includes('href="/mypage/"'))
assert.ok(html.includes('/js/account-cards.js'))
assert.ok(!html.includes('guild-tiles'))
for (const path of ['mypage', 'purchases', 'auth']) {
  const page = read(path + '/index.html')
  assert(page.includes('/css/home.css'))
  assert(page.includes('noindex'))
}
const script = read('js/account-cards.js')
const ctx = vm.createContext({
  document: {
    querySelector: () => ({ querySelectorAll: () => [], addEventListener() {} }),
    getElementById: () => ({}),
  },
  renderNavbar: () => '',
})
vm.runInContext(script, ctx)
assert.match(ctx.marketGameIcon({ imageUrl: '/icon.png', artImageUrl: '/art.png' }), /src="\/icon.png".*art.png/)
assert.equal(ctx.marketGameIcon({ emoji: '🍪' }), '🍪')
assert.equal(ctx.marketGameIcon({ imageUrl: 'javascript:bad' }), '🎮')
assert(ctx.matchesListing({ game: { nameKo: '블루 아카이브' } }, '블루아카이브'))
console.log(count, 'page heads and game image selection passed')
