'use strict'
const offers = JSON.parse(document.querySelector('#shop-data').textContent)
const shopGames = new Map(offers.filter((o) => o.game).map((o) => [o.game.slug, o.game]))
const shopSearch = marketEl('input'),
  shopSort = marketEl('select')
let shopGame = ''
marketEl('.filters').innerHTML =
  '<button class="active" data-game="">' +
  marketIcon('grid') +
  '전체 게임</button>' +
  [...shopGames]
    .map(
      ([slug, g]) =>
        '<button data-game="' +
        mgrEscapeHtml(slug) +
        '">' +
        marketGameIcon(g) +
        mgrEscapeHtml(g.nameKo) +
        '</button>',
    )
    .join('')
function showOffers() {
  const filtered = offers.filter(
    (l) => (!shopGame || l.game?.slug === shopGame) && matchesListing(l, shopSearch.value),
  )
  const direction = [0, 1, -1][shopSort.selectedIndex]
  filtered.sort((a, b) =>
    direction
      ? direction * (a.price - b.price)
      : parseTs(b.bumpedAt || b.createdAt) - parseTs(a.bumpedAt || a.createdAt),
  )
  marketEl('.sort span').textContent = shopSort.value
  marketEl('#offers').innerHTML =
    filtered.map((l) => listingCard(l)).join('') ||
    '<div class="empty">' +
      (offers.length ? '검색 조건에 맞는 계정이 없어요.' : '판매 중인 계정이 없어요.') +
      '</div>'
  const choices = filtered.length ? filtered : offers
  marketEl('.choices').innerHTML = choices
    .map(
      (l) =>
        '<a href="' +
        marketURL('/chat/?listing=', l.id) +
        '">' +
        mgrEscapeHtml(l.game?.nameKo) +
        ' · ' +
        mgrEscapeHtml(listingTitle(l)) +
        '<b>' +
        formatPrice(l.price) +
        '</b></a>',
    )
    .join('')
}
marketEl('.filters').onclick = (e) => {
  const b = e.target.closest('button')
  if (!b) return
  marketEl('.filters .active').classList.remove('active')
  b.classList.add('active')
  shopGame = b.dataset.game
  showOffers()
}
shopSearch.oninput = shopSort.onchange = showOffers
showOffers()
marketEl('#ask')?.addEventListener('click', () => marketEl('#inquiry').showModal())
marketEl('#share').onclick = async (e) => {
  const url = document.querySelector('link[rel=canonical]').href,
    btn = e.currentTarget
  try {
    if (navigator.share) return await navigator.share({ title: document.title, url })
    await navigator.clipboard.writeText(url)
    btn.textContent = '주소 복사 완료'
  } catch (error) {
    if (error.name !== 'AbortError') prompt('공개 상점 주소를 복사하세요.', url)
  }
}
loadAndRenderGameUI(null)
db.auth.getSession().then(async ({ data: { session } }) => {
  const { name, owner } = marketRoot.dataset
  if (session?.user.id === owner) {
    marketEl('.shop-owner-actions').hidden = false
    if (marketEl('#ask')) marketEl('#ask').hidden = true
    return
  }
  try {
    const key = 'shop-day:' + owner,
      day = new Date(Date.now() + 32400000).toISOString().slice(0, 10)
    if (localStorage.getItem(key) === day) return
    const { error } = await db.rpc('rl_visit_shop', { p_name: name })
    if (!error) localStorage.setItem(key, day)
  } catch {
    /* Visit counts are optional. */
  }
})
