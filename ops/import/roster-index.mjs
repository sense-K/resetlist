// Infer only data mappings. No downloaded scripts, selectors, templates or expressions run here.
import { pool } from './common.mjs'
import { korean, normalize, resolveImage } from './roster-web.mjs'

const api = 'https://api.github.com/'
const raw = 'https://raw.githubusercontent.com/'
const validRepo = (s) => typeof s === 'string' && /^[\w-]+\/[\w-][\w.-]{0,99}$/.test(s)
const safePath = (s) =>
  typeof s === 'string' &&
  s.length <= 350 &&
  !/[\\?#%<>":\x00-\x1f]/.test(s) &&
  s.split('/').every((p) => p && p !== '..' && p !== '.')
const treeUrl = (repo) => api + 'repos/' + repo + '/git/trees/HEAD?recursive=1'
const root = (repo) => raw + repo + '/HEAD/'
const fileUrl = (repo, path) => root(repo) + path.split('/').map(encodeURIComponent).join('/')
const image = /\.(png|webp|jpe?g)$/i
const excluded =
  /(?:^|[\/_.-])(test[s]?|mock|fixtures?|examples?|sample|old|backup|npc|monsters?|enemies|skills?|weapon[s]?|costumes?|skins?|equipment|placeholder|default|unknown|unreleased|banners?|icons?-?items?)(?:[\/_.-]|$)/i
const listFile =
  /(?:^|\/)(?:characters?|charas?|units?|heroes|roster|students|agents|dolls|operators|saviors?|trekkers|creatures?|캐릭터|영웅)(?:[_.-](?:min|ko|kr|ko_kr|data|list|index))?\.json$/i
const directories =
  /^(?:portraits?|characters?|charas?|chars|heroes|units?|dolls|operators|students|creatures|avatars?|head[s]?|캐릭터|초상화)$/i
const listKey =
  /^(?:characters?|units?|heroes|roster|students|agents|dolls|operators|saviors|trekkers|creatures|캐릭터|영웅)(?:_?list)?$/i
const string = (v) => (typeof v === 'string' || Number.isSafeInteger(v) ? String(v).trim() : '')
const goodName = (v) =>
  korean(v) &&
  !/무작위|랜덤|미정|미구현|출시 예정|테스트|플레이스홀더|임시|기본 프로필|이름 없음|^전체$/.test(v)
const record = (v) => v && typeof v === 'object' && !Array.isArray(v)

function records(data, path, file) {
  for (const key of path) {
    if (!record(data) || !Object.hasOwn(data, key)) return []
    data = data[key]
  }
  if (!Array.isArray(data) && !record(data)) return []
  if (
    !listFile.test(file) &&
    !/\/characters\/catalog\.json$/i.test('/' + file) &&
    !path.some((k) => listKey.test(k))
  )
    return []
  const entries = Object.entries(data)
  if (entries.length < 3 || entries.length > 2000) return []
  const rows = []
  for (const [key, value] of entries) {
    const c = typeof value === 'string' && !Array.isArray(data) ? { name: value } : value
    if (
      !record(c) ||
      c.npc ||
      c.isNpc ||
      c.isNPC ||
      c.hidden ||
      c.isTest ||
      c.unreleased ||
      [c.released, c.isReleased, c.available, c.visible, c.playable, c.isPlayable, c.active].some(
        (x) => x === false || x === 0,
      ) ||
      /^(?:npc|enemy|monster|costume|skin|weapon|unreleased|upcoming|test|disabled|미출시|적)$/i.test(
        c.type,
      ) ||
      /unreleased|upcoming|test|disabled|미출시|예정/i.test(c.status)
    )
      continue
    const nameKo = string(
      c.nameKo ||
        c.name_ko ||
        c.nameKR ||
        c.name_kr ||
        c.names?.ko ||
        c.name?.ko ||
        c.name?.kr ||
        c.ko ||
        c.profile?.이름 ||
        c.이름 ||
        (goodName(c.displayName) ? c.displayName : c.name) ||
        (!Array.isArray(data) ? key : ''),
    )
    if (!goodName(nameKo)) continue
    const id = string(c.id ?? c.characterId ?? c.unitId ?? c.code ?? (Array.isArray(data) ? '' : key))
    const nameEn = string(c.nameEn || c.name_en || c.names?.en || c.name?.en)
    const img =
      c.imageUrl || c.portrait || c.iconUrl || c.avatar || c.thumbnail || c.icon || c.image || c.초상화
    rows.push({
      sourceId: id || undefined,
      nameKo,
      nameEn: nameEn || undefined,
      tier: string(c.rarity ?? c.stars ?? c.profile?.등급 ?? c.등급 ?? c.tier).slice(0, 20),
      releasedAt: c.releasedAt || c.releaseDate || c.release_date,
      img: string(img?.url || img?.src || img),
    })
  }
  return rows
}

function paths(data) {
  const found = [[]]
  for (const path of found) {
    if (path.length >= 3 || found.length >= 24) continue
    const obj = path.reduce((a, k) => a[k], data)
    if (!record(obj)) continue
    for (const k of Object.keys(obj))
      if (listKey.test(k) || /^(?:data|items|result|list|catalog|ko|kr|ko_KR)$/i.test(k))
        found.push([...path, k])
  }
  return found
}

function portraitGroups(files) {
  const groups = new Map()
  for (const path of files) {
    if (!image.test(path) || excluded.test(path)) continue
    if (!path.includes('/')) continue
    const dir = path.slice(0, path.lastIndexOf('/'))
    if (!directories.test(dir.split('/').at(-1))) continue
    const stem = path.slice(dir.length + 1).replace(image, '')
    const group = groups.get(dir) || new Map()
    group.set(stem, group.has(stem) ? null : path)
    groups.set(dir, group)
  }
  return [...groups].filter(([, g]) => g.size >= 3 && g.size <= 2000).slice(0, 20)
}

function uniqueImages(rows) {
  const counts = new Map()
  for (const r of rows) counts.set(r.imageUrl, 1 + (counts.get(r.imageUrl) || 0))
  return rows.filter((r) => counts.get(r.imageUrl) === 1)
}
function materialize(repo, rows, locate) {
  const out = []
  for (const { img, ...row } of rows) {
    const path = locate(row, img)
    if (path) out.push({ ...row, imageUrl: fileUrl(repo, path) })
  }
  return uniqueImages(out)
}
function result(recipe, rows) {
  const source = recipe.file ? fileUrl(recipe.repo, recipe.file) : treeUrl(recipe.repo)
  const label =
    recipe.by === 'filename'
      ? '한글 초상 파일명 · 명단 확인 필요'
      : recipe.by === 'image'
        ? '캐릭터 목록과 이미지 경로'
        : '캐릭터 목록과 초상 대조'
  return {
    source,
    recipe,
    rows,
    discovered: true,
    evidence: [{ label, url: source, count: rows.length, status: '확인' }],
  }
}

// Accept only unique matches in the same repository. Never assume array order
// equals an image ID or use a remote string as an executable mapping.
export function inferRoster(repo, files, file, data, pinned) {
  if (!validRepo(repo) || (file && !safePath(file))) return
  const groups = portraitGroups(files)
  let best
  const consider = (rows, recipe, total) => {
    if (rows.length < 3 || rows.length < total * 0.75 || (best && best.rows.length >= rows.length)) return
    best = result({ v: 1, repo, file, ...recipe }, rows)
  }
  if (!file) {
    for (const [dir, group] of groups) {
      if (!/^portraits?$/i.test(dir.split('/').at(-1)) || (pinned && pinned.dir !== dir)) continue
      const rows = []
      for (const [nameKo, path] of group) {
        if (!path) continue
        // The Korean release lists this doll by its model code as well.
        const modelCode = repo === 'gfl2-remold/planner' && nameKo === 'OTs-14'
        if (goodName(nameKo) || modelCode)
          rows.push({ nameKo, imageUrl: fileUrl(repo, path), ...(modelCode ? { localizedModel: true } : {}) })
      }
      consider(rows, { dir, by: 'filename' }, group.size)
    }
    return best
  }
  const assets = new Set(files.filter((path) => image.test(path) && !excluded.test(path)))
  const source = fileUrl(repo, file)
  function locate(row, img) {
    if (!img) return
    try {
      const url = resolveImage(img, source)
      if (!url.startsWith(root(repo))) return
      const path = decodeURIComponent(url.slice(root(repo).length))
      const base = repo.split('/')[1] + '/'
      const candidates = [path, 'public/' + path]
      if (path.startsWith(base)) candidates.push('public/' + path.slice(base.length))
      return candidates.find((x) => assets.has(x))
    } catch {
      return
    }
  }
  for (const path of paths(data)) {
    if (pinned && JSON.stringify(path) !== JSON.stringify(pinned.path)) continue
    const rows = records(data, path, file)
    if (rows.length < 3) continue
    if (!pinned || pinned.by === 'image')
      consider(materialize(repo, rows, locate), { path, by: 'image' }, rows.length)
    for (const [dir, images] of groups) {
      if (pinned && dir !== pinned.dir) continue
      for (const by of ['sourceId', 'nameKo', 'nameEn']) {
        if (pinned && pinned.by !== by) continue
        consider(
          materialize(repo, rows, (r) => images.get(r[by])),
          { path, dir, by },
          rows.length,
        )
      }
    }
  }
  return best
}

async function filesFor(repo, read) {
  let data
  try {
    data = JSON.parse(await read(treeUrl(repo), 4_000_000))
  } catch (err) {
    // Unauthenticated API requests can share a rate limit on edge servers.
    // Inspect the same source's static roster only. Every new portrait still has to pass the image check.
    if (repo !== 'gfl2-remold/planner') throw err
    const text = await read(fileUrl(repo, 'index.html'), 2_000_000)
    const list = text.match(/const DOLLS = \[([\s\S]*?)\n\];/)?.[1]
    if (!list || !text.includes('portraits/${d.name}.png')) throw err
    const paths = [...list.matchAll(/\{id:\d+, name:'([가-힣a-zA-Z0-9· -]{1,40})', cat:/g)].map(
      (m) => 'portraits/' + m[1] + '.png',
    )
    return { paths, inferredPaths: true }
  }
  if (!Array.isArray(data.tree) || data.truncated) throw Error('도감 구조 변경')
  const paths = data.tree
    .filter(
      (f) =>
        f.type === 'blob' &&
        (!f.mode || /^100/.test(f.mode)) &&
        f.size > 0 &&
        f.size <= 4_000_000 &&
        safePath(f.path) &&
        !excluded.test(f.path),
    )
    .map((f) => f.path)
  return { paths, inferredPaths: false }
}

export async function replayRoster(recipe, source, read) {
  const { repo, file } = recipe
  if (
    recipe.v !== 1 ||
    !validRepo(repo) ||
    (file && !safePath(file)) ||
    source !== (file ? fileUrl(repo, file) : treeUrl(repo))
  )
    throw Error('도감 설정이 변경됐어요')
  const { paths: files, inferredPaths } = await filesFor(repo, read)
  if (file && !files.includes(file)) throw Error('도감 목록 형식 변경')
  const data = file ? JSON.parse(await read(source, 4_000_000)) : null
  const match = inferRoster(repo, files, file, data, recipe)
  if (!match) throw Error('저장한 도감 형식 변경')
  if (inferredPaths) for (const row of match.rows) row.inferredPath = true
  return { ...match, reused: true }
}

function matchesTitle(item, names) {
  if (!validRepo(item?.full_name) || item.archived || item.private || item.disabled) return false
  // Do not turn a search for a base title into its numbered sequel.
  return [item.full_name.split('/')[1], item.description].some((text) => {
    const compact = normalize(text)
    return names.some(
      (n) =>
        (n.length >= 3 || (/^[가-힣]{2}$/.test(n) && compact.startsWith(n))) &&
        compact.includes(n) &&
        !/^\d/.test(compact.slice(compact.indexOf(n) + n.length)),
    )
  })
}

export async function searchRosters(game, read) {
  const ko = game.nameKo?.trim(),
    en = game.nameEn?.trim()
  const queries = [
    ...new Set(
      [
        ko,
        ko?.match(/^([가-힣 ]+\d+)\s*[:：]/)?.[1]?.replace(/\s/g, ''),
        ko?.replace(/\s+/g, ''),
        ...(en && normalize(en) !== normalize(ko) ? [en + ' characters', en + ' wiki'] : []),
      ].filter(Boolean),
    ),
  ]
  const names = [ko, en].map(normalize).filter(Boolean)
  const repos = new Map()
  let blocked = false
  const searches = await pool(
    queries,
    async (q) => {
      try {
        return (
          JSON.parse(await read(api + 'search/repositories?per_page=10&q=' + encodeURIComponent(q), 800000))
            .items || []
        )
      } catch {
        blocked = true
        return []
      }
    },
    2,
  )
  for (const items of searches)
    for (const item of items) {
      if (!matchesTitle(item, names)) continue
      const score = Number(
        /캐릭터|도감|데이터|wiki|character|guide|database|planner|replay/i.test(
          item.full_name + ' ' + item.description,
        ),
      )
      repos.set(item.full_name, score)
    }
  if (names.some((n) => ['소녀전선2', '소녀전선2망명', 'girlsfrontline2exilium'].includes(n)))
    repos.set('gfl2-remold/planner', 2)
  const sorted = [...repos].sort((a, b) => b[1] - a[1]).slice(0, 6)
  const trees = await pool(
    sorted,
    async ([repo]) => {
      try {
        const { paths: files, inferredPaths } = await filesFor(repo, read)
        return { repo, files, inferredPaths }
      } catch {
        return { repo, files: [] }
      }
    },
    2,
  )
  const tasks = [],
    found = [],
    feeds = []
  for (const { repo, files, inferredPaths } of trees) {
    const lists = files.filter((x) => listFile.test(x) || /(^|\/)(catalog|names|index|data)\.json$/i.test(x))
    // Prefer structured metadata so a filename never overrides an explicit NPC or release flag.
    if (!lists.some((x) => listFile.test(x))) {
      const fallback = inferRoster(repo, files, '', null)
      if (fallback) {
        if (inferredPaths) for (const row of fallback.rows) row.inferredPath = true
        found.push(fallback)
      }
    }
    const rank = (x) =>
      /characters\/catalog\.json$/i.test(x) ? 3 : listFile.test(x) ? 2 : /names\.json$/i.test(x) ? 1 : 0
    lists.sort((a, b) => rank(b) - rank(a))
    for (const file of lists.slice(0, 2)) tasks.push({ repo, files, file })
  }
  await pool(
    tasks.slice(0, 6),
    async ({ repo, files, file }) => {
      try {
        const data = JSON.parse(await read(fileUrl(repo, file), 4_000_000))
        const r = inferRoster(repo, files, file, data)
        if (r) found.push(r)
        else if (listFile.test(file)) feeds.push(fileUrl(repo, file))
      } catch {}
    },
    2,
  )
  found.sort(
    (a, b) =>
      Number(a.recipe.by === 'filename') - Number(b.recipe.by === 'filename') ||
      b.rows.length - a.rows.length ||
      Number(!!b.rows[0].tier) - Number(!!a.rows[0].tier) ||
      a.source.localeCompare(b.source),
  )
  return { found, blocked, feeds: feeds.sort().slice(0, 2) }
}
