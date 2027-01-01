import JSON5 from 'json5'
// 우마무스메 (육성 우마무스메) — 카카오게임즈 한국 공식 데이터 + umapyoi 이미지
//   카카오 data.v5.js   : 한국어 이름·설명·성우·생일 등 (JS 변수라 정규식으로 뽑는다)
//   umapyoi.net API     : 이미지 (thumb_img = 도감 카드 / sns_header = 상세 배너)
//   매핑 키             : 카카오 eng ↔ umapyoi name_en
//                         (목록 항목에 이름이 없으면 상세를 열어 확인 — 2026-11-11 부터 번호만 오는 항목이 있음)
//
// 서포트 카드는 별도 어댑터(games/umamusume-support.mjs, kind='support').

export const meta = {
  slug: 'umamusume',
  name: '우마무스메 프리티 더비',
  source: 'https://umamusume.kakaogames.com + https://umapyoi.net',
  kind: 'character',
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'
const H = { 'User-Agent': UA, 'Accept-Language': 'ko-KR,ko;q=0.9' }
const sleep = ms => new Promise(r => setTimeout(r, ms))

// 카카오 공식 홈에서 data.vN.js 의 실제 경로를 찾아낸다 (버전 쿼리스트링이 수시로 바뀜)
async function findDataJs() {
  const r = await fetch('https://umamusume.kakaogames.com/', { headers: H })
  if (!r.ok) throw new Error(`카카오 홈 ${r.status}`)
  const html = await r.text()
  const m = html.match(/["']([^"']*\/data\.v\d+\.js[^"']*)["']/)
  if (!m) throw new Error('data.js 경로를 홈에서 못 찾음 — 공식 사이트 구조 변경')
  return new URL(m[1], 'https://umamusume.kakaogames.com/').href
}

// characterData 는 배열일 수도 객체일 수도 있다 (공식 사이트가 바꾼 적 있음).
// 선언 뒤 첫 [ 또는 { 를 균형 괄호로 잘라 평가한다 — 순수 JSON 이 아닐 수 있어 JSON5로 파싱.
export function extractCharacters(js) {
  const at = js.search(/(?:const|var|let)\s+characterData\s*=/)
  if (at < 0) throw new Error('characterData 선언 없음 — 공식 사이트 구조 변경')
  let i = js.indexOf('=', at) + 1
  while (i < js.length && /\s/.test(js[i])) i++
  const open = js[i]
  if (open !== '[' && open !== '{') throw new Error(`characterData 가 배열/객체가 아님 (${open})`)
  const close = open === '[' ? ']' : '}'
  let depth = 0, end = -1, inStr = null
  for (let j = i; j < js.length; j++) {
    const ch = js[j]
    if (inStr) { if (ch === '\\') j++; else if (ch === inStr) inStr = null; continue }
    if (ch === '"' || ch === "'" || ch === '`') { inStr = ch; continue }
    if (ch === open) depth++
    else if (ch === close) { depth--; if (!depth) { end = j; break } }
  }
  if (end < 0) throw new Error('characterData 끝을 못 찾음')
  const val = JSON5.parse(js.slice(i, end + 1))
  const arr = Array.isArray(val) ? val : Object.values(val).flat()
  return arr.filter(o => o && typeof o === 'object' && (o.name || o.eng))
}

const stripTags = t => String(t ?? '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim()

const normEn = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '')
const slugify = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-+|-+$)/g, '') || null

// Kakao lists scenario staff together with trainees. Some earlier imports
// stored these NPCs with no portrait. Never look them up as playable units.
const staff = new Set([
  '하야카와 타즈나', '아키카와 야요이', '오토나시 에츠코', '키류인 아오이',
  '안심자와 사사미', '카시모토 리코', '사타케 메이', '츠루기 료카',
])
export const isUmaStaff = name => staff.has(String(name).trim())

export async function fetchCharacters({ existing = [],detail } = {}) {
  const url = await findDataJs()
  const source = await fetch(url, { headers: H })
  if (!source.ok) throw Error('카카오 도감 HTTP ' + source.status)
  const js = await source.text()
  const list = extractCharacters(js).filter(c => c?.name && c?.eng && !isUmaStaff(c.name))
  console.log(`  카카오 ${list.length}명 (${url.split('/').pop()})`)

  // 이미지: 이미 이미지가 있는 캐릭터는 umapyoi 를 다시 부르지 않는다
  const haveImg = new Set(existing.filter(e => e.imageUrl).map(e => e.nameKo.trim()))
  const needImg = list.filter(c => !haveImg.has(String(c.name).trim()))
  console.log(`  이미지 필요 ${needImg.length}명`)

  const imgByEn = {}
  if (needImg.length) {
    const idxRes = await fetch('https://umapyoi.net/api/v1/character', { headers: H })
    if (!idxRes.ok) throw new Error(`umapyoi 목록 ${idxRes.status}`)
    const idx = await idxRes.json()
    const wanted = new Set(needImg.map(c => normEn(c.eng)))
    const keysOf = u => [u?.name_en, u?.name, u?.name_jp, u?.name_ko, u?.slug].filter(Boolean).map(normEn)
    // 2026-11-11: umapyoi 목록 항목이 {"web_id":10416} 처럼 번호만 오는 경우가 생겼다 (이름 없음).
    // 이름으로 못 맞춘 항목은 상세를 직접 열어 이름을 확인한다 — 이미지가 빈 캐릭터가 있을 때만 비용이 든다.
    const named = idx.filter(u => keysOf(u).length)
    const unnamed = idx.filter(u => !keysOf(u).length)
    const targets = named.filter(u => keysOf(u).some(k => wanted.has(k)))
    console.log(`  umapyoi 목록 ${idx.length}개 (이름 있음 ${named.length} / 번호만 ${unnamed.length}) · 이름 매칭 ${targets.length}명`)

    const fetchOne = async u => {
      const id = u.game_id ?? u.web_id ?? u.id
      if (id === undefined) return null
      try { return await (await fetch(`https://umapyoi.net/api/v1/character/${id}`, { headers: H })).json() }
      catch { return null }
    }
    const getDetail = u => detail ? detail(u.game_id ?? u.web_id ?? u.id,async()=>{
      const item=await fetchOne(u)
      if(!item)return null
      await sleep(120)
      const {name_en,name,name_jp,name_ko,slug,thumb_img,sns_icon,sns_header,detail_img_pc}=item
      return {name_en,name,name_jp,name_ko,slug,thumb_img,sns_icon,sns_header,detail_img_pc}
    }) : fetchOne(u)
    const take = (t, d) => {
      const im = {
        thumb: d?.thumb_img ?? d?.sns_icon ?? null,
        backup: d?.sns_icon ?? d?.detail_img_pc ?? null,
        header: d?.sns_header ?? d?.detail_img_pc ?? d?.thumb_img ?? null,
      }
      if (!im.thumb) return false
      for (const k of [...keysOf(t), ...keysOf(d)]) imgByEn[k] = imgByEn[k] || im
      return true
    }
    for (const t of targets) { take(t, await getDetail(t)); if(!detail)await sleep(120) }

    const stillWanted = () => [...wanted].filter(k => !imgByEn[k])
    if (stillWanted().length && unnamed.length) {
      let found = 0
      for (const u of unnamed) {
        if (!stillWanted().length) break
        const d = await getDetail(u)
        if (d && keysOf(d).some(k => wanted.has(k)) && take(u, d)) found++
        if(!detail)await sleep(120)
      }
      console.log(`  번호만 있는 항목 ${unnamed.length}개 상세 조회 → ${found}명 추가 매칭`)
    }
    const miss = needImg.filter(c => !imgByEn[normEn(c.eng)]).map(c => c.name)
    if (miss.length) console.log(`  umapyoi 에 없음 ${miss.length}명: ${miss.slice(0, 12).join(', ')}`)
  }

  return list.map(c => {
    const im = imgByEn[normEn(c.eng)] || {}
    return {
      nameKo: String(c.name).trim(),
      nameEn: c.eng,
      tier: '우마무스메',                  // 등록 화면에서 서포트 카드와 갈리는 그룹 이름
      slug: slugify(c.eng),
      imageUrl: im.thumb || null,
      imageBackup: im.backup || null,
      metadata: {
        fullImageUrl: im.header || null,
        cv: c.cv || null, birthday: c.birth || null, height: c.height || null,
        catchphrase: stripTags(c.words) || null, description: stripTags(c.description) || null,
        color: c.color || null,
      },
    }
  })
}
