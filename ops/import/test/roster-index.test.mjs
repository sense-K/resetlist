import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { collect } from '../catalog.mjs'
import { prepare } from '../worker.mjs'
import { inferRoster, replayRoster } from '../roster-index.mjs'
import { fixture, currencyFixture } from './db.mjs'

const game = {
  slug: 'game-123',
  kind: 'character',
  nameKo: '밤 하늘',
  nameEn: 'Night Sky',
  sources: [],
  request: 'preview',
}
const names = ['가을', '겨울', '여름', '하늘']
const repo = 'example/night-sky'
const path = 'data/characters.json'
const directory = 'art/portraits'
const images = names.map((_, i) => directory + '/' + (i + 1) + '.webp')
const rows = names.map((name, i) => ({ id: i + 1, name, rarity: 'SSR' }))
const tree = (files) => JSON.stringify({ tree: files.map((path) => ({ type: 'blob', size: 220, path })) })
const root = 'https://raw.githubusercontent.com/' + repo + '/HEAD/'

test('infer a nested roster, map by ID independent of order, and reject non-player rows', async () => {
  const data = {
    data: {
      units: [
        ...rows.slice().reverse(),
        { id: 5, name: '악당', isNPC: true },
        { id: 6, name: '미공개', released: false },
      ],
    },
  }
  const r = inferRoster(repo, [...images, directory + '/5.webp', directory + '/6.webp'], path, data)
  assert.equal(r.recipe.by, 'sourceId')
  assert.deepEqual(r.recipe.path, ['data', 'units'])
  assert.equal(r.rows.length, 4)
  assert.equal(r.rows[0].imageUrl, root + images[3])
  assert.equal(r.rows[0].nameKo, '하늘')
  const dictionary = { characters: { 1: '가을', 2: '겨울', 3: '여름', 0: '무작위' } }
  const mapped = inferRoster(repo, images, 'data/names.json', dictionary)
  assert.equal(mapped.rows.length, 3)
  assert.equal(mapped.rows[0].imageUrl, root + images[0])
  assert.equal(inferRoster(repo, images, 'data/names.json', { items: dictionary.characters }), undefined)
  assert.equal(
    inferRoster(repo, images, path, { data: { units: rows } }, { ...r.recipe, dir: 'elsewhere' }),
    undefined,
  )
  await assert.rejects(
    replayRoster(r.recipe, 'https://unrelated.invalid/data.json', () => assert.fail('no requests')),
    /설정/,
  )
})

test('verify local paths, exclude placeholders, ambiguous matches and unrelated assets', () => {
  const list = rows.map((c, i) => ({ ...c, iconUrl: '/night-sky/ship-icons/' + i + '.png' }))
  const assets = rows.map((_, i) => 'public/ship-icons/' + i + '.png')
  const r = inferRoster(repo, assets, path, list)
  assert.equal(r.recipe.by, 'image')
  assert.equal(r.rows[2].imageUrl, root + assets[2])
  assert.equal(
    inferRoster(
      repo,
      assets,
      path,
      list.map((c) => ({ ...c, iconUrl: 'https://unrelated.invalid/picture.png' })),
    ),
    undefined,
  )
  assert.equal(
    inferRoster(repo, images.concat([directory + '/1.png', directory + '/2.png']), path, rows),
    undefined,
  )
  const filenameNames = [...names, '바다', '별빛']
  const portraits = filenameNames.map((n) => 'portraits/' + n + '.png')
  const files = inferRoster(
    repo,
    [...portraits, 'portraits/테스트.png', 'portraits/무작위.png', 'skills/가짜.webp'],
    '',
    null,
  )
  assert.deepEqual(
    files.rows.map((c) => c.nameKo),
    filenameNames,
  )
  assert.equal(
    inferRoster(
      repo,
      portraits.concat([
        'portraits/테스트.png',
        'portraits/무작위.png',
        'portraits/보류용-test.png',
        'portraits/other.png',
        'portraits/other2.png',
      ]),
      '',
      null,
    ),
    undefined,
  )
  assert.equal(
    inferRoster(
      repo,
      portraits.map((p) => p.replace('portraits', 'items')),
      '',
      null,
    ),
    undefined,
  )
  assert.equal(
    inferRoster(
      repo,
      portraits.map((p) => p.replace('portraits', 'npc/portraits')),
      '',
      null,
    ),
    undefined,
  )
})

function directoryReader(log, version = 1) {
  return async (url) => {
    log.push(url)
    if (url.includes('/search/repositories?'))
      return JSON.stringify({
        items: [
          { full_name: 'other/night-sky2', description: '밤 하늘 2 도감' },
          { full_name: 'archived/night-sky', archived: true },
          { full_name: repo, description: '밤하늘 캐릭터' },
        ],
      })
    if (url.includes('/repos/' + repo + '/git/trees/')) {
      return tree([path, ...images.map((x) => (version === 1 ? x : x.replace('art', 'new')))])
    }
    if (url === root + path) return JSON.stringify({ characters: rows })
    throw Error('HTTP 404')
  }
}

test('search skips sequels and dead websites, then reuses only the saved files, holding a relocated source for review', async () => {
  const log = []
  const read = directoryReader(log)
  const readText = async (url) => {
    if (url.includes('fandom.com'))
      return (
        '<title>밤하늘 캐릭터</title>' +
        names
          .map((n) => '<article class="character"><img alt="' + n + '" src="/' + n + '.png"></article>')
          .join('')
      )
    return read(url)
  }
  const first = await collect(game, [], [], true, { readText, probe: async (url) => url.startsWith(root) })
  assert.equal(first.source, root + path)
  assert.ok(log.every((url) => !url.includes('/other/') && !url.includes('/archived/')))
  const approved = {
    ...game,
    request: 'sync',
    approved_slug: game.slug,
    approved_sources: [first.source],
    sources: [first.source],
    result: { recipe: first.recipe },
  }
  log.length = 0
  const reused = await collect(approved, [], approved.sources, false, { readText })
  assert.ok(reused.reused)
  assert.equal(log.length, 2)
  assert.ok(!log.some((u) => u.includes('/search/')))
  const alternative = await prepare({ query: async () => ({ rows: [] }) }, approved, {
    collect: (...args) => collect(...args, { readText: directoryReader([], 2) }),
    read: async () => Buffer.from('ok'),
  })
  assert.equal(alternative.result.mode, 'preview')
  assert.equal(alternative.result.recipe.dir, 'new/portraits')
  assert.equal(alternative.result.rediscovered, true)
  assert.equal(alternative.selected.length, 0)
  const manual = []
  await assert.rejects(
    collect(game, [], [root + 'not-found.json'], true, { readText: directoryReader(manual) }),
    (e) => e.retryDiscovery === false,
  )
  assert.deepEqual(manual, [root + 'not-found.json'])
})

test('an approved roster adds a new playable character on the next sync without a new search', async () => {
  const { recipe, source } = await collect(game, [], [], true, { readText: directoryReader([]) })
  const approved = {
    ...game,
    request: null,
    approved_slug: game.slug,
    approved_sources: [source],
    sources: [source],
    result: { recipe, audited: new Date().toISOString() },
  }
  const existing = rows.map((c, i) => ({
    id: 'id-' + c.id,
    nameKo: c.name,
    tier: c.rarity,
    imageUrl: root + images[i],
    metadata: { catalogId: String(c.id) },
  }))
  const readText = async (url) => {
    if (url === source)
      return JSON.stringify({
        characters: [...rows, { id: 5, name: '달빛' }, { id: 6, name: '해님', released: false }],
      })
    assert.equal(url, 'https://api.github.com/repos/' + repo + '/git/trees/HEAD?recursive=1')
    return tree([path, ...images, directory + '/5.webp', directory + '/6.webp'])
  }
  const p = await prepare({ query: async () => ({ rows: existing }) }, approved, {
    collect: (...args) => collect(...args, { readText }),
    read: async () => Buffer.from('ok'),
  })
  assert.equal(p.result.mode, 'sync')
  assert.equal(p.result.reused, true)
  assert.deepEqual(
    p.selected.map((c) => c.fields.nameKo),
    ['달빛'],
  )
  assert.equal(p.selected[0].fields.imageUrl, root + directory + '/5.webp')
})

test('DB keeps approved mapping across pause, rejects unapproved sync, queues only discovery and preserves existing characters', async (t) => {
  const db = await fixture()
  t.after(() => db.close())
  await currencyFixture(db)
  await db.exec(readFileSync(new URL('../release/queue.sql', import.meta.url), 'utf8'))
  const one = async (sql, args) => (await db.query(sql, args)).rows[0]
  const { id } = await one("select rl_catalog_create($1,'{}','{}',true) id", [game])
  const state = async () =>
    one(
      'select *,round(extract(epoch from (due-now()))/3600) as hours from "CharacterSync" where game_id=$1',
      [id],
    )
  const request = async (action, token = '') =>
    one("select rl_catalog_request($1,$2,'{}','character',$3)", [id, action, token])
  const finish = async (data) =>
    (
      await one(
        'select rl.catalog_finish(revision,md5(rl.catalog_payload(revision)::text),$2) status from "CharacterSync" where game_id=$1',
        [id, data],
      )
    ).status
  const failure = { error: '목록을 못 찾았어요', fault: 'source', retryDiscovery: true }
  for (const hours of [24, 24, 24, 168]) {
    await finish(failure)
    const s = await state()
    assert.equal(s.request, 'preview')
    assert.equal(s.result.recovery.state, 'retry')
    assert.equal(Number(s.hours), hours)
    assert.equal(s.enabled, false)
  }
  await request('pause')
  assert.equal((await state()).request, null)
  await request('preview')
  const { recipe, source } = await collect(game, [], [], true, { readText: directoryReader([]) })
  const answer = (mode, r = recipe) => ({
    sources: [r.source],
    result: { mode, recipe: r, total: 4, token: 'ok' },
    changes: [],
  })
  await finish(answer('preview'))
  await request('apply', 'ok')
  await finish(answer('apply'))
  await db.query(
    'insert into "Character"(id,"gameId","nameKo",kind) values(\'a\',$1,\'기존\',\'character\')',
    [id],
  )
  const replacement = { ...recipe, source: source.replace('data', 'new') }
  await assert.rejects(finish(answer('sync', replacement)), /unapproved/)
  const revised = answer('preview', replacement)
  revised.result.rediscovered = true
  await finish(revised)
  assert.equal((await state()).enabled, false)
  assert.deepEqual((await state()).approved_recipe, recipe)
  assert.equal((await one('select count(*)::int as n from "Character"')).n, 1)
  await request('resume')
  assert.deepEqual((await state()).sources, [source])
  assert.deepEqual(
    (await one('select rl.catalog_payload(revision) as p from "CharacterSync"')).p.game.result.recipe,
    recipe,
  )
})

test('only the reviewed Korean model name survives fallback when public search is throttled', async () => {
  const readText = async (url) => {
    if (url.endsWith('gfl2-remold/planner/HEAD/index.html'))
      return (
        'portraits/\${d.name}.png\nconst DOLLS = [\n' +
        ['그로자', '웰로드', 'OTs-14', 'TODO']
          .map((n, i) => '{id:' + i + ", name:'" + n + "', cat:'support'}")
          .join(',\n') +
        '\n];'
      )
    throw Error('HTTP 403')
  }
  const gf = { ...game, nameKo: '소녀전선2: 망명', nameEn: 'Girls’ Frontline 2: Exilium' }
  const p = await prepare({ query: async () => ({ rows: [] }) }, gf, {
    collect: (...args) => collect(...args, { readText }),
    read: async () => Buffer.from('ok'),
  })
  assert.deepEqual(p.result.candidates.map((x) => x.name).sort(), ['OTs-14', '그로자', '웰로드'].sort())
})

test('switching between a tree and fallback with missing portraits keeps approval only for identical writes', async () => {
  const gf = { ...game, nameKo: '소녀전선2', nameEn: '소녀전선2' }
  const roster = ['하늘', '바다', '강물', '모래']
  let fallback = false
  let missing = true
  const readText = async (url) => {
    if (url.includes('/trees/')) {
      if (fallback) throw Error('HTTP 429')
      return tree(roster.slice(0, 3).map((n) => 'portraits/' + n + '.png'))
    }
    if (url.endsWith('/index.html'))
      return (
        'portraits/\${d.name}.png\nconst DOLLS = [\n' +
        roster.map((n, i) => '{id:' + i + ", name:'" + n + "', cat:'support'}").join(',\n') +
        '\n];'
      )
    throw Error('HTTP 404')
  }
  const run = (g) =>
    prepare({ query: async () => ({ rows: [] }) }, g, {
      collect: (...args) => collect(...args, { readText }),
      read: async (url) => {
        if (missing && decodeURIComponent(url).endsWith('모래.png')) throw Error('404')
        return Buffer.from('ok')
      },
    })
  const preview = await run(gf)
  assert.equal(preview.result.candidates.length, 3)
  const apply = { ...gf, request: 'apply', sources: preview.sources, result: preview.result }
  fallback = true
  const approved = await run(apply)
  assert.equal(approved.result.held.length, 1)
  assert.equal(approved.selected.length, 3)
  missing = false
  const changed = await run(apply)
  assert.equal(changed.result.refreshed, true)
  assert.equal(changed.selected.length, 0)
})
