import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { fixture, currencyFixture } from './db.mjs'
import { claim, processJob } from '../worker.mjs'

test('admin browser: radar → draft → preview → approve → publish → direct character', async (t) => {
  const db = await fixture()
  const currencyRPC = await currencyFixture(db)
  t.after(() => db.close())
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(7000)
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
  await db.query('insert into "GameRadar"(key,item)values($1,$2)', [
    '달빛',
    {
      nameKo: '달빛',
      date: new Date().toISOString().slice(0, 10),
      platforms: ['PC'],
      url: 'https://store.steampowered.com/app/123456/',
      source: 'Steam',
    },
  ])
  await page.exposeFunction('query', async ({ table, filters, update, insert, remove, range, rpc, args }) => {
    if (rpc === 'rl_inventory_summary')
      return { data: (await db.query('select rl_inventory_summary() result')).rows[0].result }
    if (rpc === 'rl_server_admin')
      return {
        data: (await db.query('select rl_server_admin($1,$2,$3) result', [args.g, args.action, args.payload]))
          .rows[0].result,
      }
    if (rpc === 'rl_currency_admin') return { data: await currencyRPC(args.g, args.action, args.payload) }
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
      ['ImportLog', 'CharacterSync', 'Game', 'Server', 'Character', 'GameRadar', 'RadarStatus'].includes(
        table,
      ),
    )
    if (insert) {
      const saved = []
      for (const row of [insert].flat()) {
        const cols = Object.keys(row)
        assert.ok(cols.every((k) => /^[a-zA-Z]+$/.test(k)))
        const sql =
          'insert into "Character" ("' +
          cols.join('","') +
          '") values (' +
          cols.map((_, i) => '$' + (i + 1)).join(',') +
          ') returning id'
        saved.push(...(await db.query(sql, Object.values(row))).rows)
      }
      return { data: saved }
    }
    if (table === 'Character' && (remove || update)) {
      const cols = Object.keys(update || {})
      assert.ok(cols.every((k) => /^[a-zA-Z]+$/.test(k)))
      const values = [filters.id, filters.gameId, ...Object.values(update || {})]
      const op = remove
        ? 'delete from "Character"'
        : 'update "Character" set ' + cols.map((k, i) => '"' + k + '"=$' + (i + 3)).join(',')
      if (filters.updatedAt) values.push(filters.updatedAt)
      const guard = filters.updatedAt ? ' and "updatedAt"=$' + values.length : ''
      return {
        data: (await db.query(op + ' where id=$1 and "gameId"=$2' + guard + ' returning id', values)).rows,
      }
    }
    if (update && table === 'Game')
      await db.query('update "Game" set "isActive"=$1 where id=$2', [update.isActive, filters.id])
    const data = (await db.query('select * from "' + table + '"')).rows.filter((r) =>
      Object.entries(filters).every(([k, v]) => r[k] === v),
    )
    return {
      data: table === 'RadarStatus' ? data[0] : range ? data.slice(range[0], range[1] + 1) : data,
      count: data.length,
    }
  })
  await page.route('**/*', (route) => {
    const { origin, pathname } = new URL(route.request().url())
    if (origin !== 'https://local.test') return route.abort()
    if (pathname === '/js/config.js')
      return route.fulfill({
        contentType: 'application/javascript',
        body: `
      const ADMIN_EMAIL='admin'
      const db={auth:{getSession:async()=>({data:{session:{user:{email:ADMIN_EMAIL,id:'test-admin'}}}})},
      storage:{from:bucket=>({
        upload:async(path,blob)=>{window.uploaded=[bucket,path,blob.type];return {error:null}},
        getPublicUrl:path=>({data:{publicUrl:'https://local.test/storage/'+path}})
      })},
      rpc:(rpc,args)=>query({rpc,args}),
      from(table){const req={table,filters:{}}
        return {range(a,b){req.range=[a,b];return this},delete(){req.remove=true;return this},select(){return this},order(){return this},limit(){return this},maybeSingle(){return this},
         eq(k,v){req.filters[k]=v;return this},update(obj){req.update=obj;return this},insert(obj){req.insert=obj;return this},
         then(ok,fail){return query(req).then(ok,fail)}}}}
    `,
      })
    if (
      ![
        '/admin/index.html',
        '/admin/characters.js',
        '/admin/currencies.js',
        '/admin/characters.css',
        '/admin/catalog.js',
        '/admin/catalog.css',
        '/admin/radar.js',
        '/css/style.css',
        '/css/pages.css',
      ].includes(pathname)
    )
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
      collect: async () => ({
        source: 'test',
        evidence: [
          { label: '공식 홈페이지', url: 'https://example.org/characters', status: '확인', count: 1 },
        ],
        rows: [{ nameKo: '루미', imageUrl: 'https://example.org/a.png' }],
      }),
      read: async () => Buffer.from('mock'),
      store: async () => 'https://example.org/verified.webp',
      notify: async () => {},
    })
  const click = (label) => page.getByRole('button', { name: label }).first().click()
  try {
    await click(/신작 대시보드/)
    const card = (name) => page.locator('#radar-list article').filter({ hasText: name })
    const snapshot = async (name) => {
      if (process.env.RL_SHOTS) await page.screenshot({ path: process.env.RL_SHOTS + '/' + name + '.png' })
    }
    await card('별빛').waitFor()
    await snapshot('radar')
    await card('별빛').getByText('정보 수정 후 등록').click()
    assert.equal(await page.isChecked('#catalog-auto'), true)
    assert.match(await page.textContent('#catalog-connection'), /연결 대기/)
    await page.check('#catalog-auto')
    assert.equal(await page.inputValue('#new-game-slug'), 'star')
    await page.click('#catalog-submit')
    await page.locator('[data-action=pause]').waitFor()
    assert.equal(await run(), 'ok')
    await click('새로고침')
    await page.getByText('출처별 탐색 결과').first().click()
    assert.match(await page.locator('#catalog-details').innerText(), /공식 홈페이지 ↗ · 1건/)
    await page.locator('[data-action=apply]').click()
    await page.locator('[data-action=pause]').waitFor()
    assert.equal(await run(), 'ok')
    await click('새로고침')
    await page.locator('#catalog-tools > summary').click()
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
    await page.locator('#char-drawer .primary').click()
    await page.locator('#chars-table-body').getByText('유나').waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.click('[data-act=menu]')
    await click(/신작 대시보드/)
    await card('달빛').waitFor()
    await snapshot('mobile')
    await card('달빛')
      .getByRole('button', { name: /비공개 등록/ })
      .click()
    await page.locator('[data-action=pause]').waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    const draft = (await db.query(`select * from "Game" where "nameKo"='달빛'`)).rows[0]
    assert.equal((await currencyRPC(draft.id)).games.find((g) => g.id === draft.id).state, 'queued')
    assert.equal(draft.nameEn, '달빛')
    assert.equal(draft.slug, 'steam-123456')
    assert.equal(draft.isActive, false)
    assert.equal(
      (await db.query('select * from "Server" where "gameId"=$1', [draft.id])).rows[0].nameKo,
      '통합',
    )
    assert.equal(
      (await db.query('select request from "CharacterSync" where game_id=$1', [draft.id])).rows[0].request,
      'preview',
    )
    await snapshot('pending')
    await page.locator('[data-action=radar]').click()
    await page.locator('#radar-drafts button').filter({ hasText: '달빛' }).click()
    await page.locator('[data-action=pause]').waitFor()
    assert.equal(
      await processJob(db, await claim(db), {
        collect: async () => {
          throw Error('호환되는 도감 없음')
        },
        notify: async () => {},
      }),
      'failed',
    )
    await page.locator('#catalog-panel').getByText('새로고침').click()
    await page.locator('[data-action=paste]').waitFor()
    assert.equal(await page.locator('[data-action=publish]').count(), 0)
    await snapshot('missing')
    await page.locator('[data-action=paste]').click()
    await page.fill('#catalog-names', '루미, 루미\n유나')
    await snapshot('paste')
    await page.fill('#catalog-names', '<시엘>')
    await page.click('#catalog-add-names')
    await page.getByText(/150자 이내/).waitFor()
    await page.fill('#catalog-names', '루미, 루미\n유나')
    await page.click('#catalog-add-names')
    await page.locator('[data-action=publish]').waitFor()
    await snapshot('publish')
    await page.locator('[data-action=paste]').click()
    await page.fill('#catalog-names', '루미')
    await page.click('#catalog-add-names')
    await page.getByText(/모두 이미 등록/).waitFor()
    await page.locator('#catalog-paste .btn-gray').click()
    assert.equal((await db.query('select * from "Character" where "gameId"=$1', [draft.id])).rows.length, 2)
    await page.locator('[data-action=publish]').click()
    await page.locator('[data-action=publish]').waitFor({ state: 'detached' })
    assert.equal((await db.query('select * from "Game" where id=$1', [draft.id])).rows[0].isActive, true)
    await page.fill('#new-game-nameko', '달빛')
    await page.click('#catalog-submit')
    await page.getByText(/이미 등록된 게임이에요/).waitFor()
    assert.equal((await db.query('select * from "Game"')).rows.length, 2)
    await page.fill('#new-game-nameko', '새로운 별')
    await page.click('#catalog-submit')
    await page.locator('[data-action=pause]').waitFor()
    assert.match(
      (await db.query(`select slug from "Game" where "nameKo"='새로운 별'`)).rows[0].slug,
      /^game-[a-z0-9]+$/,
    )
    // Exercise the operator queue with the same game having two catalog types.
    const held = [
      { name: '라피', reason: '이미지 재시도' },
      { name: '아니스', reason: '이미지 재시도' },
      { name: '네온', reason: '한국어 이름 확인' },
      { name: '소다', reason: '출시 예정' },
      { name: '라플라스', reason: '출시 예정' },
    ]
    const samples = [
      [
        'nikke',
        '니케',
        '✦',
        {
          source: 'nikke',
          mode: 'sync',
          total: 207,
          existing: 208,
          held,
          added: Array(37).fill('추가'),
          updated: 3,
          missing: ['유지할 캐릭터'],
        },
      ],
      ['umamusume', '우마무스메 프리티 더비', '🐴', { error: '서버에서 응답하지 않음' }],
      [
        'starrail',
        '붕괴 스타레일',
        '🚆',
        { mode: 'preview', source: 'starrail', token: 'check', total: 1, candidates: [{ name: '단항' }] },
      ],
      ['silverpalace', '실버 팰리스', '🌙', { mode: 'sync' }],
      ['genshin', '원신', '✧', { mode: 'sync', held: held.slice(3) }],
      ['bluearchive', '블루 아카이브', '💠', { mode: 'sync' }],
    ]
    for (const [id, name, emoji, result] of samples) {
      await db.query(
        'insert into "Game"(id,slug,"nameKo","nameEn",emoji,"isActive")values($1,$1,$2,$3,$4,true)',
        [id, name, id === 'silverpalace' ? 'Silver Palace' : id, emoji],
      )
      await db.query(
        `insert into "CharacterSync"(game_id,result,enabled,checked,due)
        values($1,$2,$3,now(),now()+interval '1 hour')`,
        [id, result, result.mode !== 'preview'],
      )
    }
    await db.exec(`insert into "CharacterSync"(game_id,kind,result)values('umamusume','support','{}');
      update "RadarStatus" set checked=now();`)
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.evaluate(() => loadGames())
    const filter = (kind) => page.locator('[data-filter="' + kind + '"]')
    const list = page.locator('#catalog-tasks button')
    const guide = page.locator('#catalog-guide')
    const panel = page.locator('#catalog-panel')
    const capture = async (name) => {
      if (process.env.RL_SHOTS) await panel.screenshot({ path: process.env.RL_SHOTS + '/' + name + '.png' })
    }
    await page.evaluate(() => showSection('games'))
    const inbox = page.locator('#catalog-decisions')
    assert.equal(await page.locator('#catalog-filters').isVisible(), false)
    assert.equal(await inbox.locator('button').count(), 2)
    assert.match(await inbox.innerText(), /단항 · 신규 등록 검토/)
    assert.match(await inbox.innerText(), /네온 · 한국어 이름 확인/)
    assert.doesNotMatch(await inbox.innerText(), /출시 예정|원신|이미지|수집 실패|실버 팰리스/)
    await capture('catalog-simple')
    await page.setViewportSize({ width: 390, height: 844 })
    await capture('catalog-simple-mobile')
    await inbox.getByText('니케').click()
    assert.match(await guide.innerText(), /네온/)
    assert.equal(await page.locator('#catalog-panel [data-action]:visible').count(), 1)
    assert.ok(await panel.evaluate((e) => e.scrollWidth <= e.clientWidth))
    await capture('catalog-one')
    await page.click('#catalog-back')
    await inbox.getByText('붕괴 스타레일').click()
    assert.equal(await page.locator('[data-action=apply]').isVisible(), true)
    await db.exec(
      `update "CharacterSync" set result=result||'{"recipe":{"by":"filename"},"rediscovered":true}'::jsonb where game_id='starrail'`,
    )
    await page.evaluate(() => catalog.refresh())
    assert.match(await guide.innerText(), /새 수집 방법/)
    assert.match(await guide.innerText(), /초상 파일명/)
    await db.exec(`update "CharacterSync" set result=result-'recipe'-'rediscovered' where game_id='starrail'`)
    await page.evaluate(() => catalog.refresh())
    await page.click('#catalog-back')
    await page.click('#catalog-issues')
    assert.equal(await filter('error').getAttribute('aria-pressed'), 'true')
    await page.click('#catalog-back')
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.click('#catalog-all')
    await filter('approve').click()
    assert.match(await guide.innerText(), /등록 후보 1건/)
    assert.equal(await list.count(), 1)
    await filter('error').click()
    await list.filter({ hasText: '우마무스메' }).click()
    assert.match(await guide.innerText(), /다음 자동 수집/)
    assert.equal(await page.locator('#catalog-guide [data-action=sync]').count(), 0)
    await page.evaluate(() =>
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: async (s) => (window.testReport = s) },
      }),
    )
    await page.locator('[data-action=report]').click()
    assert.match(await page.evaluate(() => window.testReport), /우마무스메/)
    assert.doesNotMatch(await page.evaluate(() => window.testReport), /https|서버에서 응답하지 않음/)
    await db.exec(
      `update "CharacterSync" set result='{"recovery":{"reason":"network","state":"retry"},"error":"HTTP 503"}' where game_id='umamusume' and kind='character'`,
    )
    await page.evaluate(() => catalog.refresh())
    assert.match(await guide.innerText(), /직접 재시도할 필요가 없어요/)
    assert.equal(await page.locator('#catalog-guide button').count(), 0)
    await db.exec(
      `update "CharacterSync" set result='{"recovery":{"state":"inspect","reason":"source"},"error":"도감 형식 변경"}' where game_id='umamusume' and kind='character'`,
    )
    await page.evaluate(() => catalog.refresh())
    assert.match(await guide.innerText(), /도감 형식/)
    await db.exec(
      `update "CharacterSync" set result='{"recovery":{"state":"inspect","reason":"source"},"error":"공식 사이트·위키·공략에서 한국어 이름과 이미지가 있는 목록을 못 찾았어요."}' where game_id='umamusume' and kind='character'`,
    )
    await page.evaluate(() => catalog.refresh())
    await page.locator('[data-action=report]').click()
    assert.match(await page.evaluate(() => window.testReport), /한국어 이름과 이미지가 함께 있는 캐릭터 목록/)
    await filter('all').click()
    await list.filter({ hasText: '니케' }).click()
    assert.match(await guide.innerText(), /3건/)
    await capture('catalog-default')
    await page.locator('[data-action=held]').click()
    assert.equal(await page.locator('#catalog-held li').count(), 3)
    assert.match(await page.locator('#catalog-held').innerText(), /라피, 아니스/)
    await capture('catalog-desktop')
    await filter('hold').click()
    assert.equal(await list.count(), 2)
    await list.filter({ hasText: '원신' }).click()
    assert.match(await guide.innerText(), /출시일까지|출시까지/)
    await page.fill('#catalog-search', '실버팰리스')
    assert.equal(await list.count(), 0)
    await page.locator('[data-action=reset]').click()
    await page.fill('#catalog-search', 'silver pa')
    assert.equal(await list.count(), 1)
    assert.match(await guide.innerText(), /할 일이 없어요/)
    await page.selectOption('#catalog-visibility', 'private')
    assert.equal(await list.count(), 0)
    await page.evaluate(() => catalog.open('umamusume'))
    assert.match(await page.innerText('.catalog-game'), /우마무스메/)
    await page.click('#catalog-all')
    await page.fill('#catalog-search', '서포트')
    assert.equal(await list.count(), 1)
    assert.match(await page.innerText('.catalog-game'), /서포트/)
    await page.fill('#catalog-search', '')
    await page.setViewportSize({ width: 390, height: 844 })
    await filter('hold').click()
    await list.filter({ hasText: '니케' }).click()
    await page.locator('[data-action=held]').click()
    await capture('catalog-mobile')
    assert.ok(await panel.evaluate((e) => e.scrollWidth <= e.clientWidth))
    await page.setViewportSize({ width: 320, height: 720 })
    assert.ok(await panel.evaluate((e) => e.scrollWidth <= e.clientWidth))
    await page.locator('[data-action=held]').click()
    assert.equal(await page.locator('#catalog-held').isVisible(), false)
    await page.locator('#catalog-config summary').click()
    await page.fill('#catalog-url', 'https://example.org/unsaved')
    await page.evaluate(() => catalog.refresh())
    assert.equal(await page.inputValue('#catalog-url'), 'https://example.org/unsaved')
    assert.equal(await filter('hold').getAttribute('aria-pressed'), 'true')
    await db.exec(`update "CharacterSync" set result='{}' where game_id='nikke'`)
    await page.evaluate(() => catalog.refresh())
    assert.equal(await filter('all').getAttribute('aria-pressed'), 'true')
    assert.match(await page.innerText('.catalog-game'), /니케/)
    await filter('error').click()
    assert.equal(await page.inputValue('#catalog-url'), '')
    assert.equal(await page.locator('#catalog-config').evaluate((e) => e.open), false)
    await db.exec(`update "CharacterSync" set result='{}',request=null,enabled=true;
      update "Game" set "isActive"=true`)
    await page.evaluate(() => showSection('games'))
    assert.equal(await inbox.locator('button').count(), 0)
    assert.match(await inbox.innerText(), /확인할 일이 없어요/)
    assert.equal(await page.locator('#catalog-issues').isVisible(), false)
    await t.test(
      'character management keeps game, search and visibility in sync with the saved roster',
      async () => {
        await db.exec(`
        insert into "Character"(id,"gameId","nameKo","nameEn",tier,"isActive",kind)
          select 'hero-'||i,'genshin','테스트 캐릭터 '||i,'Hero '||i,case when i%2=0 then 'S' else 'A' end,true,'character'
          from generate_series(1,501) i;
        insert into "ImportLog"(id,game,"ranAt",added,updated,detail)
          values('genshin-log','genshin',now(),1,0,'{"added":["등록 확인"],"recovered":true}');`)
        await page.click('#game-tabs [data-tab=characters]')
        await page.locator('#char-game-select:enabled').waitFor()
        await page.click('#char-game-select')
        await page.fill('#char-pane input', 'genshin')
        await page.locator('#char-options button').click()
        await page.getByText('501명', { exact: true }).first().waitFor()
        assert.equal(await page.locator('#chars-table-body .row').count(), 7)
        await page.click('[aria-label="2페이지"]')
        await page.click('#char-tools')
        assert.equal(await page.locator('#genshin-meta-btn').isVisible(), true)
        assert.equal(await page.locator('#sr-meta-btn').isVisible(), false)
        await page.click('#char-pane [data-act=history]')
        await page
          .locator('#auto-sync-status')
          .getByText(/등록 확인/)
          .waitFor()
        assert.match(await page.innerText('#auto-sync-status'), /자동 복구 완료/)
        await page.keyboard.press('Escape')
        await page.fill('#char-query', 'hero501')
        await page.click('#char-filter')
        await page.selectOption('#char-tier', 'S')
        assert.match(await page.innerText('#chars-table-body'), /조건에 맞는/)
        await page.selectOption('#char-tier', 'A')
        await page.locator('#chars-table-body .edit').click()
        await page.fill('#new-char-name', '수정한 캐릭터')
        await page.fill('#new-char-element', '불')
        await page.fill('#new-char-weaponType', '한손검')
        await page.setInputFiles('#char-upload', {
          name: 'picture.png',
          mimeType: 'image/png',
          buffer: readFileSync(new URL('../../../img/characters/endfield/ardelia.png', import.meta.url)),
        })
        await page.click('#char-drawer .primary')
        await page.locator('#chars-table-body').getByText('수정한 캐릭터').waitFor()
        const hero = async () => (await db.query(`select * from "Character" where id='hero-501'`)).rows[0]
        assert.equal((await hero()).element, '불')
        assert.equal((await hero()).weaponType, '한손검')
        assert.match((await hero()).imageUrl, /test-admin\/character-.+\.webp$/)
        assert.equal((await page.evaluate(() => window.uploaded))[2], 'image/webp')
        assert.equal(await page.inputValue('#char-query'), 'hero501')
        await page.selectOption('#char-state', 'true')
        await page.click('.dots')
        await page.click('[data-act=toggle]')
        await page.locator('#chars-table-body .empty').waitFor()
        assert.equal((await hero()).isActive, false)
        await page.selectOption('#char-state', 'false')
        await page.setViewportSize({ width: 360, height: 800 })
        await page.locator('#chars-table-body .edit').click()
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
        await db.exec(`update "Character" set "updatedAt"=now(),"nameKo"='동시 변경' where id='hero-501'`)
        await page.fill('#new-char-name', '나중에 저장한 변경')
        await page.click('#char-drawer .primary')
        await page.getByText(/목록이 변경되었거나/).waitFor()
        assert.equal((await hero()).nameKo, '동시 변경')
        await page.keyboard.press('Escape')
        await page.evaluate(() => characters.refresh())
        await page.click('.dots')
        await page.click('[data-act=remove]')
        await page.keyboard.press('Escape')
        assert.ok(await hero())
        await page.click('.dots')
        await page.click('[data-act=remove]')
        await page.click('[data-act=confirm-delete]')
        await page.locator('#char-drawer').waitFor({ state: 'hidden' })
        assert.equal(await hero(), undefined)
        await page.click('#char-tools')
        await page.click('#char-pane [data-act=catalog]')
        await page.locator('#catalog-details').getByText(/원신/).first().waitFor()
      },
    )
    await t.test(
      'currency management: review, manual collection, upload, ordering and visibility',
      async () => {
        await page.setViewportSize({ width: 1280, height: 850 })
        await page.click('#game-tabs [data-tab=currencies]')
        await page.locator('#currency-game').getByText(/원신/).waitFor()
        await page.getByText('미수집', { exact: true }).waitFor()
        await page.click('#currency-overview')
        await page.selectOption('#currency-state', 'idle')
        await page.fill('#currency-search', '원신')
        await page.click('#currency-options [data-act=retry]')
        await page.selectOption('#currency-state', 'queued')
        await page.locator('#currency-options .chooser').filter({ hasText: '원신' }).click()
        await page.locator('#currency-summary').getByText('수집 대기').waitFor()
        await db.exec(`update rl.currency_jobs set due=now()+interval '1 day';
         update rl.currency_jobs set due=now() where game_id='genshin';select rl.currency_tick();
         insert into net._http_response(id,status_code,content)
         select request_id,200,'{"candidates":[{"nameKo":"원석","ratePerUnit":160,"kind":"currency","source":"https://example.org/test"}]}'
         from rl.currency_jobs where game_id='genshin';
         update rl.currency_jobs set due=now() where game_id='genshin';select rl.currency_tick()`)
        await page.click('#currency-summary [data-act=reload]')
        await page.click('#currency-summary [data-act=review]')
        await page.click('#currency-pane [data-act=candidate]')
        assert.equal(await page.inputValue('#currency-rate'), '160')
        await page.click('#currency-drawer .primary')
        await page.locator('#currency-rows .name').getByText('원석').waitFor()
        const list = async () => (await currencyRPC('genshin')).rows
        assert.equal((await list())[0].ratePerUnit, 160)
        await page.click('#currency-add')
        await page.fill('#currency-name', '원 석')
        await page.click('#currency-drawer .primary')
        await page
          .locator('#currency-error')
          .getByText(/이미 등록/)
          .waitFor()
        await page.fill('#currency-name', '만남의 인연')
        await page.fill('#currency-rate', '1')
        await page.setInputFiles('#currency-upload', {
          name: 'test.png',
          mimeType: 'image/png',
          buffer: readFileSync(new URL('../../../img/characters/endfield/ardelia.png', import.meta.url)),
        })
        await page.click('#currency-drawer .primary')
        await page.locator('#currency-rows .name').getByText('만남의 인연').waitFor()
        assert.match((await list())[1].imageUrl, /test-admin\/currency-.+\.webp$/)
        await page.dragAndDrop('#currency-rows [data-index="0"] .handle', '#currency-rows [data-index="1"]')
        await page.locator('#currency-rows [data-index="0"]').getByText('만남의 인연').waitFor()
        assert.equal((await list())[0].nameKo, '만남의 인연')
        await page.setViewportSize({ width: 360, height: 800 })
        await page.fill('#currency-query', '원석')
        await page.click('#currency-rows .dots')
        await page.click('#currency-pane [data-act=toggle]')
        await page.locator('#currency-rows .status.off').waitFor()
        assert.equal((await list())[1].isActive, false)
        await page.selectOption('#currency-filter', 'false')
        await page.click('#currency-rows .edit')
        await page.fill('#currency-rate', '')
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
        await page.click('#currency-drawer .primary')
        await page.locator('#currency-drawer').waitFor({ state: 'hidden' })
        assert.equal((await list())[1].ratePerUnit, null)
        await page.click('#currency-rows .dots')
        await page.click('#currency-pane [data-act=toggle]')
        await page.locator('#currency-rows .empty').waitFor()
        assert.equal((await list())[1].isActive, true)
        await page.click('#currency-game')
        await page.fill('#currency-search', '니케')
        await page.locator('#currency-options .chooser').first().click()
        await page.locator('#currency-game').getByText(/니케/).waitFor()
        assert.equal(await page.inputValue('#currency-query'), '')
        assert.equal(await page.locator('#currency-rows .row').count(), 0)
      },
    )
    await t.test(
      'game tabs keep the same game across server review, roster, currency and overview',
      async () => {
        await db.exec(`insert into "Server"(id,"gameId","nameKo","nameEn") values('placeholder','nikke','통합','Global');
       insert into rl.inventory_jobs(game_id,resource,checked,due,found_count,candidates)
       values('nikke','server',now(),now()+interval '7 days',1,'{"한국":{"key":"한국","nameKo":"한국","source":"https://example.org/servers","kind":"guide"}}')
       on conflict(game_id,resource) do update set candidates=excluded.candidates,checked=now(),due=excluded.due,found_count=1`)
        await page.click('#game-tabs [data-tab=servers]')
        await page.locator('#server-game').getByText(/니케/).waitFor()
        await page.click('#server-summary [data-act=review]')
        await page.click('#server-pane [data-act=candidate]')
        assert.ok(await page.isChecked('#server-hide-default'))
        await page.click('#server-drawer .primary')
        await page.locator('#server-rows .name').getByText('한국').waitFor()
        await page.locator('#server-rows .status.off').waitFor()
        await page.click('#server-add')
        await page.fill('#server-name', '일본')
        await page.click('#server-drawer .primary')
        await page.locator('#server-rows .name').getByText('일본').waitFor()
        await page.click('#server-overview')
        await page.click('#server-drawer [data-act=retry_all]')
        await page.locator('#server-summary').getByText('수집 대기').waitFor()
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
        await page.click('#game-tabs [data-tab=characters]')
        await page.locator('#char-game-select').getByText(/니케/).waitFor()
        await page.click('#game-tabs [data-tab=games]')
        await page.locator('.catalog-game').getByText(/니케/).waitFor()
        assert.equal(await page.inputValue('#managed-game'), 'nikke')
        await page.selectOption('#managed-game', 'genshin')
        await page.click('#game-summary [data-open=servers]')
        await page.locator('#server-game').getByText(/원신/).waitFor()
        await db.exec(`update rl.server_jobs set candidates='{"아시아":{"key":"아시아","nameKo":"아시아","source":"https://example.org/regions","kind":"edition"}}' where game_id='nikke'`)
        await page.click('#game-tabs [data-tab=games]')
        await page.locator('.catalog-game').getByText(/원신/).waitFor()
        await page.selectOption('#managed-game', '')
        await inbox.getByText('서버 후보 1건').click()
        await page.locator('#server-summary').getByText('서비스 지역 참고 1건').waitFor()
        await page.click('#server-pane [data-act=candidate]')
        await page.click('#server-drawer .primary')
        assert.equal(await page.locator('#server-form input:invalid').count(), 1)
        await page.keyboard.press('Escape')
      },
    )
  } finally {
    assert.deepEqual(errors, [])
  }
})
