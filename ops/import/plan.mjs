import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { pool, download, retry, publicUrl } from './net.mjs'

export const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const norm = (s) =>
  String(s || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s·:：]/g, '')
const safe = (s) => typeof s === 'string' && s.length <= 150 && !/[<>"`\\\x00-\x1f]/.test(s)
const printable = (v) => (safe(v) ? v : '이름 확인')
const sid = (c) =>
  String(
    c.sourceId ??
      c.metadata?.catalogId ??
      c.metadata?.srcId ??
      c.metadata?.charId ??
      c.metadata?.schaleId ??
      c.metadata?.code ??
      '',
  )
function index(rows, key) {
  const map = new Map()
  for (const row of rows) {
    const k = key(row)
    if (k) map.set(k, map.has(k) ? false : row)
  }
  return map
}
export async function portrait(url) {
  return encodePortrait(await retry(() => download(url, 12e6)))
}
export async function encodePortrait(input) {
  const image = sharp(input, { limitInputPixels: 16000000, failOn: 'warning' })
  const { format, width, height } = await image.metadata()
  if (!['webp', 'png', 'jpeg', 'avif', 'heif', 'gif'].includes(format) || Math.min(width, height) < 32)
    throw Error('잘못된 이미지')
  const bytes = await image
    .resize({ width: 800, height: 800, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 88 })
    .toBuffer()
  if (bytes.length > 2097152) throw Error('이미지 용량 초과')
  return bytes
}
export async function storePortrait(bytes, env = process.env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) throw Error('이미지 저장소 미설정')
  const path = '/rl-characters/' + createHash('sha256').update(bytes).digest('hex') + '.webp'
  const base = publicUrl(env.SUPABASE_URL).replace(/\/$/, '') + '/storage/v1/object'
  const token = env.SUPABASE_SERVICE_ROLE_KEY
  const res = await fetch(base + path, {
    method: 'POST',
    body: bytes,
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    headers: {
      apikey: token,
      Authorization: 'Bearer ' + token,
      'Content-Type': 'image/webp',
      'x-upsert': 'true',
      'Cache-Control': '31536000',
    },
  })
  if (!res.ok) throw Error('저장소 오류 ' + res.status)
  const url = base + '/public' + path
  const check = await retry(() => download(url, 2097152))
  if (!check.equals(bytes)) throw Error('저장 이미지 검증 실패')
  return url
}

export async function plan({
  game,
  existing,
  rows,
  source,
  audit = false,
  manual = false,
  read = portrait,
  digest = (bytes) => createHash('sha256').update(bytes).digest('hex'),
  now = Date.now(),
}) {
  if (!rows.length || rows.length > 3000) throw Error('수집 수량 이상 ' + rows.length)
  const held = [],
    changes = [],
    missing = [],
    matched = new Set()
  const name = (c) =>
    (game.slug === 'cookie-run' ? norm(c.nameKo).replace(/쿠키$/, '').replace(/맛$/, '') : norm(c.nameKo)) +
    (game.slug === 'limbus' ? '|' + norm(c.tier) : '')
  const english = (c) => (game.slug !== 'limbus' && /[a-z]/i.test(c.nameEn || '') ? norm(c.nameEn) : '')
  const keys = [sid, name, (c) => c.slug, english]
  const maps = keys.map((key) => index(existing, key)),
    incoming = keys.map((key) => index(rows, key))
  const hold = (c, reason, matches = []) => {
    const existingNames = [...new Set(matches.filter(Boolean).map((m) => printable(m.nameKo)))].slice(0, 3)
    held.push({
      name: printable(c.nameKo || c.nameEn),
      reason,
      ...(existingNames.length ? { existingNames } : {}),
    })
  }
  const jobs = []
  const absent = new Set()
  const day = new Date(now + 9 * 3600000).toISOString().slice(0, 10)
  for (const row of rows) {
    const c = {
      ...row,
      nameKo: typeof row.nameKo === 'string' ? row.nameKo.trim() : '',
      tier: String(row.tier ?? ''),
    }
    if ([c.nameKo, c.tier].some((v) => v.includes("'"))) {
      hold(c, '표기 확인')
      continue
    }
    if (c.review) {
      hold(c, c.review)
      continue
    }
    if (
      !c.nameKo ||
      ![c.nameKo, c.nameEn, c.tier, c.element, c.region, c.weaponType].every((v) => v == null || safe(v)) ||
      (c.slug && !/^[a-z0-9_-]{1,160}$/i.test(c.slug)) ||
      sid(c).length > 150
    ) {
      hold(c, '필드 형식 확인')
      continue
    }
    if (
      c.releasedAt &&
      (!Number.isFinite(Date.parse(c.releasedAt)) ||
        (String(c.releasedAt).length === 10 ? c.releasedAt > day : Date.parse(c.releasedAt) > now))
    ) {
      hold(c, '출시 예정')
      continue
    }
    const values = keys.map((k) => k(c))
    if (values.slice(0, 3).some((v, i) => v && incoming[i].get(v) === false)) {
      hold(c, '원본 중복')
      continue
    }
    const hits = values
      .slice(0, 3)
      .map((v, i) => (v ? maps[i].get(v) : undefined))
      .filter((h) => h !== undefined)
    if (hits.includes(false) || new Set(hits).size > 1) {
      hold(c, '기존 데이터 충돌', hits)
      continue
    }
    const hit = hits[0]
    if (!hit && values[3] && maps[3].has(values[3])) {
      hold(c, '영문명 일치 · 중복 확인', [maps[3].get(values[3])])
      continue
    }
    if (
      hit &&
      (matched.has(hit.id) || name(hit) !== name(c) || (sid(hit) && sid(c) && sid(hit) !== sid(c)))
    ) {
      hold(c, '이름 또는 식별자 불일치', [hit])
      continue
    }
    if (hit) matched.add(hit.id)
    if (
      !hit &&
      !(c.localizedModel && c.nameKo === 'OTs-14') &&
      !/[가-힣]/.test(c.nameKo) &&
      !['arknights', 'nikke', 'limbus'].includes(game.slug)
    ) {
      hold(c, '한국어 이름 확인')
      continue
    }
    jobs.push({ c, hit })
  }
  for (const x of existing) if (!matched.has(x.id)) missing.push(printable(x.nameKo))
  const fresh = jobs.filter((j) => !j.hit).length
  if (!manual && existing.length >= 20 && (rows.length < existing.length * 0.7 || fresh > rows.length * 0.3))
    throw Error(
      (rows.length < existing.length * 0.7 ? '목록 급감' : '신규 30% 초과') +
        ' · 원본 ' +
        rows.length +
        ' / 기존 ' +
        existing.length +
        ' / 신규 ' +
        fresh,
    )
  if (audit)
    for (const hit of existing)
      if (!matched.has(hit.id)) jobs.push({ hit, c: { nameKo: hit.nameKo, protect: true } })
  await pool(jobs, async ({ c, hit }) => {
    const fields = {}
    const metadata = { ...c.metadata }
    if (sid(c)) metadata.catalogId = sid(c)
    if (!hit)
      Object.assign(fields, {
        nameKo: c.nameKo,
        nameEn: c.nameEn || c.nameKo,
        slug: c.slug || null,
        tier: c.tier,
        element: c.element || null,
        weaponType: c.weaponType || null,
        region: c.region || null,
        metadata,
      })
    else if (!c.protect) {
      for (const k of ['nameEn', 'tier', 'element', 'weaponType', 'region', 'slug'])
        if (!hit[k] && c[k]) fields[k] = c[k]
      if (!hit.metadata || !Object.keys(hit.metadata).length) {
        if (Object.keys(metadata).length) fields.metadata = metadata
      }
    }
    let bytes
    if (!hit?.imageUrl || audit) {
      let broken = !hit?.imageUrl
      if (!broken)
        try {
          await read(hit.imageUrl, true)
        } catch {
          broken = true
        }
      if (broken) {
        const alternatives = [...new Set([c.imageUrl, c.imageBackup])].filter(
          (url) => url && url !== hit?.imageUrl,
        )
        const manualUpload = hit?.imageUrl?.includes('/storage/') && !hit.imageUrl.includes('/rl-characters/')
        if (!manualUpload) {
          for (const url of alternatives) {
            try {
              publicUrl(url)
              bytes = await read(url)
              fields.imageUrl = url
              break
            } catch {
              // Continue to a verified alternative if the primary image vanished.
            }
          }
        }
        if (!fields.imageUrl) {
          hold(c, !manualUpload && alternatives.length ? '이미지 재시도' : '이미지 확인 필요')
          // The HTML fallback may list characters with no portrait in the directory.
          // Keep them in the review log but do not treat guessed paths as source files.
          if (!hit && c.inferredPath) absent.add(c.imageUrl)
          if (!hit) return
        }
      }
    }
    if (Object.keys(fields).length) changes.push({ id: hit?.id || null, name: c.nameKo, fields, bytes })
  })
  changes.sort(
    (a, b) =>
      a.name.localeCompare(b.name, 'ko') ||
      String(a.id).localeCompare(String(b.id)) ||
      String(a.fields.tier).localeCompare(String(b.fields.tier)),
  )
  held.sort((a, b) => a.name.localeCompare(b.name, 'ko'))
  const fingerprint = hash(
    rows
      .filter((r) => !absent.has(r.imageUrl))
      .map((r) => [sid(r), r.nameKo, r.tier])
      .sort(),
  )
  const token = hash([
    game.slug,
    game.kind,
    source,
    fingerprint,
    changes.map(({ bytes, ...c }) => [c, bytes && digest(bytes)]),
  ])
  return { changes, fingerprint, token, held, missing }
}
