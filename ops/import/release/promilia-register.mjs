import { target, silver } from './registration-target.mjs'
// Single release. Previews are read-only. Both replies must match the reviewed roster.
// Use the existing queue's approval and snapshot checks, with no schema or scheduler changes.
import { isDeepStrictEqual } from 'node:util'
const check = (ok, msg) => {
  if (!ok) throw Object.assign(Error(msg), { safe: msg })
}
const profile = `select g.id,g.slug,g."isActive" as public,s.revision,s.enabled,s.approved_sources is null as unapproved,s.result ? 'error' as failed,rl.catalog_payload(s.revision) payload
  from public."Game" g join public."CharacterSync" s on s.game_id=g.id and s.kind='character'
  where replace(g."nameKo",' ','')=any($1::text[])`
export async function preflight(db) {
  const { rows } = await db.query(profile, [target.names])
  check(rows.length === 1, 'Expected exactly one matching game profile, found ' + rows.length)
  const p = rows[0]
  check(
    /^[a-z0-9-]+$/.test(p.slug) &&
      p.payload &&
      (!p.payload.game.sources.length || (silver && p.unapproved && !p.enabled && p.failed)),
    'Check profile settings',
  )
  check(!p.payload.game.request || p.payload.game.request === 'preview', 'Active operator request')
  return p
}

export async function register(db, call, manifest, report) {
  const current = await preflight(db)
  const expected = new Map(manifest.characters.map((c) => [c.nameKo, c]))
  check(expected.size === target.count, 'Source count changed')
  async function read(request, token) {
    const body = structuredClone(current.payload)
    body.game.request = request
    body.game.sources = []
    if (token) body.game.result.token = token
    for (let n = 0; n < 10; n++) {
      const reply = await call(body)
      if (reply.pending) {
        body.state = reply.pending
        continue
      }
      const r = reply.result
      check(
        r?.mode === request &&
          r.source === target.source &&
          r.token &&
          !r.refreshed &&
          !reply.sources?.length,
        'Collector ' + request + ' mismatch',
      )
      check(
        r.candidates.every((c) => expected.has(c.name)),
        'Unreviewed character',
      )
      check(
        r.held.every((c) => !expected.has(c.name)),
        'Expected character held',
      )
      return reply
    }
    check(false, 'Batch timeout')
  }
  const preview = await read('preview')
  check(!preview.changes.length, 'Preview writes')
  const applied = await read('apply', preview.result.token)
  check(applied.result.token === preview.result.token, 'Roster changed after preview')
  const byId = new Map(current.payload.existing.map((c) => [c.id, c]))
  for (const c of applied.changes) {
    const original = c.id ? byId.get(c.id) : null
    const known = expected.get(original?.nameKo || c.nameKo)
    check(known && (!c.id || original) && (!c.metadata || c.metadata.catalogId === known.id), 'Unreviewed ID')
    check(!c.imageUrl || c.imageUrl === known.imageUrl, 'Image mismatch')
    if (silver)
      check(
        (!c.nameEn || c.nameEn === known.nameEn) && (!c.tier || c.tier === known.tier),
        'Name or rarity changed',
      )
    check(
      !original ||
        Object.keys(c).every(
          (k) => k === 'id' || !original[k] || (k === 'metadata' && !Object.keys(original[k]).length),
        ),
      'Existing value protected',
    )
  }
  report(
    'Preview verified, additions ' +
      applied.result.added.length +
      ', updates ' +
      applied.result.updated +
      ', held ' +
      applied.result.held.length,
  )
  await db.query('begin')
  try {
    await db.query("set local lock_timeout='5s'")
    const locked = await db.query(profile + ' for update of s,g', [target.names])
    check(locked.rows.length === 1 && isDeepStrictEqual(current, locked.rows[0]), 'Concurrent profile change')
    if (current.payload.game.sources.length) {
      // Only supersede a failed, never-approved draft when the replacement is committed.
      await db.query(
        `update public."CharacterSync" set sources='{}' where game_id=$1 and kind='character' and approved_sources is null and not enabled`,
        [current.id],
      )
    }
    for (const answer of [preview, applied]) {
      const mode = answer.result.mode
      const { rows } = await db.query(
        `update public."CharacterSync" set request=$2 where game_id=$1 and kind='character'
    and ($2='preview' or result->>'token'=$3) returning revision`,
        [current.id, mode, preview.result.token],
      )
      check(rows.length === 1, 'Approval state changed')
      const rev = rows[0].revision
      const snap = (
        await db.query('select md5(rl.catalog_payload($1)::text) snap,rl.catalog_payload($1) payload', [rev])
      ).rows[0]
      check(isDeepStrictEqual(snap.payload.existing, current.payload.existing), 'Character data changed')
      const { rows: out } = await db.query('select rl.catalog_finish($1,$2,$3::jsonb) result', [
        rev,
        snap.snap,
        JSON.stringify(answer),
      ])
      check(out[0].result === 'ok', 'Queue rejected ' + mode)
    }
    const confirmed = await preflight(db)
    check(
      confirmed.public === current.public &&
        confirmed.enabled &&
        confirmed.payload.game.approved_slug === current.slug &&
        !confirmed.payload.game.approved_sources?.length,
      'Approval or visibility error',
    )
    const { rows } = await db.query(
      `select "nameKo","imageUrl",metadata from public."Character" where "gameId"=$1 and kind='character' and "isActive"`,
      [current.id],
    )
    for (const [name, c] of expected) {
      const matches = rows.filter((x) => x.nameKo === name)
      check(
        matches.length === 1 &&
          matches[0].imageUrl &&
          (!silver || matches[0].metadata?.catalogId === c.id) &&
          (matches[0].imageUrl === c.imageUrl ||
            current.payload.existing.some((x) => x.nameKo === name && x.imageUrl === matches[0].imageUrl)),
        'Portrait or unique name verification failed',
      )
    }
    check(
      new Set(rows.filter((c) => expected.has(c.nameKo)).map((c) => c.imageUrl)).size === expected.size,
      'Duplicate portraits',
    )
    await db.query('commit')
  } catch (e) {
    await db.query('rollback')
    throw e
  }
  const verified = await preflight(db)
  report(
    'COMMITTED ' +
      verified.slug +
      ' registered ' +
      verified.payload.existing.length +
      ', public ' +
      verified.public +
      ', enabled ' +
      verified.enabled,
  )
  return verified
}
