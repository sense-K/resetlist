import sharp from 'sharp'
import { pool } from '../common.mjs'
import { isDeepStrictEqual as equal } from 'node:util'
import { setTimeout as sleep } from 'node:timers/promises'
function check(ok, msg) {
  if (!ok) throw Object.assign(Error(msg), { safe: msg })
}
const q = async (db, sql, params = []) => (await db.query(sql, params)).rows
export async function lookup(db, t) {
  const rows = await q(
    db,
    `select g.id,g."isActive",g."nameKo",g."nameEn",g.slug,
 (select count(*)::int from public."Character" where "gameId"=g.id and kind='character') as n,
 s.revision,s.enabled,s.request,s.sources,s.approved_sources
 from public."Game" g left join public."CharacterSync" s on s.game_id=g.id and s.kind='character'
 where exists(select from unnest(array[g.slug,g."nameKo",g."nameEn"]) v
 where regexp_replace(lower(v),'[^a-z가-힣0-9]','','g')=any($1::text[]))`,
    [t.aliases],
  )
  check(rows.length <= 1, 'duplicate game')
  return rows[0]
}
const payload = async (db, id) =>
  (
    await q(
      db,
      `select revision,rl.catalog_payload(revision) as body,md5(rl.catalog_payload(revision)::text) as snap
 from public."CharacterSync" where game_id=$1 and kind='character'`,
      [id],
    )
  )[0]
export async function register(db, call, t, report) {
  const prior = await lookup(db, t)
  const { nameKo, nameEn, slug } = prior || t
  const title = { nameKo, nameEn, slug }
  const count = Object.keys(t.images).length
  const original = prior?.revision ? await payload(db, prior.id) : null
  const existing = original?.body.existing || []
  check((prior?.n || 0) === existing.length && !prior?.request, 'profile in use')
  check(
    !prior?.sources?.length || (prior.sources.length === 1 && prior.sources[0] === t.source),
    'custom source',
  )
  check(
    existing.every((x) => t.images[x.nameKo] === x.imageUrl),
    'existing character mismatch',
  )
  let decoded
  const fullCheck = async () => {
    const urls = Object.values(t.images)
    await pool(
      urls,
      async (url) => {
        check(
          url.startsWith('https://raw.githubusercontent.com/gfl2-remold/planner/HEAD/portraits/'),
          'portrait host',
        )
        const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) })
        check(
          res.ok && res.headers.get('content-type')?.startsWith('image/png'),
          'portrait HTTP ' + res.status,
        )
        const bytes = Buffer.from(await res.arrayBuffer())
        check(bytes.length > 100 && bytes.length < 4000000, 'portrait size')
        const { info } = await sharp(bytes, { limitInputPixels: 16e6 })
          .raw()
          .toBuffer({ resolveWithObject: true })
        check(info.width >= 32 && info.height >= 32, 'portrait dimensions')
      },
      4,
    )
    report('Fully decoded all ' + urls.length + ' reviewed portraits')
    return Object.fromEntries(urls.map((u) => [u, true]))
  }
  const read = async (body, valid, tag) => {
    let issue = 'request'
    for (let j = 0; j < 3; j++) {
      try {
        const a = await call(body)
        if (valid(a)) return a
        issue =
          (a.fault || a.issue || 'mismatch') +
          ' count ' +
          (a.candidates?.length ?? a.result?.total ?? 0) +
          ' held ' +
          (a.result?.held?.length || 0) +
          ' pending ' +
          Number(!!a.pending) +
          ' source ' +
          Number(a.result?.source === t.source) +
          ' refreshed ' +
          Number(!!a.result?.refreshed)
      } catch (e) {
        issue = e.safe || 'upstream'
      }
      if (!decoded && j === 1 && t.slug === 'gfl2' && body.op === 'catalog' && body.game.request) {
        report('Full image recheck after ' + tag + ' ' + issue)
        decoded ??= await fullCheck()
        body = { ...body, state: { ...body.state, checked: { ...body.state?.checked, ...decoded } } }
      }
      if (j < 2) await sleep((j + 1) * 3000)
    }
    check(false, tag + ' ' + issue)
  }
  const catalog = async (body) => {
    const mode = body.game.request || 'sync'
    if (decoded && mode === 'apply') body = { ...body, state: { checked: decoded } }
    for (let i = 0; i < 16; i++) {
      const a = await read(
        body,
        (a) =>
          a.pending
            ? !Object.entries(a.pending.checked || {}).some(
                ([u, v]) => !v && Object.values(t.images).includes(u),
              )
            : (a.result?.mode === mode ||
                (mode === 'apply' && a.result?.mode === 'preview' && a.result.refreshed)) &&
              a.result.source === t.source &&
              a.result.total >= count &&
              a.result.token &&
              a.result.held.every((x) => !Object.hasOwn(t.images, x.name)) &&
              a.result.candidates.every((x) => Object.hasOwn(t.images, x.name)),
        'catalog ' + mode + ' batch ' + (i + 1),
      )
      if (!a.pending) return a
      body = { ...body, state: a.pending }
    }
    check(false, 'batch limit')
  }
  const inv = {}
  for (const resource of ['server', 'currency']) {
    const result = await read(
      { op: resource, game: title },
      (a) =>
        t[resource].every((x) =>
          a.candidates?.some(
            (c) =>
              c.nameKo === x.nameKo &&
              c.source === x.source &&
              c.kind === x.kind &&
              (!x.imageUrl || x.imageUrl === c.imageUrl),
          ),
        ),
      resource,
    )
    inv[resource] = t[resource]
    report(
      t.slug + ' verified ' + resource + ' ' + inv[resource].length + ' / live ' + result.candidates.length,
    )
  }
  const previewBody = {
    op: 'catalog',
    existing,
    game: { ...title, kind: 'character', request: 'preview', sources: [], result: {} },
  }
  decoded = await fullCheck()
  let preview = await catalog({ ...previewBody, state: { checked: decoded } })
  report(
    'Preview total ' +
      preview.result.total +
      ' held ' +
      preview.result.held.length +
      ' confirmed ' +
      preview.result.candidates.length,
  )

  check(!preview.changes.length, 'preview writes')
  let applied
  for (let attempt = 0; attempt < 3; attempt++) {
    check(
      preview.result.candidates.length === count - existing.length &&
        preview.result.candidates.every((x) => Object.hasOwn(t.images, x.name) && x.url === t.images[x.name]),
      'preview portrait mismatch',
    )
    applied = await catalog({
      ...previewBody,
      game: { ...previewBody.game, sources: preview.sources, request: 'apply', result: preview.result },
    })
    if (applied.result.mode === 'apply') break
    check(!applied.changes.length && equal(preview.result.recipe, applied.result.recipe), 'changed source')
    report(
      'Rechecking complete refreshed preview ' + applied.result.total + ' held ' + applied.result.held.length,
    )
    preview = applied
  }
  check(applied.result.mode === 'apply', 'unstable source')
  check(
    applied.result.token === preview.result.token && equal(applied.result.recipe, preview.result.recipe),
    'approval changed',
  )
  check(
    applied.changes.length === count - existing.length &&
      applied.changes.every((x) => !x.id && t.images[x.nameKo] === x.imageUrl),
    'unreviewed additions',
  )
  report(t.slug + ' verified ' + count + ' character names and portraits')
  let id
  const verify = async () => {
    const row = await lookup(db, t)
    check(
      row?.id === id &&
        row.isActive === (prior?.isActive || false) &&
        row.enabled &&
        !row.request &&
        row.n === count,
      'profile or visibility',
    )
    const p = await payload(db, id)
    check(equal(p.body.game.result.recipe ?? null, preview.result.recipe ?? null), 'approved mapping')
    const active = async (table) =>
      q(db, 'select * from public."' + table + '" where "gameId"=$1 and "isActive"', [id])
    const chars = (await active('Character')).filter((x) => x.kind === 'character')
    check(
      chars.length === count &&
        new Set(chars.map((x) => x.imageUrl)).size === count &&
        chars.every((x) => t.images[x.nameKo] === x.imageUrl),
      'saved roster',
    )
    for (const [k, table] of [
      ['server', 'Server'],
      ['currency', 'Currency'],
    ]) {
      const rows = await active(table)
      check(
        inv[k].every(
          (x) =>
            rows.filter((y) => y.nameKo === x.nameKo && (!x.imageUrl || y.imageUrl === x.imageUrl)).length ===
            1,
        ),
        'saved ' + k,
      )
    }
    return p
  }
  await db.query('begin')
  try {
    await db.query("set local lock_timeout='5s'")
    await db.query('lock table public."Game" in share row exclusive mode')
    check(equal(await lookup(db, t), prior), 'concurrent edit')
    if (!prior) {
      id = (
        await q(
          db,
          `insert into public."Game"(id,"nameKo","nameEn",slug,emoji,"isActive","createdAt") values(gen_random_uuid()::text,$1,$2,$3,'🎮',false,now()) returning id`,
          [nameKo, nameEn, slug],
        )
      )[0].id
    } else id = prior.id
    await db.query(
      `insert into public."CharacterSync"(game_id,kind) values($1,'character') on conflict do nothing`,
      [id],
    )
    await q(
      db,
      `select revision from public."CharacterSync" where game_id=$1 and kind='character' for update`,
      [id],
    )
    if (original) check(equal(original, await payload(db, id)), 'stale profile')
    for (const answer of [preview, applied]) {
      const mode = answer.result.mode
      await db.query(
        `update public."CharacterSync" set request=$2,enabled=false,lease_until=null,revision=gen_random_uuid(),sources=case when $2='preview' then '{}'::text[] else sources end where game_id=$1 and kind='character'`,
        [id, mode],
      )
      const p = await payload(db, id)
      check(equal(p.body.existing, existing), 'concurrent character edit')
      const out = await q(db, 'select rl.catalog_finish($1,$2,$3) as status', [
        p.revision,
        p.snap,
        JSON.stringify(answer),
      ])
      check(out[0].status === 'ok', 'queue rejected ' + mode)
    }
    for (const [k, table] of [
      ['server', 'Server'],
      ['currency', 'Currency'],
    ]) {
      const key = 'rl.' + k + '_key'
      await db.query('insert into rl.inventory_jobs(game_id,resource) values($1,$2) on conflict do nothing', [
        id,
        k,
      ])
      const job = (
        await q(
          db,
          'select request_id,dismissed from rl.inventory_jobs where game_id=$1 and resource=$2 for update',
          [id, k],
        )
      )[0]
      check(!job.request_id, 'inventory in flight')
      for (const x of inv[k]) {
        const matches = await q(
          db,
          'select id from public."' + table + '" where "gameId"=$1 and ' + key + '("nameKo")=' + key + '($2)',
          [id, x.nameKo],
        )
        if (matches.length) continue
        check(!job.dismissed.includes(x.key), 'ignored candidate')
        if (k === 'server')
          await db.query(
            `insert into public."Server"(id,"gameId","nameKo","nameEn","isActive","sortOrder")
      select gen_random_uuid()::text,$1,$2,$2,true,coalesce(max("sortOrder"),-1)+1 from public."Server" where "gameId"=$1`,
            [id, x.nameKo],
          )
        else
          await db.query(
            `insert into public."Currency"(id,"gameId","nameKo","imageUrl","ratePerUnit","isActive","sortOrder")
      select gen_random_uuid()::text,$1,$2,$3,null,true,coalesce(max("sortOrder"),-1)+1 from public."Currency" where "gameId"=$1`,
            [id, x.nameKo, x.imageUrl],
          )
      }
      await db.query(
        `update rl.inventory_jobs set checked=now(),attempts=0,issue=null,due=now()+interval '7 days',found_count=$3,candidates=candidates-$4::text[] where game_id=$1 and resource=$2`,
        [id, k, inv[k].length, inv[k].map((x) => x.key)],
      )
    }
    if (!prior?.isActive)
      await db.query(
        `update public."Server" set "isActive"=false where "gameId"=$1 and "nameKo"='통합' and "nameEn"='Global' and not exists(select from public."Listing" where "gameId"=$1)`,
        [id],
      )
    await verify()
    await db.query('commit')
  } catch (e) {
    await db.query('rollback')
    throw e
  }
  const after = await verify()
  report(
    t.slug +
      ' committed / ' +
      slug +
      ' / active ' +
      !!prior?.isActive +
      ' / characters ' +
      count +
      ' / servers ' +
      inv.server.length +
      ' / currencies ' +
      inv.currency.length,
  )
  const again = await catalog(after.body)
  check(
    !again.changes.length && !again.result.added.length && (!preview.result.recipe || again.result.reused),
    'duplicate or missing mapping',
  )
  const sync = await q(db, 'select rl.catalog_finish($1,$2,$3) as status', [
    after.revision,
    after.snap,
    JSON.stringify(again),
  ])
  check(sync[0].status === 'ok', 'sync changed')
  await verify()
  report(t.slug + ' live sync OK / duplicate writes 0')
}
