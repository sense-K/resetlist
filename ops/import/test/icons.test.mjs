import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { findIcon } from '../release/store-icon.mjs'
import { fixture } from './db.mjs'
const game = { nameKo: '아주르 프로밀리아', nameEn: 'Azur Promilia', slug: 'azurpromilia' }
const img = 'https://is1-ssl.mzstatic.com/image/512x512bb.jpg'
const play = 'https://play-lh.googleusercontent.com/abc=s512'
const apple = {
  trackId: 54321,
  trackName: game.nameKo,
  genreIds: ['6014'],
  artistName: 'NEXON Company',
  artworkUrl512: img,
}
const yes = async () => true
test('Require a unique matching game title, trusted CDN, verified publisher and valid image', async () => {
  const search = (results, check = yes) =>
    findIcon(game, check, async (u) =>
      u.startsWith('https://itunes.apple.com/') ? JSON.stringify({ results }) : '',
    )
  assert.equal((await search([apple])).icon.url, img)
  for (const a of [
    { trackName: '아주르 프로밀리아 공략' },
    { artistName: 'Someone' },
    { artworkUrl512: img + '.jpg" onerror="evil' },
    { genreIds: [] },
    { artworkUrl512: 'https://is1-ssl.mzstatic.com.attacker.invalid/xyz' },
  ])
    assert.equal((await search([{ ...apple, ...a }])).icon, null)
  assert.equal((await search([apple, { ...apple, trackId: 2 }])).icon, null)
  assert.equal((await search([apple], async () => false)).icon, null)
})
test('Play detail lookup if Apple is down, and Steam icon only for the matching app', async () => {
  const r = await findIcon(game, yes, async (url) => {
    if (url.includes('store/search')) return '<a href="/store/apps/details?id=com.nexon.game"></a>'
    if (url.includes('apps/details'))
      return (
        '<script type="application/ld+json">' +
        JSON.stringify({
          '@type': 'SoftwareApplication',
          name: game.nameKo,
          applicationCategory: 'GAME_ROLE_PLAYING',
          author: { name: '넥슨' },
          image: play,
        }) +
        '</script>'
      )
    throw Error('HTTP 403')
  })
  assert.equal(r.icon.url, play)
  const steam = await findIcon({ nameKo: '테스트', slug: 'steam-42' }, yes, async (url) => {
    if (url.includes('/api/appdetails'))
      return JSON.stringify({ 42: { data: { type: 'game', steam_appid: 42, name: '테스트' } } })
    if (url.includes('steamcommunity.com'))
      return 'https://cdn.cloudflare.steamstatic.com/steamcommunity/public/images/apps/42/abca.jpg'
    throw Error()
  })
  assert.equal(steam.icon.store, 'Steam')
})
test('automatic icon jobs run without a preview, retry misses and preserve operator overrides', async (t) => {
  const db = await fixture()
  t.after(() => db.close())
  await db.exec(`create schema rl;create schema net;create table net._http_response(id bigint,status_code integer,content text);
 create table net.queue(id bigserial,body jsonb);
 create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds int) returns bigint language sql as $$
 insert into net.queue(body) values($3) returning id;$$;`)
  const ddl = readFileSync(new URL('../release/queue.sql', import.meta.url), 'utf8')
  await db.exec(ddl)
  await db.exec(ddl)
  await db.exec(`insert into rl.catalog_http(id,endpoint,token,live) values(1,'https://test.pages.dev/tick','abc',true);
 update "RadarStatus" set due=now()+interval '1 day';
 insert into "Game"(id,slug,"nameKo","imageUrl") values ('manual','manual','수동','https://manual.example/test.png');
 select rl_catalog_create('{"nameKo":"아주르 프로밀리아","nameEn":"Azur Promilia","slug":"azurpromilia"}','{}','{}',false);
 select rl.catalog_dispatch();`)
  const one = async (q) => (await db.query(q)).rows[0]
  assert.deepEqual((await one('select body from net.queue')).body, { op: 'icon', game })
  const finish = async (id, url) => {
    await db.query('insert into net._http_response values($1,200,$2)', [
      id,
      JSON.stringify({ icon: { url } }),
    ])
    await db.exec('update rl.game_icon_jobs set due=now();select rl.catalog_dispatch()')
  }
  await finish(1, 'https://untrusted.example/bad')
  assert.equal((await one('select attempts from rl.game_icon_jobs')).attempts, 1)
  await db.exec('update rl.game_icon_jobs set due=now();select rl.catalog_dispatch()')
  await finish(2, img)
  assert.equal((await one(`select "imageUrl" from "Game" where slug='azurpromilia'`)).imageUrl, img)
  await db.exec(`insert into "Game"(id,slug,"nameKo") values('pending','pending','대기');
 select rl.catalog_dispatch();update "Game" set "imageUrl"='https://manual.example/new.png' where id='pending';`)
  await finish(3, play)
  assert.equal(
    (await one(`select "imageUrl" from "Game" where slug='pending'`)).imageUrl,
    'https://manual.example/new.png',
  )
  assert.equal((await one('select count(*)::int n from rl.game_icon_jobs')).n, 0)
})
