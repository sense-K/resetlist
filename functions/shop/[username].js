const SUPABASE_URL = 'https://ltcibadxwkupwjikqzik.supabase.co'
const SUPABASE_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imx0Y2liYWR4d2t1cHdqaWtxemlrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzUxMTQ5OTEsImV4cCI6MjA5MDY5MDk5MX0.KYrP2xopjSxBOee2KcS8tM89misAkyzfBvx0828t4No'

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

async function supaGet(path) {
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
    })
    if (!res.ok) return null
    return res.json()
  } catch {
    return null
  }
}

function fmtPrice(n) {
  return Number(n || 0).toLocaleString('ko-KR') + '원'
}

function errorPage(status, heading, msg) {
  return new Response(
    `<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="google-adsense-account" content="ca-pub-2411291444354261">
  <title>${esc(heading)} | 리세리스트</title>
  <link rel="stylesheet" href="/css/style.css">
<link rel="stylesheet" href="/css/pages.css">

</head>
<body>
<div id="navbar-container"></div>
<div class="guild-missing">
  <i class="guild-icon cards" aria-hidden="true"></i>
  <h1 style="font-size:20px;font-weight:800;color:#1e293b;margin-bottom:8px;">${esc(heading)}</h1>
  <p style="color:#64748b;font-size:14px;margin-bottom:24px;">${esc(msg)}</p>
  <a href="/trade/" style="display:inline-block;padding:12px 24px;background:#6c47ff;color:#fff;border-radius:12px;text-decoration:none;font-weight:700;">← 거래소로 이동</a>
</div>
<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
<script src="/js/config.js"></script>
<script>
  document.getElementById('navbar-container').innerHTML = renderNavbar()
  loadAndRenderGameUI(null)
</script>
</body>
</html>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
  )
}

export async function onRequest({ params, request }) {
  let username
  try {
    username = decodeURIComponent(params.username ?? '')
      .normalize('NFC')
      .toLowerCase()
  } catch {
    return errorPage(404, '상점을 찾을 수 없어요', '유효하지 않은 상점 주소예요.')
  }
  if (!/^[a-z0-9가-힣-]{1,20}$/.test(username)) {
    return errorPage(404, '상점을 찾을 수 없어요', '유효하지 않은 상점 주소예요.')
  }

  try {
    const slug = encodeURIComponent(username)
    const users = await supaGet(`User?username=eq.${slug}&select=id,username,nickname,shopBio&limit=1`)
    if (!users) throw Error('shop unavailable')
    const user = users[0]
    if (!user && /^shop[0-9]{4}$/.test(username)) {
      const current = await supaGet('rpc/rl_shop_redirect?p_name=' + slug)
      if (typeof current !== 'string') throw Error('shop redirect unavailable')
      if (current && current !== username && /^[a-z0-9가-힣-]{1,20}$/.test(current)) {
        // Look up the current owner address on each visit, including after later edits.
        const search = request ? new URL(request.url).search : ''
        return new Response(null, {
          status: 302,
          headers: {
            Location: '/shop/' + encodeURIComponent(current) + search,
            'Cache-Control': 'no-store',
          },
        })
      }
    }
    if (!user) return errorPage(404, '상점을 찾을 수 없어요', '주소를 다시 확인해 주세요.')
    const owner = encodeURIComponent(user.id)
    const [version, listings] = await Promise.all([
      supaGet('rpc/rl_banner_version?p_owner=' + owner),
      activeOffers(owner),
    ])
    const banner = Number.isSafeInteger(version)
      ? SUPABASE_URL + '/storage/v1/object/public/rl-banners/' + owner + '/banner.webp?v=' + version
      : 'https://resetlist.kr/img/guild/moon.webp'
    const name = user.nickname || username
    const url = 'https://resetlist.kr/shop/' + slug
    const { title, desc, structured, summary } = shopSeo(name, user.shopBio, url, banner, listings)
    const links = listings
      .map(
        (l) =>
          `<a href="/listing/?id=${encodeURIComponent(l.id)}">${esc(l.game?.nameKo)} · ${fmtPrice(l.price)}</a>`,
      )
      .join(' ')
    const html = `<!doctype html>
<html lang="ko"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="${listings.length ? 'index,follow' : 'noindex,follow'}">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${url}"><link rel="icon" href="/favicon.svg">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${url}"><meta property="og:image" content="${esc(banner)}">
<meta name="twitter:card" content="summary_large_image">
${structured ? '<script type="application/ld+json">' + JSON.stringify(structured).replace(/</g, '\\u003c') + '</script>' : ''}
<link rel="stylesheet" href="/css/style.css"><link rel="stylesheet" href="/css/pages.css">
<link rel="stylesheet" href="/css/home.css"><link rel="stylesheet" href="/css/storefront.css">
</head><body class="market-page"><div id="navbar"></div>
<main class="market-ui shopfront" data-name="${username}" data-owner="${esc(user.id)}">
 <section class="shophero">
  <img class="shopcover" alt="" src="${esc(banner)}" fetchpriority="high" onerror="this.onerror=null;this.src='/img/guild/moon.webp'">
  <h1>${esc(name)}</h1>
  <p>${esc(user.shopBio?.trim() || summary)}</p>
  <div class="shopactions">
   ${listings.length ? '<button id="ask"><i data-icon="chat"></i>판매자 문의</button>' : ''}
   <button id="share"><i data-icon="ext"></i>상점 공유</button>
   <span class="shop-owner-actions" hidden><a href="/mypage/">판매자 센터 열기</a></span>
  </div>
 </section>
 <div class="title"><h2>판매 계정</h2><div class="controls">
  <label class="box search"><i data-icon="search"></i><input type="search" placeholder="게임명, 캐릭터명 검색" aria-label="상점 검색"></label>
  <label class="box sort"><span>최신순</span><i data-icon="down"></i><select aria-label="정렬"><option>최신순</option><option>낮은 가격순</option><option>높은 가격순</option></select></label>
 </div></div>
 <div class="filters"></div><div id="offers" class="grid">${links || '판매 중인 계정이 없어요.'}</div>
 <dialog id="inquiry"><div class="row"><h3>문의할 계정을 선택하세요</h3><form method="dialog"><button aria-label="닫기"><i data-icon="close"></i></button></form></div><div class="choices"></div></dialog>
</main><div id="footer"></div>
<script id="shop-data" type="application/json">${JSON.stringify(listings).replace(/</g, '\\u003c')}</script>
<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
<script src="/js/config.js"></script><script src="/js/account-cards.js"></script><script src="/js/storefront.js"></script>
</body></html>`
    return new Response(html, {
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
    })
  } catch {
    return errorPage(503, '상점을 불러올 수 없어요', '잠시 후 다시 시도해 주세요.')
  }
}

function shopSeo(name, bio, url, banner, listings) {
  if (!listings.length) {
    const summary = '현재 판매 중인 계정이 없어요.'
    return { title: name + ' 상점 | 리세리스트', desc: bio?.trim() || summary, summary }
  }
  const counts = new Map()
  const kinds = new Set()
  const kind = (l) => (l.type === 'currency' ? '돌계' : '리세계')
  for (const l of listings) {
    const game = l.game?.nameKo
    if (game) counts.set(game, (counts.get(game) || 0) + 1)
    kinds.add(kind(l))
  }
  const games = [...counts.keys()].sort((a, b) => counts.get(b) - counts.get(a) || a.localeCompare(b, 'ko'))
  const focus = games.slice(0, 2).join('·') + (games.length > 2 ? ' 외' : '')
  const types = ['리세계', '돌계'].filter((type) => kinds.has(type)).join('·')
  const title = name + ' 상점 | ' + focus + ' ' + types + ' 판매 - 리세리스트'
  const summary =
    games.slice(0, 4).join(', ') +
    (games.length > 4 ? ' 등' : '') +
    ' ' +
    types +
    ' 판매글 ' +
    listings.length +
    '건을 확인하고 판매자에게 문의하세요.'
  const desc = Array.from(name + ' 상점에서 ' + summary + (bio?.trim() ? ' ' + bio.trim() : ''))
    .slice(0, 155)
    .join('')
  const structured = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: title,
    url,
    description: desc,
    image: banner,
    inLanguage: 'ko-KR',
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: listings.length,
      itemListElement: listings.map((l, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        item: {
          '@type': 'Offer',
          name: [l.game?.nameKo, l.server?.nameKo, kind(l)].filter(Boolean).join(' '),
          url: 'https://resetlist.kr/listing/?id=' + encodeURIComponent(l.id),
          price: l.price,
          priceCurrency: 'KRW',
          availability: 'https://schema.org/InStock',
        },
      })),
    },
  }
  return { title, desc, summary, structured }
}

async function activeOffers(owner) {
  const fields =
    'id,status,type,price,createdAt,bumpedAt,images,game:Game!inner(nameKo,slug,emoji,imageUrl,artImageUrl),server:Server(nameKo),characters:ListingCharacter(count,character:Character(nameKo,imageUrl,cardImageUrl:metadata->>cardImageUrl)),currencies:ListingCurrency(amount,currency:Currency(nameKo,imageUrl))'
  const rows = []
  for (let offset = 0; ; offset += 500) {
    const page = await supaGet(
      `Listing?userId=eq.${owner}&status=eq.active&game.isActive=eq.true&stock=gt.0&select=${fields}&order=createdAt.desc,id.asc&limit=500&offset=${offset}`,
    )
    if (!Array.isArray(page)) throw Error('offers unavailable')
    for (const {
      id,
      status,
      type,
      price,
      createdAt,
      bumpedAt,
      images,
      game,
      server,
      characters,
      currencies,
    } of page) {
      if (status === 'active')
        rows.push({
          id,
          type,
          price,
          createdAt,
          bumpedAt,
          images: images?.slice(0, 1),
          game,
          server,
          characters,
          currencies,
        })
    }
    if (page.length < 500) break
  }
  return rows
}
