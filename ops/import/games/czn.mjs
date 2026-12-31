import { pool, raw } from '../net.mjs'
export const meta = {
  slug: 'czn',
  name: '카오스 제로 나이트메어',
  source: 'https://www.czncompass.com/ko/characters',
  kind: 'character',
  mirror: true,
}

const TIER = { ssr: '5성', sr: '4성', r: '3성' }

const slugify = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-+|-+$)/g, '') || null

// 페이지 하나를 열어 캐릭터 카드를 전부 긁는다
async function scrape(browser, url) {
  const page = await browser.newPage({ locale: 'ko-KR', viewport: { width: 1500, height: 1200 } })
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 90000 })
    await page.waitForSelector('img[src*="portrait_character_crop_half_"]', { timeout: 30000 })
    // 지연 로딩 대비 — 카드 수가 안 늘 때까지 끝까지 내린다
    let prev = 0,
      stable = 0
    for (let i = 0; i < 40 && stable < 3; i++) {
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
      await page.waitForTimeout(500)
      const n = await page.evaluate(
        () => document.querySelectorAll('img[src*="portrait_character_crop_half_"]').length,
      )
      if (n === prev) stable++
      else {
        stable = 0
        prev = n
      }
    }
    return await page.evaluate(() => {
      const out = []
      document.querySelectorAll('img[src*="portrait_character_crop_half_"]').forEach((img) => {
        const src = img.getAttribute('src') || ''
        const id = (src.match(/crop_half_(\d+)\.webp/) || [])[1]
        const name = (img.getAttribute('alt') || '').trim()
        if (!id || !name) return
        // 클래스·속성·등급은 같은 카드 안에 있다 — 위로 올라가며 찾는다
        let card = img.parentElement
        for (let i = 0; i < 5 && card; i++) {
          if (card.querySelector('img[src*="icon_job_"]')) break
          card = card.parentElement
        }
        const job = card?.querySelector('img[src*="icon_job_"]')?.getAttribute('alt') || null
        const ego = card?.querySelector('img[src*="/ego/"]')?.getAttribute('alt') || null
        const rEl = card?.querySelector('[style*="slot_rarity_"]')
        const rarity = ((rEl?.getAttribute('style') || '').match(/slot_rarity_(\w+)\.webp/) || [])[1] || null
        out.push({ id, name, job, ego, rarity, imgUrl: img.currentSrc || img.src })
      })
      return out
    })
  } finally {
    await page.close()
  }
}

async function browserRows({ existing = [] } = {}) {
  const { chromium } = await import('playwright')
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  let ko, en
  try {
    ko = await scrape(browser, 'https://www.czncompass.com/ko/characters')
    try {
      en = await scrape(browser, 'https://www.czncompass.com/en/characters')
    } catch (e) {
      console.log(`  영문 페이지 실패(${e.message}) — slug 는 캐릭터 번호로 대체`)
      en = []
    }
  } finally {
    await browser.close()
  }

  // id 중복 제거 (같은 캐릭터가 여러 번 잡힐 수 있음)
  const seen = new Set()
  const uniq = ko.filter((c) => {
    if (seen.has(c.id)) return false
    seen.add(c.id)
    return true
  })
  const enById = Object.fromEntries(en.map((c) => [c.id, c.name]))
  console.log(`  czncompass ${uniq.length}명 (영문 이름 ${Object.keys(enById).length}명)`)
  if (uniq.length < 10) throw new Error(`수집 ${uniq.length}명 — 사이트 구조 변경 의심`)

  const rows = uniq.map((c) => {
    const nameEn = enById[c.id] || null
    return {
      nameKo: c.name,
      nameEn,
      tier: TIER[c.rarity] || '',
      element: c.ego, // 질서/정의/본능/공허/열정
      weaponType: c.job, // 뱅가드/레인저/컨트롤러/사이오닉/스트라이커/헌터
      slug: slugify(nameEn) || `czn-${c.id}`,
      srcId: c.id,
      srcImg: c.imgUrl,
      metadata: { source: 'czncompass', srcId: c.id, job: c.job, ego: c.ego, rarity: c.rarity },
    }
  })

  const missing = rows.filter((r) => !r.tier || !r.element || !r.weaponType)
  if (missing.length)
    console.log(`  ⚠ 속성 일부 누락 ${missing.length}명: ${missing.map((r) => r.nameKo).join(', ')}`)

  return rows.map((r) => ({ ...r, imageUrl: r.srcImg }))
}

const base = 'workingyuanyuan/czn-wiki/HEAD/'
export function combatant(id, c, doc) {
  const header = doc.split('\n---')[0] + '\n'
  const nameKo = header.match(/aliases:\s*\n((?: +-[^\n]+\n)+)/)?.[1].match(/"([^"\n]*[가-힣][^"\n]*)"/)?.[1]
  const nameEn = header.match(/^title: "([^"]+)"/m)?.[1]
  const [, stars, ego, job] = header.match(/(\d)-star (\w+) (\w+) combatant/i) || []
  return {
    nameKo,
    nameEn,
    tier: stars ? stars + '성' : null,
    slug: c.slug,
    releasedAt: c.date,
    element: { Justice: '정의', Instinct: '본능', Passion: '열정', Void: '공허', Order: '질서' }[ego],
    weaponType: {
      Striker: '스트라이커',
      Vanguard: '뱅가드',
      Controller: '컨트롤러',
      Ranger: '레인저',
      Hunter: '헌터',
      Psionic: '사이오닉',
    }[job],
    imageUrl:
      'https://static-pubcomm.onstove.com/live/czn/resources/images/common/characters/char_' +
      id +
      '/portrait.webp',
    imageBackup: 'https://raw.githubusercontent.com/' + base + 'public/art/combatants/' + c.slug + '.webp',
    metadata: { source: 'czn-wiki', srcId: id },
  }
}
export async function fetchCharacters(options = {}) {
  try {
    const data = await raw(base + 'records/released.json')
    const rows = await pool(Object.entries(data.combatants), async ([id, c]) => {
      if (!/^\d+$/.test(id) || !/^[-a-z0-9]+$/.test(c.slug)) throw Error('잘못된 전투원 ID')
      const load=async()=>combatant(id,c,await raw(base+'src/content/docs/combatants/'+c.slug+'.md',false))
      return options.detail ? options.detail(id,load) : load()
    })
    if (rows.filter((r) => r.nameKo).length < 20) throw Error('한국어 이름 누락')
    return rows
  } catch (e) {
    if (options.offlineBrowser) throw e
    return browserRows(options)
  }
}
