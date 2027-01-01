'use strict'
const feed = marketEl('#feed'),
  more = marketEl('.load-more'),
  chips = marketEl('.filters')
const query = marketEl('#query'),
  sort = marketEl('#sort'),
  dialog = marketEl('dialog')
const serverSelect = marketEl('#server')
const defaults = { type: '', server: '', min: '', max: '', liked: false }
let filters = { ...defaults },
  game = '',
  servers = [],
  request = 0,
  offset = 0,
  buffer = [],
  finished = false
// Anonymous visitors can also save listings on this browser.
const favoriteKey = 'resetlist:liked-listings'
let liked = new Set()
try {
  liked = new Set(JSON.parse(localStorage.getItem(favoriteKey) || '[]'))
} catch {}
function renderChips(games) {
  chips.innerHTML = [null, ...games]
    .map(
      (g) =>
        '<button data-game="' +
        mgrEscapeHtml(g?.id) +
        '" class="' +
        (g ? '' : 'active') +
        '" aria-pressed="' +
        !g +
        '">' +
        (g ? marketGameIcon(g) + mgrEscapeHtml(g.nameKo) : marketIcon('grid') + '전체 게임') +
        '</button>',
    )
    .join('')
}
chips.onclick = (e) => {
  const btn = e.target.closest('button')
  if (!btn) return
  game = btn.dataset.game
  for (const el of chips.children) {
    el.classList.toggle('active', el === btn)
    el.setAttribute('aria-pressed', el === btn)
  }
  filters.server = ''
  btn.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  reload()
}
function populate(options) {
  marketEl('#types').innerHTML = [
    ['', '전체'],
    ['reroll', '리세계'],
    ['currency', '돌계'],
  ]
    .map(
      ([type, name]) =>
        '<button type="button" class="opt ' +
        (type === options.type ? 'active' : '') +
        '" data-type="' +
        type +
        '">' +
        name +
        '</button>',
    )
    .join('')
  const names = new Set(servers.filter((s) => !game || s.gameId === game).map((s) => s.nameKo))
  serverSelect.replaceChildren(new Option('전체 서버', ''), ...[...names].sort().map((n) => new Option(n, n)))
  serverSelect.value = options.server
  marketEl('#min').value = options.min
  marketEl('#max').value = options.max
  marketEl('#liked').checked = options.liked
}
marketEl('#types').onclick = (e) => {
  if (!e.target.matches('button')) return
  for (const btn of e.currentTarget.children) btn.classList.toggle('active', btn === e.target)
}
marketEl('#filter').onclick = async () => {
  populate(filters)
  dialog.showModal()
  if (!servers.length) {
    const { data, error } = await db.from('Server').select('gameId,nameKo').order('nameKo')
    if (error) {
      serverSelect.options[0].textContent = '서버 불러오기 실패'
      return
    }
    servers = data || []
    if (dialog.open) populate(readOptions())
  }
}
function readOptions() {
  return {
    type: marketEl('#types .active').dataset.type,
    server: serverSelect.value,
    min: marketEl('#min').value,
    max: marketEl('#max').value,
    liked: marketEl('#liked').checked,
  }
}
marketEl('.close').onclick = () => dialog.close()
marketEl('.reset').onclick = () => populate(defaults)
marketEl('#options').onsubmit = (e) => {
  e.preventDefault()
  const next = readOptions()
  if (next.max && +next.min > +next.max) {
    alert('최고 가격을 최저 가격 이상으로 입력하세요.')
    return
  }
  filters = next
  dialog.close()
  reload()
}
function heart(id) {
  return (
    '<button type="button" class="fav ' +
    (liked.has(id) ? 'on' : '') +
    '" aria-label="관심 판매글" aria-pressed="' +
    liked.has(id) +
    '">' +
    marketIcon('heart') +
    '</button>'
  )
}
feed.onclick = (e) => {
  const btn = e.target.closest('.fav')
  if (!btn) return
  const id = btn.closest('article').dataset.id
  if (liked.has(id)) liked.delete(id)
  else liked.add(id)
  try {
    localStorage.setItem(favoriteKey, JSON.stringify([...liked]))
  } catch {
    alert('이 브라우저에서는 관심 목록이 새로고침 후 유지되지 않아요.')
  }
  if (filters.liked) reload()
  else btn.outerHTML = heart(id)
}
function activeQuery() {
  const fields = marketFields.replace('game:Game(', 'game:Game!inner(')
  const priceOrder = sort.selectedIndex > 0
  let q = db
    .from('Listing')
    .select(filters.server ? fields.replace('server:Server(', 'server:Server!inner(') : fields)
    .eq('status', 'active')
    .gt('stock', 0)
    .eq('game.isActive', true)
  if (game) q = q.eq('gameId', game)
  if (filters.liked && liked.size <= 50) q = q.in('id', [...liked])
  if (filters.type) q = q.eq('type', filters.type)
  if (filters.server) q = q.eq('server.nameKo', filters.server)
  if (filters.min) q = q.gte('price', Number(filters.min))
  if (filters.max) q = q.lte('price', Number(filters.max))
  if (priceOrder) q = q.order('price', { ascending: sort.selectedIndex === 1 })
  return q.order('bumpedAt', { ascending: false, nullsFirst: false }).order('id')
}
async function loadPage(token) {
  const search = normalizeSearch(query.value)
  const batch = search || filters.liked ? 100 : 25
  more.disabled = true
  try {
    // Scan beyond the visible page for character matches, including secondary characters.
    while (!finished && buffer.length <= 24) {
      const { data, error } = await activeQuery().range(offset, offset + batch - 1)
      if (token !== request) return
      if (error) throw error
      offset += data.length
      finished = data.length < batch
      buffer.push(
        ...data.filter((l) => (!filters.liked || liked.has(l.id)) && (!search || matchesListing(l, search))),
      )
    }
    if (token !== request) return
    if (!feed.querySelector('article')) feed.replaceChildren()
    feed.insertAdjacentHTML(
      'beforeend',
      buffer
        .splice(0, 24)
        .map((l) => listingCard(l, { actions: heart(l.id) }))
        .join(''),
    )
    more.hidden = finished && !buffer.length
    if (!feed.childElementCount) {
      feed.innerHTML = '<div class="empty">조건에 맞는 판매글이 없어요.<button>검색 및 필터 초기화</button></div>'
      feed.querySelector('button').onclick = () => {
        query.value = ''
        filters = { ...defaults }
        chips.firstElementChild?.click()
      }
    }
  } catch (error) {
    if (token !== request) return
    console.error(error)
    feed.innerHTML =
      '<div class="empty">목록을 불러오지 못했어요.<button>다시 시도</button><a href="/trade/">거래소로 이동</a></div>'
    feed.querySelector('button').onclick = reload
    more.hidden = true
  } finally {
    if (token === request) more.disabled = false
  }
}
function reload() {
  marketEl('#filter').classList.toggle(
    'active',
    Object.keys(filters).some((k) => filters[k] !== defaults[k]),
  )
  feed.textContent = '판매글을 불러오는 중이에요.'
  more.hidden = true
  offset = 0
  buffer = []
  finished = filters.liked && !liked.size
  return loadPage(++request)
}
let timer
query.oninput = () => {
  request++
  more.hidden = true
  clearTimeout(timer)
  timer = setTimeout(reload, 220)
}
sort.onchange = () => {
  marketEl('.sort span').textContent = sort.value
  reload()
}
more.onclick = () => loadPage(request)
renderChips([])
loadAndRenderGameUI(null).then((games) => {
  if (games) renderChips(games)
})
reload()
