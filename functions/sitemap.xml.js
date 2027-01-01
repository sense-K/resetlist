const SUPABASE_URL = 'https://ltcibadxwkupwjikqzik.supabase.co'
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imx0Y2liYWR4d2t1cHdqaWtxemlrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzUxMTQ5OTEsImV4cCI6MjA5MDY5MDk5MX0.KYrP2xopjSxBOee2KcS8tM89misAkyzfBvx0828t4No'
const BASE = 'https://resetlist.kr'

// 정적 URL 목록 (캐릭터 상세 제외한 모든 페이지)
const STATIC_URLS = [
  { loc: '/guide/', priority: '0.9', changefreq: 'monthly' },
  { loc: '/',                              priority: '1.0', changefreq: 'daily'   },
  { loc: '/game/',                         priority: '0.8', changefreq: 'weekly'  },
  { loc: '/game/genshin/',                 priority: '0.8', changefreq: 'weekly'  },
  { loc: '/game/genshin/uid/',             priority: '0.6', changefreq: 'monthly' },
  { loc: '/game/genshin/characters/',      priority: '0.8', changefreq: 'weekly'  },
  { loc: '/game/starrail/',                priority: '0.8', changefreq: 'weekly'  },
  { loc: '/game/starrail/uid/',            priority: '0.6', changefreq: 'monthly' },
  { loc: '/game/starrail/characters/',     priority: '0.8', changefreq: 'weekly'  },
  { loc: '/game/zzz/',                     priority: '0.8', changefreq: 'weekly'  },
  { loc: '/game/zzz/uid/',                 priority: '0.6', changefreq: 'monthly' },
  { loc: '/game/zzz/characters/',          priority: '0.8', changefreq: 'weekly'  },
  { loc: '/game/bluearchive/',             priority: '0.8', changefreq: 'weekly'  },
  { loc: '/game/bluearchive/students/',    priority: '0.7', changefreq: 'weekly'  },
  { loc: '/game/nikke/',                   priority: '0.8', changefreq: 'weekly'  },
  { loc: '/game/nikke/characters/',        priority: '0.7', changefreq: 'weekly'  },
  { loc: '/game/cookierunkingdom/',        priority: '0.8', changefreq: 'weekly'  },
  { loc: '/game/sevenknightsre/',          priority: '0.8', changefreq: 'weekly'  },
  { loc: '/game/leehwan/',                 priority: '0.9', changefreq: 'daily'   },
  { loc: '/game/leehwan/characters/',      priority: '0.9', changefreq: 'daily'   },
  { loc: '/game/trickcal/',               priority: '0.8', changefreq: 'weekly'  },
  { loc: '/game/limbus/',                  priority: '0.8', changefreq: 'weekly'  },
  { loc: '/game/stardive/',               priority: '0.8', changefreq: 'weekly'  },
  { loc: '/game/epic7/',                   priority: '0.8', changefreq: 'weekly'  },
  { loc: '/game/epic7/heroes/',            priority: '0.7', changefreq: 'weekly'  },
  { loc: '/game/epic7/heroes/detail/',     priority: '0.6', changefreq: 'weekly'  },
  { loc: '/game/epic7/rta/',               priority: '0.7', changefreq: 'weekly'  },
  { loc: '/game/epic7/artifacts/',         priority: '0.6', changefreq: 'weekly'  },
  { loc: '/game/epic7/gear-recommend/',    priority: '0.6', changefreq: 'weekly'  },
  { loc: '/game/epic7/enhance-assist/',   priority: '0.7', changefreq: 'weekly'  },
  { loc: '/trade/',                        priority: '0.9', changefreq: 'daily'   },
  { loc: '/trade/price/',                 priority: '0.8', changefreq: 'weekly'  },
  { loc: '/trade/price/genshin/',         priority: '0.8', changefreq: 'weekly'  },
  { loc: '/trade/price/starrail/',        priority: '0.7', changefreq: 'weekly'  },
  { loc: '/trade/price/bluearchive/',     priority: '0.7', changefreq: 'weekly'  },
  { loc: '/trade/price/nikke/',           priority: '0.8', changefreq: 'weekly'  },
  { loc: '/trade/price/cookierunkingdom/',priority: '0.8', changefreq: 'weekly'  },
  { loc: '/trade/price/zzz/',             priority: '0.7', changefreq: 'weekly'  },
  { loc: '/trade/price/sevenknightsre/', priority: '0.7', changefreq: 'weekly'  },
  { loc: '/trade/price/leehwan/',         priority: '0.7', changefreq: 'weekly'  },
  { loc: '/trade/price/trickcal/',        priority: '0.7', changefreq: 'weekly'  },
  { loc: '/trade/price/limbus/',          priority: '0.7', changefreq: 'weekly'  },
  { loc: '/trade/price/stardive/',        priority: '0.7', changefreq: 'weekly'  },
  { loc: '/trade/price/epic7/',           priority: '0.7', changefreq: 'weekly'  },
  { loc: '/game/wuwa/',                   priority: '0.8', changefreq: 'weekly'  },
  { loc: '/game/wuwa/characters/',        priority: '0.8', changefreq: 'weekly'  },
  { loc: '/trade/price/wuwa/',            priority: '0.7', changefreq: 'weekly'  },
  { loc: '/game/czn/',                    priority: '0.8', changefreq: 'weekly'  },
  { loc: '/game/czn/characters/',         priority: '0.8', changefreq: 'weekly'  },
  { loc: '/trade/price/czn/',             priority: '0.7', changefreq: 'weekly'  },
  { loc: '/game/umamusume/',              priority: '0.8', changefreq: 'weekly'  },
  { loc: '/game/umamusume/characters/',   priority: '0.8', changefreq: 'weekly'  },
  { loc: '/trade/price/umamusume/',       priority: '0.7', changefreq: 'weekly'  },
  { loc: '/contact/',                     priority: '0.4', changefreq: 'monthly' },
  { loc: '/terms/',                       priority: '0.3', changefreq: 'yearly'  },
  { loc: '/privacy/',                     priority: '0.3', changefreq: 'yearly'  },
]

// 캐릭터 상세 페이지가 있는 게임 (slug → URL 경로 매핑)
const CHAR_DETAIL_GAMES = {
  genshin:  '/game/genshin/characters/',
  starrail: '/game/starrail/characters/',
  zzz:      '/game/zzz/characters/',
  wuwa:     '/game/wuwa/characters/',
  czn:      '/game/czn/characters/',
  nikke:    '/game/nikke/characters/',
  leehwan:  '/game/leehwan/characters/',
  umamusume:'/game/umamusume/characters/',
}

async function supaGet(path) {
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
    })
    if (!res.ok) return null
    const rows = await res.json()
    return Array.isArray(rows) ? rows : null
  } catch { return null }
}

function urlEntry(loc, priority, changefreq, lastmod) {
  return `  <url>
    <loc>${BASE}${loc}</loc>
    ${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}
    <changefreq>${changefreq}</changefreq>
    <priority>${priority}</priority>
  </url>`
}

export async function onRequest() {
  const today = new Date().toISOString().slice(0, 10)

  // Match the canonical paths used by the public game picker.
  const aliases = new Map([['cookie-run', 'cookierunkingdom'], ['epicseven', 'epic7']])
  const reserved = new Set(['register', 'bulk', 'price', 'umamusume-support'])
  const tradePaths = new Set()
  const guideGames = new Map()
  const unavailable = () => new Response('Sitemap temporarily unavailable', {
    status: 503,
    headers: { 'Cache-Control': 'no-store', 'Retry-After': '300' },
  })
  for (let offset = 0; ; offset += 500) {
    const games = await supaGet(
      `Game?isActive=eq.true&select=id,slug&order=slug.asc&limit=500&offset=${offset}`
    )
    if (!games) return unavailable()
    for (const { id, slug } of games) {
      if (typeof slug !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/.test(slug) || reserved.has(slug)) continue
      tradePaths.add(aliases.get(slug) || slug)
      if (Object.hasOwn(CHAR_DETAIL_GAMES, slug)) guideGames.set(id, CHAR_DETAIL_GAMES[slug])
    }
    if (games.length < 500) break
  }
  const tradeUrls = [...tradePaths].map(slug =>
    urlEntry(`/trade/${slug}/`, slug === 'leehwan' ? '1.0' : '0.9', 'daily')
  )

  const charUrls = []
  if (guideGames.size) {
    const gameIds = [...guideGames.keys()].map(id => `"${id}"`).join(',')
    for (let offset = 0; ; offset += 500) {
      const chars = await supaGet(
        `Character?gameId=in.(${gameIds})&isActive=eq.true&kind=eq.character&slug=not.is.null&select=slug,gameId&order=id.asc&limit=500&offset=${offset}`
      )
      if (!chars) return unavailable()
      for (const c of chars) {
        const path = guideGames.get(c.gameId)
        if (path && c.slug) charUrls.push(urlEntry(path + encodeURIComponent(c.slug) + '/', '0.6', 'weekly', today))
      }
      if (chars.length < 500) break
    }
  }

  // Same public inventory boundary as /shop/. Never index legacy aliases or empty shops.
  const shops = new Set()
  for (let offset = 0; ; offset += 500) {
    const rows = await supaGet(
      `Listing?status=eq.active&stock=gt.0&game.isActive=eq.true&select=id,shop:User!inner(username),game:Game!inner(isActive)&order=id.asc&limit=500&offset=${offset}`
    )
    if (!rows) return unavailable()
    for (const { shop, game } of rows) {
      const name = shop?.username
      if (game?.isActive && typeof name === 'string' && /^[a-z0-9가-힣-]{1,20}$/.test(name)) shops.add(name)
    }
    if (rows.length < 500) break
  }
  const shopUrls = [...shops].sort().map(name => urlEntry('/shop/' + encodeURIComponent(name), '0.7', 'daily'))

  // 3. XML 조립
  const staticEntries = STATIC_URLS.map(u =>
    urlEntry(u.loc, u.priority, u.changefreq, today)
  )

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">

  <!-- 정적 페이지 (${staticEntries.length}개) -->
${staticEntries.join('\n')}

  <!-- 공개 게임 거래소 (${tradeUrls.length}개) -->
${tradeUrls.join('\n')}

  <!-- 판매 중인 공개상점 (${shopUrls.length}개) -->
${shopUrls.join('\n')}

  <!-- 캐릭터 상세 페이지 (${charUrls.length}개) -->
${charUrls.join('\n')}

</urlset>`

  return new Response(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=300',
    },
  })
}
