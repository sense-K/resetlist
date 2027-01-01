import { isUmaStaff } from './games/umamusume.mjs'
import { scan } from './radar.mjs'
import pg from 'pg'
import { setTimeout as wait } from 'node:timers/promises'
import { collect } from './catalog.mjs'
import { plan, storePortrait, hash } from './plan.mjs'
import { pool, retry } from './net.mjs'

export async function claim(db, slug = null) {
  const res = await db.query(
    `with pending as (
    select p.game_id,p.kind,g.slug,g."nameKo",g."nameEn"
    from "CharacterSync" p join "Game" g on p.game_id=g.id
    where (p.lease_until is null or p.lease_until<now())
      and (p.request is not null or (p.enabled and p.due<=now()))
      and ($1::text is null or g.slug=$1)
    order by p.request nulls last,p.due,p.game_id,p.kind limit 1 for update of p skip locked)
    update "CharacterSync" s set lease_until=now()+interval '45 minutes',revision=gen_random_uuid()
    from pending where pending.game_id=s.game_id and pending.kind=s.kind
    returning s.*,pending.slug,pending."nameKo",pending."nameEn"`,
    [slug],
  )
  return res.rows[0]
}
async function characters(db, g) {
  return (
    await db.query(
      `select id,"nameKo","nameEn","imageUrl",tier,element,"weaponType",slug,region,metadata,"updatedAt"
    from "Character" where "gameId"=$1 and kind=$2 order by id`,
      [g.game_id, g.kind],
    )
  ).rows
}
async function apply(db, g, changes) {
  // One statement per field set. Keep the write lock short even on initial import.
  const groups = new Map()
  for (const { id, fields } of changes) {
    const keys = Object.keys(fields).sort()
    if (
      keys.some(
        (key) =>
          ![
            'nameKo',
            'nameEn',
            'imageUrl',
            'slug',
            'region',
            'tier',
            'element',
            'weaponType',
            'metadata',
          ].includes(key),
      )
    )
      throw Error('알 수 없는 필드')
    const key = (id ? 'update' : 'insert') + keys.join(',')
    if (!groups.has(key)) groups.set(key, { update: !!id, keys, rows: [] })
    groups.get(key).rows.push({ id, ...fields })
  }
  for (const { update, keys, rows } of groups.values()) {
    const columns = keys.map((k) => '"' + k + '"')
    const values = columns.map((c) => 'v.' + c)
    const from = 'jsonb_populate_recordset(null::"Character",$1::jsonb) as v'
    if (update)
      await db.query(
        `update "Character" c set ${columns.map((c, i) => c + '=' + values[i])},"updatedAt"=now()
      from ${from} where c.id=v.id and c."gameId"=$2 and c.kind=$3`,
        [JSON.stringify(rows), g.game_id, g.kind],
      )
    else
      await db.query(
        `insert into "Character"(id,"gameId",${columns},"sortOrder",kind,"createdAt","updatedAt","basePrice","isActive","isLimited")
      select gen_random_uuid()::text,$2,${values},
        (select coalesce(max("sortOrder"),0) from "Character" where "gameId"=$2)+row_number() over(),$3,now(),now(),0,true,false
      from ${from}`,
        [JSON.stringify(rows), g.game_id, g.kind],
      )
  }
}
export async function prepare(db, g, options = {}) {
  let mode = g.request || 'sync'
  if (
    (mode === 'sync' || mode === 'audit') &&
    (g.approved_slug !== g.slug || hash(g.approved_sources) !== hash(g.sources))
  )
    throw Error('게임 또는 도감 설정이 변경됐어요. 다시 미리보기 해 주세요')
  const existing = await characters(db, g)
  const audit =
    mode === 'audit' ||
    (mode === 'sync' && (!g.result?.audited || Date.now() - Date.parse(g.result.audited) > 7 * 86400000))
  // For image repair, request upstream images even for the existing Uma roster.
  const input = audit && g.slug === 'umamusume' ? existing.map((c) => ({ ...c, imageUrl: null })) : existing
  const { rows, source, discovered, evidence, recipe, reused, rediscovered } = await (
    options.collect || collect
  )(g, input, g.sources, mode === 'preview')
  if (rediscovered) mode = 'preview'
  // Keep the full DB snapshot for concurrency checks, including legacy NPCs.
  const roster =
    source === 'umamusume' && g.kind === 'character'
      ? existing.filter((c) => !isUmaStaff(c.nameKo))
      : existing
  const { changes, held, missing, fingerprint, token } = await plan({
    game: g,
    existing: roster,
    rows,
    source: recipe
      ? [source, recipe.v, recipe.title, recipe.repo, recipe.file, recipe.path, recipe.dir, recipe.by]
      : source,
    audit,
    manual: mode === 'preview' || mode === 'apply',
    read: options.read,
    digest: options.digest,
  })
  const refreshed = mode === 'apply' && token !== g.result.token
  if (refreshed) mode = 'preview'
  const selected =
    mode === 'preview' ? [] : mode === 'audit' ? changes.filter((c) => c.id && c.bytes) : changes
  if (mode === 'audit') for (const c of selected) c.fields = { imageUrl: c.fields.imageUrl }
  if (mode !== 'preview' && !changes.length && !existing.length)
    throw Error('등록 가능한 캐릭터 없음 · 이름과 이미지를 확인해 주세요')
  const names = selected.filter((c) => !c.id).map((c) => c.name)
  const stale =
    (g.fingerprint === fingerprint && g.changed && Date.now() - new Date(g.changed) > 60 * 86400000) ||
    rows.some((r) => r.snapshot && Date.now() - Date.parse(r.snapshot) > 60 * 86400000)
  const result = {
    mode,
    refreshed,
    source,
    evidence,
    ...(recipe ? { recipe, reused: !!reused, rediscovered: !!rediscovered } : {}),
    token: existing.length || changes.length ? token : null,
    total: rows.length,
    existing: roster.length,
    stale: !!stale,
    audited: audit ? new Date().toISOString() : g.result?.audited,
    held,
    missing,
    candidates: changes.map((c) => ({
      name: c.name,
      update: !!c.id,
      fields: Object.keys(c.fields),
      tier: c.fields.tier,
      url: c.fields.imageUrl,
    })),
    added: names,
    updated: selected.length - names.length,
  }
  const notice = refreshed
    ? '등록 후보 변경 · 재승인 필요'
    : stale
      ? '60일간 원본 목록 변화 없음'
      : held.some((c) => c.reason !== '출시 예정')
        ? '보류 항목 확인'
        : missing.length >= Math.max(3, roster.length * 0.1)
          ? '원본에서 기존 캐릭터 누락'
          : null
  return { result, notice, selected, existing, fingerprint, sources: discovered ? [source] : g.sources }
}
async function notify(g, notice) {
  const url = process.env.CATALOG_DISCORD_WEBHOOK
  if (!url) return
  const content = '[리세리스트] ' + g.slug + ' (' + g.kind + ') ' + (notice || '동기화 복구')
  await retry(async () => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
    })
    if (!res.ok) throw Error('알림 전송 실패')
  })
}

async function finish(db, g, p, options) {
  const { result, error, selected = [], existing } = p
  const failures = error ? g.failures + 1 : 0
  const notice = error ? (failures >= 2 || g.request ? '동기화 실패' : g.notice) : p.notice
  const alert = notice !== g.notice
  const label = g.kind === 'support' ? g.slug + '-support' : g.slug
  await db.query('begin')
  try {
    const lock = await db.query(
      `select 1 from "CharacterSync" s join "Game" g on g.id=s.game_id
      where revision=$1 and g.slug=$2 for update`,
      [g.revision, g.slug],
    )
    if (!lock.rows.length) {
      await db.query('rollback')
      return 'cancelled'
    }
    if (selected.length) {
      await db.query('lock table "Character" in share row exclusive mode')
      if (hash(await characters(db, g)) !== hash(existing)) throw Error('작업 중 캐릭터가 변경됐어요')
      await apply(db, g, selected)
    }
    await db.query(
      `update "CharacterSync" set enabled=case when ($4::jsonb->>'rediscovered')='true' then false else enabled or $2 end, request=null,lease_until=null,
      approved_sources=case when $2 then $5::text[] else approved_sources end,
      approved_slug=case when $2 then $7 else approved_slug end,
      due=case when $3=1 then now()+interval '30 minutes' else
      ((date_trunc('day',now() at time zone 'UTC')+interval '20 hours'+
      case when extract(hour from now() at time zone 'UTC')>=20 then interval '1 day' else interval '0 day' end) at time zone 'UTC') end,
      failures=$3,result=$4,checked=now(),sources=$5,changed=case when $6::text is not null and fingerprint is distinct from $6 then now() else changed end,
      fingerprint=coalesce($6,fingerprint) where revision=$1`,
      [
        g.revision,
        !error && result.mode === 'apply',
        failures,
        result,
        p.sources || g.sources,
        p.fingerprint || null,
        g.slug,
      ],
    )
    await db.query(
      `insert into "ImportLog"(id,"ranAt",game,added,updated,error,detail)
      values(gen_random_uuid()::text,now(),$1,$2,$3,$4,$5)`,
      [
        label,
        result.added?.length || 0,
        result.updated || 0,
        error || null,
        {
          mode: result.mode,
          added: result.added || [],
          deferred: (result.held || []).map((c) => c.name),
          missing: result.missing || [],
          notice,
        },
      ],
    )
    await db.query('commit')
  } catch (e) {
    await db.query('rollback')
    throw e
  }
  if (alert)
    try {
      await (options.notify || notify)(g, notice)
      await db.query('update "CharacterSync" set notice=$2 where revision=$1', [g.revision, notice])
    } catch {
      console.warn(label, '알림 전송 실패')
    }
  return error ? 'failed' : 'ok'
}
export async function processJob(db, g, options = {}) {
  try {
    const p = await prepare(db, g, options)
    if (options.defer?.()) return 'pending'
    await pool(
      p.selected,
      async (c) => {
        if (c.bytes) c.fields.imageUrl = await (options.store || storePortrait)(c.bytes)
      },
      3,
    )
    if (options.defer?.()) return 'pending'
    return await finish(db, g, p, options)
  } catch (e) {
    if (options.defer?.()) return 'pending'
    const error = e.code
      ? '저장 또는 연결 오류 ' + String(e.code).slice(0, 12)
      : e.message.replace(/https?:\S+/g, '[주소]').slice(0, 180)
    console.warn(g.slug, error)
    return finish(
      db,
      g,
      { error, result: { mode: g.request || 'sync', error, audited: g.result.audited } },
      options,
    )
  }
}
export async function connect() {
  if (!process.env.SUPABASE_DB_URL) throw Error('SUPABASE_DB_URL 설정 필요')
  const db = new pg.Client({
    connectionString: process.env.SUPABASE_DB_URL,
    connectionTimeoutMillis: 12000,
    statement_timeout: 45000,
  })
  await db.connect()
  return db
}
export async function drain(db, slug = null) {
  let failures = 0
  for (let i = 0; i < 100; i++) {
    const g = await claim(db, slug)
    if (!g) break
    const status = await processJob(db, g)
    console.log(g.slug, g.kind, status)
    if (status === 'failed') failures++
  }
  return failures
}
export async function runDaemon() {
  const db = await connect()
  try {
    for (;;) {
      await scan(db).catch(() => console.error('신작 확인 실패'))
      const failures = await drain(db)
      if (process.argv.includes('--once')) {
        process.exitCode = failures ? 1 : 0
        break
      }
      await wait(30000)
    }
  } finally {
    await db.end()
  }
}

if (import.meta.main && typeof Deno === 'undefined') await runDaemon()
