import pg from 'pg'
import sharp from 'sharp'
import { findIcon } from './store-icon.mjs'
import { storeAsset } from './store-host.mjs'
import { readFileSync } from 'node:fs'
const connectionString = process.env.SUPABASE_DB_URL
const report = (msg) => console.log('::notice::' + msg)
let db,
  stage = 'preflight'
const ensure = (ok, msg) => {
  if (!ok) throw Object.assign(Error(msg), { safe: msg })
}
const one = async (q, params) => (await db.query(q, params)).rows[0]
async function connect() {
  const u = new URL(connectionString)
  ensure(
    (u.username === 'postgres.ltcibadxwkupwjikqzik' && u.hostname.endsWith('.pooler.supabase.com')) ||
      u.hostname === 'db.ltcibadxwkupwjikqzik.supabase.co',
    'unexpected database',
  )
  stage = 'DB preflight'
  u.searchParams.set('sslmode', 'verify-full')
  db = new pg.Client({ connectionString: u.href, connectionTimeoutMillis: 20000, statement_timeout: 30000 })
  try {
    await db.connect()
  } catch (e) {
    if (
      ![
        'SELF_SIGNED_CERT_IN_CHAIN',
        'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
        'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
      ].includes(e.code)
    )
      throw e
    const root = await fetch(
      'https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt',
      { redirect: 'error' },
    )
    ensure(root.ok, 'DB CA unavailable')
    u.searchParams.delete('sslmode')
    db = new pg.Client({
      connectionString: u.href,
      ssl: { ca: await root.text(), rejectUnauthorized: true },
      connectionTimeoutMillis: 20000,
      statement_timeout: 30000,
    })
    await db.connect()
  }
}
async function image(url) {
  if (!url || !/^https:\/\/[a-z0-9.-]+\/[a-z0-9_/.~+=-]+$/i.test(url) || !storeAsset(new URL(url).hostname))
    return false
  try {
    const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(14000) })
    if (!r.ok || !r.headers.get('content-type')?.startsWith('image/')) return false
    const data = await r.arrayBuffer()
    if (data.byteLength > 5e6) return false
    const { info } = await sharp(data, { limitInputPixels: 4e6 }).raw().toBuffer({ resolveWithObject: true })
    if (info.width !== info.height || info.width < 64) return false
    report('Store image decoded ' + new URL(url).hostname + ' ' + info.width + 'x' + info.height)
    return true
  } catch {
    return false
  }
}
const state = `select g.id,g."nameKo",g."imageUrl",g."isActive",s.enabled,
 s.approved_slug=g.slug and s.approved_sources=s.sources as approved,
 exists(select from public."Server" where "gameId"=g.id) as servers,
 (select count(distinct c.metadata->>'catalogId')::int from public."Character" c where c."gameId"=g.id
 and c."isActive" and c.kind='character' and c."imageUrl" like 'https://%' and c.metadata->>'catalogId'=any($1::text[])) as portraits
 from public."Game" g join public."CharacterSync" s on s.game_id=g.id and s.kind='character'
 where g.slug='silverpalace' and replace(g."nameKo",' ','')='실버팰리스'`
async function main() {
  ensure(process.env.GITHUB_REF === 'refs/heads/ops/rl-silver-open' && connectionString, 'Invalid release')
  const ids = JSON.parse(readFileSync(new URL('./reviewed-silver.json', import.meta.url))).map((c) => c[0])
  await connect()
  stage = 'Check Silver Palace'
  const before = await one(state, [ids])
  ensure(
    before?.servers && before.approved && before.enabled && before.portraits === 21,
    'Check server or sync or portraits',
  )
  report(
    'Before public ' +
      before.isActive +
      ' / approved sync / 21 portraits / existing icon ' +
      !!before.imageUrl,
  )
  stage = 'Check store icon'
  let url = before.imageUrl
  if (!(await image(url))) {
    let { icon, attempts } = await findIcon(
      { nameKo: '실버 팰리스', nameEn: 'Silver Palace', slug: 'silverpalace' },
      image,
    )
    if (!icon) {
      for (const [country, term] of [
        ['us', 'Silver Palace'],
        ['jp', 'シルバーパレス'],
        ['cn', '银之城'],
      ]) {
        try {
          const res = await fetch(
            'https://itunes.apple.com/search?entity=software&limit=10&country=' +
              country +
              '&term=' +
              encodeURIComponent(term),
            { signal: AbortSignal.timeout(9000) },
          )
          const rows = (await res.json()).results.filter(
            (x) =>
              x.genreIds?.includes('6014') &&
              [term, 'Silver Palace', '실버 팰리스'].includes(x.trackName) &&
              /elementa|silver studio/i.test([x.artistName, x.sellerName, x.bundleId].join(' ')),
          )
          if (rows.length === 1 && (await image(rows[0].artworkUrl512))) {
            icon = { store: 'App Store ' + country, id: String(rows[0].trackId), url: rows[0].artworkUrl512 }
            break
          }
        } catch {}
      }
    }
    if (icon) {
      report(icon.store + ' ' + icon.id.replace(/[^a-zA-Z0-9._-]/g, ''))
      url = icon.url
    } else {
      report('Store lookup ' + attempts.join(','))
      ensure(!url, 'Unrecognized existing icon retained')
    }
  }
  stage = 'Publish Silver Palace only'
  await db.query('begin')
  try {
    await db.query("set local lock_timeout='5s'")
    const current = await one(state + ' for update of g,s', [ids])
    ensure(JSON.stringify(current) === JSON.stringify(before), 'Concurrent update')
    const saved = await one(
      `update public."Game" set "isActive"=true,"imageUrl"=$2 where id=$1 and slug='silverpalace' returning "isActive","imageUrl"`,
      [current.id, url || null],
    )
    ensure(saved?.isActive, 'Publish failed')
    if (!saved.imageUrl)
      await db.query('insert into rl.game_icon_jobs(game_id) values ($1) on conflict do nothing', [
        current.id,
      ])
    await db.query('commit')
  } catch (e) {
    await db.query('rollback')
    throw e
  }
  const live = await one(state, [ids])
  ensure(live.isActive && live.enabled && live.approved && live.portraits === 21, 'Readback failed')
  report('Published silverpalace, roster and sync preserved, icon ' + (live.imageUrl ? 'saved' : 'pending'))
}
try {
  await main()
} catch (e) {
  console.log('::error::' + stage + ' ' + (e.safe || (/^[A-Z0-9_]{3,48}$/.test(e.code) ? e.code : 'failed')))
  process.exitCode = 1
} finally {
  await db?.end().catch(() => {})
}
