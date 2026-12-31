import { raw } from '../net.mjs'
export const meta = {
  slug: 'limbus',
  name: '림버스 컴퍼니',
  source: 'https://baslimbus.info/identity',
  kind: 'character',
  mirror: true,
}

const LIST_URL = 'https://baslimbus.info/identity'

// 단빵숲 표기 → 우리 DB 표기. 어긋나면 등록 화면 수감자 그룹이 쪼개진다.
const SINNER_ALIAS = { 로쟈: '로디온' }
const GRADE = { 1: '1성', 2: '2성', 3: '3성' }

async function browserRows({ existing = [] } = {}) {
  const { chromium } = await import('playwright')
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  let scraped
  try {
    const page = await browser.newPage({ locale: 'ko-KR', viewport: { width: 1400, height: 1000 } })
    await page.goto(LIST_URL, { waitUntil: 'domcontentloaded', timeout: 90000 })
    await page.waitForSelector('a[href*="/identity/"]', { timeout: 30000 })

    let prev = 0,
      stable = 0
    for (let i = 0; i < 60 && stable < 3; i++) {
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
      await page.waitForTimeout(700)
      const n = await page.evaluate(() => document.querySelectorAll('a[href*="/identity/"]').length)
      if (n === prev) stable++
      else {
        stable = 0
        prev = n
      }
    }

    scraped = await page.evaluate(() => {
      const out = []
      document.querySelectorAll('a[href*="/identity/"]').forEach((a) => {
        const id = (a.getAttribute('href')?.match(/\/identity\/(\d+)/) || [])[1]
        if (!id) return
        const card = a.querySelector('div') || a
        const texts = [...card.querySelectorAll('div,span,p')]
          .map((e) => (e.childElementCount === 0 ? e.textContent.trim() : ''))
          .filter((t) => t && t.length <= 40)
        const imgs = [...a.querySelectorAll('img')].map((i) => ({
          src: i.currentSrc || i.src || '',
          alt: i.getAttribute('alt') || '',
        }))
        out.push({ id, texts, imgs })
      })
      return out
    })
  } finally {
    await browser.close()
  }

  const seen = new Set()
  const uniq = scraped.filter((s) => {
    if (seen.has(s.id)) return false
    seen.add(s.id)
    return true
  })
  console.log(`  단빵숲 ${uniq.length}건 수집`)

  const rows = uniq
    .map((s) => {
      let grade = null
      for (const im of s.imgs) {
        const m = im.alt.match(/grade-(\d)/) || im.src.match(/\/assets\/common\/(\d)\.webp/)
        if (m) {
          grade = Number(m[1])
          break
        }
      }
      const portrait = s.imgs.find((im) => !/grade-\d/.test(im.alt) && !/\/assets\/common\/\d\.webp/.test(im.src))
      const [title, sinnerRaw] = s.texts
      const sinner = SINNER_ALIAS[(sinnerRaw || '').trim()] || (sinnerRaw || '').trim()
      return {
        srcId: s.id,
        nameKo: (title || '').trim(), // 인격명
        nameEn: sinner,
        tier: sinner, // 등록 화면 그룹 = 수감자
        portraitUrl: portrait?.src || null,
        metadata: { source: 'baslimbus', srcId: s.id, sinner, grade: GRADE[grade] || null },
      }
    })
    .filter((r) => r.nameKo && r.tier)

  if (!rows.length) throw Error('단빵숲 카드 없음')
  return rows.map((r) => ({ ...r, imageUrl: r.portraitUrl, protect: true }))
}

export function identities(text) {
  // JS assignment containing a JSON array. Never execute the remote script.
  const list = JSON.parse(
    text
      .trim()
      .replace(/^window\.LIMBUS_IDENTITIES\s*=\s*/, '')
      .replace(/;$/, ''),
  )
  return list.map((c) => {
    const tier = SINNER_ALIAS[c.character] || c.character
    return {
      nameKo: c.name,
      tier,
      nameEn: tier,
      imageUrl: c.image,
      protect: true,
      metadata: { source: 'baslimbus', srcId: String(c.id), sinner: tier, grade: GRADE[c.grade] },
    }
  })
}
export async function fetchCharacters(options = {}) {
  try {
    const rows = identities(await raw('rotoregod/limbus-identity-deck-builder/HEAD/identity-data.js', false))
    const ko = await raw('x1bViolet/Limbus-Localization-Files/Korean/Personalities.json')
    const ids = new Set(rows.map((r) => r.imageUrl.match(/(1\d{4})_/)?.[1]))
    const missing = ko.dataList.filter((x) => x.id >= 10101 && x.id < 11300 && !ids.has(String(x.id)))
    if (missing.length) {
      try {
        const more = options.offlineBrowser ? [] : await browserRows(options)
        if (more.length >= rows.length) return more
      } catch {}
      for (const m of missing)
        rows.push({
          nameKo: m.title.replace(/\n/g, ' '),
          tier: SINNER_ALIAS[m.name] || m.name,
          review: '인격 이미지 대기',
        })
    }
    return rows
  } catch (e) {
    if (options.offlineBrowser) throw e
    return browserRows(options)
  }
}
