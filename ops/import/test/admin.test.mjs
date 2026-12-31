import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { fixture } from './db.mjs'
import { claim, processJob } from '../worker.mjs'

test('admin browser: radar → draft → preview → approve → publish → direct character', async (t) => {
  const db = await fixture()
  t.after(() => db.close())
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(4000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => {
    if (d.type() === 'alert') errors.push(d.message())
    d.accept()
  })
  await db.query('insert into "GameRadar"(key,item)values($1,$2)', [
    '별빛',
    {
      nameKo: '별빛',
      nameEn: 'Star',
      date: new Date().toISOString().slice(0, 10),
      platforms: ['PC'],
      url: 'https://example.org',
    },
  ])
  await page.exposeFunction('query', async ({ table, filters, update, insert, rpc, args }) => {
    if (rpc) {
      const sql =
        rpc === 'rl_catalog_create'
          ? 'select rl_catalog_create($1,$2,$3,$4) id'
          : 'select rl_catalog_request($1,$2,$3,$4,$5)'
      return {
        data: (
          await db.query(
            sql,
            rpc === 'rl_catalog_create'
              ? Object.values(args)
              : [args.g, args.action, args.urls, args.k, args.expected],
          )
        ).rows[0].id,
      }
    }
    if (table === 'Currency') return { data: [] }
    assert.ok(
      ['ImportLog', 'CharacterSync', 'Game', 'Server', 'Character', 'GameRadar', 'RadarStatus'].includes(table),
    )
    if (insert)
      await db.query('insert into "Character"(id,"gameId","nameKo","isActive")values($1,$2,$3,true)', [
        insert.id,
        insert.gameId,
        insert.nameKo,
      ])
    if (update && table === 'Game')
      await db.query('update "Game" set "isActive"=$1 where id=$2', [update.isActive, filters.id])
    const data = (await db.query('select * from "' + table + '"')).rows.filter((r) =>
      Object.entries(filters).every(([k, v]) => r[k] === v),
    )
    return { data: table === 'RadarStatus' ? data[0] : data, count: data.length }
  })
  await page.route('**/*', (route) => {
    const { origin, pathname } = new URL(route.request().url())
    if (origin !== 'https://local.test') return route.abort()
    if (pathname === '/js/config.js')
      return route.fulfill({
        contentType: 'application/javascript',
        body: `
      const ADMIN_EMAIL='admin'
      const db={auth:{getSession:async()=>({data:{session:{user:{email:ADMIN_EMAIL}}}})},
      rpc:(rpc,args)=>query({rpc,args}),
      from(table){const req={table,filters:{}}
        return {select(){return this},order(){return this},limit(){return this},maybeSingle(){return this},
         eq(k,v){req.filters[k]=v;return this},update(obj){req.update=obj;return this},insert(obj){req.insert=obj;return this},
         then(ok,fail){return query(req).then(ok,fail)}}}}
    `,
      })
    if (!['/admin/index.html', '/admin/catalog.js', '/admin/radar.js', '/css/style.css'].includes(pathname))
      return route.abort()
    return route.fulfill({
      body: readFileSync(new URL('../../..' + pathname, import.meta.url)),
      contentType: pathname.endsWith('html')
        ? 'text/html'
        : pathname.endsWith('js')
          ? 'application/javascript'
          : 'text/css',
    })
  })
  await page.goto('https://local.test/admin/index.html')
  const run = async () =>
    processJob(db, await claim(db), {
      collect: async () => ({ source: 'test', rows: [{ nameKo: '루미', imageUrl: 'https://example.org/a.png' }] }),
      read: async () => Buffer.from('mock'),
      store: async () => 'https://example.org/verified.webp',
      notify: async () => {},
    })
  const click = (label) => page.getByRole('button', { name: label }).first().click()
  try {
    await click(/신작 대시보드/)
    await click('게임 등록 →')
    assert.equal(await page.isChecked('#catalog-auto'), false)
    assert.match(await page.textContent('#catalog-connection'), /연결 대기/)
    await page.check('#catalog-auto')
    assert.equal(await page.inputValue('#new-game-slug'), 'star')
    await click(/비공개 등록/)
    await page.locator('[data-action=pause]').waitFor()
    assert.equal(await run(), 'ok')
    await click('새로고침')
    await page.locator('[data-action=apply]').click()
    await page.locator('[data-action=pause]').waitFor()
    assert.equal(await run(), 'ok')
    await click('새로고침')
    await page.locator('[data-action=pause]').click()
    await page.locator('[data-action=resume]').click()
    await page.locator('[data-action=pause]').waitFor()
    assert.equal(await run(), 'ok')
    await click('새로고침')
    assert.equal((await db.query('select count(*)::int as n from "Character"')).rows[0].n, 1)
    await page.locator('[data-action=publish]').click()
    await page.locator('[data-action=publish]').waitFor({ state: 'detached' })
    assert.equal((await db.query('select * from "Game"')).rows[0].isActive, true)
    await page.locator('[data-action=manual]').click()
    await page.waitForFunction(() => document.querySelector('#char-game-select').value)
    await page.fill('#new-char-name', '유나')
    await page.locator('[onclick="addCharacter()"]').click()
    await page.locator('#chars-table-body').getByText('유나').waitFor()
  } finally {
    assert.deepEqual(errors, [])
  }
})
