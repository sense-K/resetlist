const listingIcons = {
  store: 'M3 10V7l2-4h14l2 4v3a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0M4 13v8h16v-8M9 21v-5h6v5M3 7h18',
  down: 'm6 9 6 6 6-6',
  arrow: 'M4 12h16m-7-7 7 7-7 7',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM16 16l5 5',
  chat: 'M21 11.5a9 9 0 0 1-11.7 8.6l-5 1.4 1.3-4.1A9 9 0 1 1 21 11.5ZM8 11.5h.3m3.6 0h.3m3.6 0h.3',
  menu: 'M3 6h18M3 12h18M3 18h18',
  heart: 'M12 21 3.9 13C-2 6.8 6.2-.5 12 5.9 17.8-.5 26 6.8 20.1 13Z',
  tune: 'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm6 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  spark: 'M10 2Q11 11 20 12Q11 13 10 23Q9 13 0 12Q9 11 10 2M19 0Q19 4 24 5Q19 6 19 10Q18 6 14 5Q18 4 19 0',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  close: 'M5 5l14 14M19 5 5 19',
}
const marketIcon = (k) => '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="' + listingIcons[k] + '"/></svg>'
Object.assign(listingIcons, {
  user: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21a8 7 0 0 1 16 0',
  plus: 'M12 4v16M4 12h16',
  layers: 'm12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5',
  bag: 'M4 7h16l1 14H3zM8 10V6a4 4 0 0 1 8 0v4',
  leave: 'M10 4H4v16h6M9 12h12m-5-5 5 5-5 5',
  ext: 'M13 4h7v7M20 4 10 14M9 5H4v15h15v-5',
  settings:
    'M9 4l1-2h4l1 2 2 1 2-.3 2 3.6-1.6 2v3.4l1.6 2-2 3.6-2-.3-2 1-1 2h-4l-1-2-2-1-2 .3-2-3.6 1.6-2v-3.4L3 8.3l2-3.6L7 5zM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0',
  star: 'm12 2 3 6.5 7 1-5 5 1.2 7-6.2-3.3-6.2 3.3 1.2-7-5-5 7-1z',
  crown: 'M3 6l5 4 4-7 4 7 5-4-2 12H5Z M5 21h14',
  right: 'm9 6 6 6-6 6',
  more: 'M5 12h.1m6.8 0h.2m6.8 0h.1M5 11a1 1 0 1 0 .1 0M12 11a1 1 0 1 0 .1 0M19 11a1 1 0 1 0 .1 0',
  up: 'M12 21V4m-7 7 7-7 7 7',
  pen: 'M4 16 16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1zM14 6l4 4',
})

// Shared listing data and presentation. Keep inventory and counterparties off the home feed.
const marketFields = `
  id,price,status,type,stock,createdAt,bumpedAt,images,
  game:Game(nameKo,slug,imageUrl,artImageUrl,emoji),
  server:Server(nameKo),
  characters:ListingCharacter(count,character:Character(nameKo,imageUrl,cardImageUrl:metadata->>cardImageUrl)),
  currencies:ListingCurrency(amount,currency:Currency(nameKo,imageUrl))
`
const marketRoot = document.querySelector('.market-ui')
const marketEl = (selector) => marketRoot.querySelector(selector)
const mgrEscapeHtml = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
const normalizeSearch = (value) =>
  String(value ?? '')
    .replace(/\s/g, '')
    .toLowerCase()
const marketURL = (path, id) => path + encodeURIComponent(id)
const listingURL = (id) => marketURL('/listing/?id=', id)
const listingChars = (l) => (l.characters || []).filter((c) => c.character?.nameKo)
const listingFunds = (l) => (l.currencies || []).filter((c) => c.currency && c.amount > 0)
function listingTitle(l) {
  const names = listingChars(l).map((c) => c.character.nameKo + (c.count > 1 ? ' ×' + c.count : ''))
  const funds = listingFunds(l).map((c) => c.currency.nameKo + ' ' + Number(c.amount).toLocaleString('ko-KR'))
  return (
    (l.type === 'currency' ? [...funds, ...names] : [...names, ...funds]).join(' · ') ||
    l.title ||
    '판매계정 상세 보기'
  )
}
function matchesListing(l, q) {
  return normalizeSearch([l.game?.nameKo, l.server?.nameKo, listingTitle(l), l.title].join(' ')).includes(
    normalizeSearch(q),
  )
}
function marketImage(urls, alt) {
  const safe = [...new Set(urls.filter((u) => typeof u === 'string' && /^(https?:\/\/|\/(?!\/))/i.test(u)))]
  const src = safe.shift()
  return src
    ? '<img loading="lazy" src="' +
        mgrEscapeHtml(src) +
        '" alt="' +
        mgrEscapeHtml(alt) +
        '" data-fallback="' +
        mgrEscapeHtml(JSON.stringify(safe)) +
        '">'
    : mgrEscapeHtml(alt)
}
marketRoot.addEventListener(
  'error',
  (e) => {
    const el = e.target
    if (!el.matches('img[data-fallback]')) return
    const sources = JSON.parse(el.dataset.fallback)
    if (!sources.length) {
      el.replaceWith(document.createTextNode(el.alt))
      return
    }
    el.src = sources.shift()
    el.dataset.fallback = JSON.stringify(sources)
  },
  true,
)
function marketGameIcon(game) {
  return marketImage([game?.imageUrl, game?.artImageUrl], game?.emoji || '🎮')
}
function listingInfo(l, stamp = true) {
  return (
    '<div class="info">' +
    marketGameIcon(l.game) +
    '<b>' +
    mgrEscapeHtml(l.game?.nameKo || '게임') +
    '</b>' +
    (l.server?.nameKo ? '<span>' + mgrEscapeHtml(l.server.nameKo) + '</span>' : '') +
    (stamp ? '<time>' + timeAgo(l.bumpedAt || l.createdAt) + '</time>' : '') +
    '</div>'
  )
}
function listingArt(l, showStock = false) {
  const chars = listingChars(l).map((c) => c.character)
  const funds = listingFunds(l).map((c) => c.currency)
  const items = (l.type === 'currency' || !chars.length ? funds : chars).slice(0, 3)
  if (!items.length) items.push({ imageUrl: l.images?.[0], nameKo: l.game?.emoji || '🎮' })
  return (
    '<div class="pics' +
    (items.length === 1 ? ' single' : '') +
    '">' +
    items
      .map(
        (c, i) =>
          '<div class="face" style="--bg:' +
          ['#bcdcff', '#e0ceff', '#ffe0c9'][i] +
          '">' +
          marketImage([c.cardImageUrl, c.imageUrl, l.game?.artImageUrl, l.game?.imageUrl], c.nameKo) +
          '</div>',
      )
      .join('') +
    (showStock && l.stock > 1 ? '<span class="stock">재고 ' + Number(l.stock) + '</span>' : '') +
    '</div>'
  )
}
function listingCard(l, options = {}) {
  const title = mgrEscapeHtml(listingTitle(l)),
    stone = l.type === 'currency'
  return (
    '<article class="post-card" data-id="' +
    mgrEscapeHtml(l.id) +
    '">' +
    '<a class="post-card-link" href="' +
    listingURL(l.id) +
    '">' +
    listingInfo(l) +
    listingArt(l, true) +
    '<div class="desc" data-server="' +
    mgrEscapeHtml(l.server?.nameKo) +
    '"><span class="kind ' +
    (stone ? 'stone' : '') +
    '">' +
    (stone ? '돌계' : '리세계') +
    '</span><strong title="' +
    title +
    '">' +
    title +
    '</strong></div>' +
    '<div class="price"><div>' +
    Number(l.price).toLocaleString('ko-KR') +
    '<small>원</small></div>' +
    (options.status || '') +
    '</div></a>' +
    (options.actions || '') +
    '</article>'
  )
}
// PostgREST caps each response. A stable secondary order keeps tied prices/times deterministic.
async function marketRows(query, batch = 200) {
  const rows = []
  for (let offset = 0; ; offset += batch) {
    const { data, error } = await query()
      .order('id')
      .range(offset, offset + batch - 1)
    if (error || !data) throw error || new Error('목록을 불러올 수 없어요.')
    rows.push(...data)
    if (data.length < batch) return rows
  }
}
document.getElementById('navbar').innerHTML = renderNavbar()
marketRoot.querySelectorAll('[data-icon]').forEach((i) => (i.outerHTML = marketIcon(i.dataset.icon)))
