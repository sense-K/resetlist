// Run from the repo root. Exercise the actual home links, not a copy of the slug mapping.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const read = path => fs.readFileSync(path, 'utf8')
const files = require('node:child_process').execSync('git ls-files "*.html" "functions/*.js"', {encoding:'utf8'}).trim().split('\n')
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
const html = read('index.html').split('class="guild-tiles">')[1].split('</div>')[0]
const tiles = [...html.matchAll(/href="([^"]+)"/g)].map(([,pathname]) => {
  const slot = {replaceChildren(image) { this.image = image }}
  return {pathname,slot,querySelector:()=>slot}
})
const games = ['nikke','epicseven','bluearchive','wuwa'].map(slug=>({
  slug, imageUrl:slug+'.png', artImageUrl:slug+'.webp', emoji:'✦'
}))
const db = {from(){return this},select(){return this},eq(){return this},order(){return this},data:games}
const document = {querySelector:()=>null,getElementById:()=>null,querySelectorAll:()=>tiles}
const config = read('js/config.js')
const source = config.slice(config.indexOf('const SLUG_TO_PATH'), config.indexOf('async function loadAndRenderGameUI'))
const load = config.match(/async function loadAndRenderGameUI[\s\S]*?\n}/)[0]
vm.runInNewContext(source + load + '\nloadAndRenderGameUI(null)',{db,document,Image:class {}}).then(()=>{
  assert.deepEqual(tiles.map(t=>t.slot.image.src),['bluearchive.png','wuwa.png','epicseven.png','nikke.png'])
  const {slot} = tiles[2]
  slot.image.onerror()
  assert.equal(slot.image.src,'epicseven.webp')
  slot.image.onerror()
  assert.equal(slot.textContent,'✦')
  console.log(count,'page heads and game image selection passed')
})
