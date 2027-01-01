'use strict'
const buying = marketRoot.dataset.page === 'purchases'
const dashboard = marketEl('#dashboard')
const safeMarket = mgrEscapeHtml
const linkButton = (href, text, cls = '', icon = '') =>
  '<a class="action ' +
  cls +
  '" href="' +
  safeMarket(href) +
  '">' +
  (icon ? marketIcon(icon) : '') +
  text +
  '</a>'
const taskButton = (job, text, cls = '') =>
  '<button data-job-name="' + job + '" class="' + cls + '">' + text + '</button>'
const chatLink = (room) => marketURL('/chat/?id=', room.id)
const tradeLink = (t) => marketURL('/review/?tradeId=', t.id)
const saleChat = (id) => marketURL('/chat/?sales=', id)
const titleForRoom = (r) =>
  r.checked_at && r.stage === 'sent'
    ? '계정 전달 대기'
    : {
        offer: '가격 제안',
        reserved: '예약 중',
        waiting: '입금 대기',
        sent: '입금 확인 대기',
        delivered: '수령 확인 대기',
        hold: '거래 보류',
        done: '구매 완료',
        cancelled: '취소됨',
      }[r.stage] || '거래 중'
const tradeStatus = (l) => (l.status === 'seller_confirmed' ? 'trading' : l.status)
const codes = buying
  ? { all: '전체', active: '구매 중', completed: '구매 완료', cancelled: '취소됨' }
  : { all: '전체', active: '판매 중', trading: '거래 중', sold: '판매 완료', paused: '중지' }
const statusPill = (status, label = codes[status]) =>
  '<span class="status s' +
  (buying ? { active: 1, completed: 2, cancelled: 3 } : { active: 0, trading: 1, sold: 2, paused: 3 })[
    status
  ] +
  '">' +
  safeMarket(label || status) +
  '</span>'
const roomStages = (r) => !['chat', 'done', 'cancelled'].includes(r.stage)
async function checkedData(request) {
  const result = await request
  if (result.error) throw result.error
  return result.data
}
async function lookupRows(table, fields, ids) {
  const keys = [...new Set(ids.filter(Boolean))],
    rows = []
  for (let i = 0; i < keys.length; i += 50) {
    rows.push(
      ...(await checkedData(
        db
          .from(table)
          .select(fields)
          .in('id', keys.slice(i, i + 50)),
      )),
    )
  }
  return new Map(rows.map((row) => [row.id, row]))
}

function filtersMarkup(items) {
  const games = new Set(items.map((l) => l.game?.nameKo).filter(Boolean))
  return (
    '<div class="groupline"><div class="switches"></div><div class="controls">' +
    '<label class="box search">' +
    marketIcon('search') +
    '<input id="q" type="search" placeholder="게임명, 캐릭터명 검색" aria-label="게임명, 캐릭터명 검색"></label>' +
    '<label class="box sort"><span>전체 게임</span>' +
    marketIcon('down') +
    '<select aria-label="게임 선택" id="g"><option value="">전체 게임</option>' +
    [...games]
      .sort()
      .map((n) => '<option>' + safeMarket(n) + '</option>')
      .join('') +
    '</select></label></div></div><div id="list"></div>'
  )
}
function mountFilters(items, renderItem) {
  const input = marketEl('#q'),
    game = marketEl('#g'),
    list = marketEl('#list'),
    switches = marketEl('.switches')
  let current = 'all'
  function render() {
    const matched = items.filter(
      (l) =>
        (!game.value || game.value === l.game?.nameKo) &&
        (matchesListing(l, input.value) ||
          (!buying &&
            normalizeSearch(
              '#' + (inventoryMap[l.id]?.number ?? '') + ' ' + (inventoryMap[l.id]?.note || ''),
            ).includes(normalizeSearch(input.value)))),
    )
    const byStatus = (s) => matched.filter((l) => s === 'all' || tradeStatus(l) === s)
    switches.innerHTML = Object.entries(codes)
      .filter(([s]) => s !== 'paused' || items.some((l) => l.status === s))
      .map(
        ([s, name]) =>
          '<button aria-pressed="' +
          (s === current) +
          '" data-status="' +
          s +
          '" class="' +
          (current === s ? 'active' : '') +
          '">' +
          name +
          ' <span>' +
          byStatus(s).length +
          '</span></button>',
      )
      .join('')
    const visible = byStatus(current)
    list.className = visible.length ? (buying ? 'orders paper' : listView ? 'mine lines' : 'grid mine') : ''
    list.innerHTML =
      (!items.length && !buying ? firstListing() : visible.map(renderItem).join('')) ||
      '<div class="empty paper">조건에 맞는 내역이 없어요.' + taskButton('reset', '전체 보기') + '</div>'
    if (!buying)
      list.querySelectorAll('[id^="bump-btn-"]').forEach((btn) => mgrRefreshBumpBtn(btn.id.slice(9)))
  }
  if (!buying) {
    input.placeholder = '관리번호, 게임, 캐릭터 검색'
    marketEl('[data-job-name=view]').onclick = (e) => {
      listView = !listView
      e.currentTarget.innerHTML = listView ? marketIcon('grid') + '카드형' : marketIcon('list') + '목록형'
      render()
    }
  }
  input.oninput = render
  game.onchange = () => {
    marketEl('.sort span').textContent = game.value || '전체 게임'
    render()
  }
  switches.onclick = (e) => {
    const btn = e.target.closest('button')
    if (btn) {
      current = btn.dataset.status
      render()
    }
  }
  list.addEventListener('click', (e) => {
    if (e.target.closest('[data-job-name=reset]')) {
      current = 'all'
      input.value = game.value = ''
      game.onchange()
    }
  })
  render()
}
function firstListing() {
  return (
    '<section class="noitems paper"><i class="tool store"></i><h2>판매할 계정을 등록해 보세요</h2>' +
    '<p>게임을 선택하고 판매할 계정 정보를 입력하세요.<br>등록한 판매글은 홈과 거래소에 표시돼요.</p>' +
    '<div class="actions">' +
    linkButton('/trade/register/', '첫 판매글 등록하기', 'primary', 'plus') +
    linkButton('/trade/bulk/', '일괄 등록', 'second', 'layers') +
    '</div></section>'
  )
}
function sellerNotice(title, body, actions, id = '') {
  return (
    '<div class="notice paper" data-id="' +
    safeMarket(id) +
    '"><i class="tool wings"></i><div><strong>' +
    safeMarket(title) +
    '</strong><p>' +
    safeMarket(body) +
    '</p></div><div class="task-buttons">' +
    actions +
    '</div></div>'
  )
}
function sellerCard(l) {
  let actions = ''
  if (l.status === 'active' && !l.chatLocked) {
    actions =
      '<button class="lift" id="bump-btn-' +
      safeMarket(l.id) +
      '" data-job-name="bump">끌올</button>' +
      linkButton(marketURL('/trade/register/?edit=', l.id), '수정', '', 'pen') +
      '<button class="more" data-job-name="more" aria-label="판매글 더보기">' +
      marketIcon('more') +
      '</button>'
  } else if (l.status === 'sold') {
    actions = l.autoCompletedAt
      ? taskButton('revert', '판매 중으로 전환', 'open')
      : taskButton('history', marketIcon('bag') + '거래 내역 보기')
  } else if (l.status === 'paused') {
    actions = taskButton('manage', '판매 재개 · 관리', 'open')
  } else {
    actions = linkButton(saleChat(l.id), '거래 채팅 열기', 'open', 'chat')
  }
  if (listView) return ledgerRow(l, actions)
  return listingCard(l, {
    status: statusPill(tradeStatus(l)),
    actions: priceBand(l) + '<div class="cardbuttons">' + taskButton('cost', '매입가') + actions + '</div>',
  })
}
async function loadSeller(user, rooms) {
  const [me, listings, legacy, version, days] = await Promise.all([
    checkedData(
      db
        .from('User')
        .select(
          'id,nickname,username,shopBio,deliveryTime,refundPolicy,supportRecovery,businessHours,sellerGrade,avgRating',
        )
        .eq('id', user.id)
        .single(),
    ),
    marketRows(() =>
      db
        .from('Listing')
        .select(marketFields + ',serverId,chatLocked,autoCompletedAt')
        .eq('userId', user.id)
        .order('createdAt', { ascending: false }),
    ),
    marketRows(() =>
      db
        .from('Trade')
        .select('id,status,listingId,buyerId,createdAt')
        .eq('sellerId', user.id)
        .in('status', ['active', 'seller_confirmed']),
    ),
    db.rpc('rl_banner_version', { p_owner: user.id }),
    db.rpc('rl_shop_days'),
  ])
  bannerOwner = user.id
  bannerVersion = Number.isSafeInteger(version.data) ? version.data : null
  PAGE_USERNAME = me.username || ''
  document.getElementById('shop-settings-body').innerHTML = mgrRenderSettingsPanel(user, me)
  const sellerRooms = rooms.filter((r) => r.seller === user.id)
  const actions = sellerRooms.filter(roomStages)
  const unread = sellerRooms.filter((r) => r.unread > 0).length
  const empty = !listings.length && !legacy.length && !actions.length && !unread
  marketRoot.classList.toggle('zero', empty)
  const trades = new Map(legacy.map((t) => [t.listingId, t]))
  const users = await lookupRows(
    'User',
    'id,nickname',
    legacy.map((t) => t.buyerId),
  )
  const notifications = actions.map((r) =>
    sellerNotice(
      r.stage === 'sent' && r.checked_at
        ? '구매자에게 계정을 전달해 주세요'
        : titleForRoom(r) + ' · ' + (r.nickname || '구매자'),
      [r.title, formatPrice(r.amount ?? r.price ?? 0), r.number ? '#' + r.number : '']
        .filter(Boolean)
        .join(' · '),
      linkButton(chatLink(r), '채팅 열기' + marketIcon('right'), 'minor'),
    ),
  )
  for (const l of listings) {
    mgrBumpedAt[l.id] = l.bumpedAt || l.createdAt
    const trade = trades.get(l.id)
    // Preserve the previous display correction for stale legacy rows. Never write on page load.
    if (!l.chatLocked && !trade && tradeStatus(l) === 'trading')
      l.status = l.status === 'seller_confirmed' ? 'sold' : 'active'
    const desc = [l.game?.nameKo, formatPrice(l.price)].join(' · ')
    if (l.status === 'sold' && l.autoCompletedAt) {
      notifications.push(
        sellerNotice(
          '거래 시작 7일 후 자동 완료됐어요',
          desc + ' · ' + timeAgo(l.autoCompletedAt),
          taskButton('revert', '판매 중으로 전환', 'minor') + taskButton('ack', '완료가 맞아요', 'minor'),
          l.id,
        ),
      )
    }
    if (trade?.status === 'active') {
      notifications.push(
        sellerNotice(
          '계정 전달 후 완료를 눌러 주세요',
          desc + ' · ' + (users.get(trade.buyerId)?.nickname || '구매자') + ' · ' + timeAgo(trade.createdAt),
          taskButton('confirm', '계정 전달 완료', 'minor'),
          l.id,
        ),
      )
    }
  }
  const tools =
    '<details id="management"><summary>판매 내역 · 일괄 관리</summary><section id="seller-tools" class="seller-box" hidden></section></details>'
  dashboard.innerHTML =
    studioLayout(me, unread, notifications, empty, tools + priceGuide() + filtersMarkup(listings)) +
    '<dialog id="item-menu"><h3>판매글 관리</h3><div></div><form method="dialog"><button class="primary">닫기</button></form></dialog>'
  const panel = marketEl('#management')
  const ready = mountSellerTools(listings).catch((err) => {
    console.error(err)
    const el = marketEl('#seller-tools')
    el.hidden = false
    el.textContent = '판매 및 관리 정보를 불러오지 못했어요.'
  })
  const data = await ready
  inventoryMap = data?.inventory || {}
  renderAnalysis(data?.sales, days.data, listings)
  mountFilters(listings, sellerCard)
  if (listings.some(priceEligible)) loadPrices(listings)
  const menu = marketEl('#item-menu')
  dashboard.onclick = async (e) => {
    const btn = e.target.closest('[data-job-name]')
    if (!btn) return
    const id = btn.closest('[data-id]')?.dataset.id
    switch (btn.dataset.jobName) {
      case 'desk':
        window.scrollTo({ top: 0, behavior: 'smooth' })
        break
      case 'inventory':
        marketEl('.ledger').scrollIntoView({ behavior: 'smooth' })
        break
      case 'banner':
        openBanner()
        break
      case 'register':
        location.assign('/trade/register/')
        break
      case 'address':
        mgrOpenSettings(true)
        break
      case 'copy':
        if (!PAGE_USERNAME) mgrOpenSettings(true)
        else await mgrCopyShopLink()
        break
      case 'cost':
        await editCost(id, inventoryMap[id]?.cost, false)
        break
      case 'settings':
        mgrOpenSettings()
        break
      case 'bump':
        mgrBump(id)
        break
      case 'confirm':
        mgrSellerConfirm(trades.get(id).id, id)
        break
      case 'ack':
        mgrAckAutoComplete(id)
        break
      case 'revert':
        mgrRevertAutoComplete(id)
        break
      case 'more':
        menu.dataset.id = id
        menu.querySelector('div').innerHTML =
          linkButton(marketURL('/trade/register/?copy=', id), '복제 등록', 'minor') +
          linkButton(saleChat(id), '판매 채팅', 'minor') +
          taskButton('manage', '비공개 메모 · 재고 관리', 'minor') +
          taskButton('delete', '판매글 삭제', 'minor danger')
        menu.showModal()
        break
      case 'delete':
        menu.close()
        mgrDeleteListing(id)
        break
      case 'history':
      case 'manage': {
        menu.close()
        panel.open = true
        await ready
        const inventory = btn.dataset.jobName === 'manage'
        const details = marketEl(inventory ? '#inventory-panel' : '#seller-tools details')
        if (details) {
          details.open = true
          if (inventory) {
            marketEl('#inventory-filter').value = ''
            marketEl('#inventory-search').value = ''
            marketEl('#inventory-search').oninput()
          }
        }
        const record =
          details && [...details.querySelectorAll('article')].find((a) => a.dataset.listing === id)
        const target = record || details || panel
        target.scrollIntoView({ block: 'center' })
        target.tabIndex = -1
        target.focus({ preventScroll: true })
        break
      }
    }
  }
}

async function mgrBuyerConfirm(tradeId, listingId, sellerId, buyerId) {
  if (
    !confirm('계정을 정상적으로 수령하셨나요?\n확인하면 거래가 완료돼요. (후기는 나중에도 작성할 수 있어요)')
  )
    return
  try {
    const now = new Date().toISOString()

    // 동일 buyer-seller 쌍 이전 완료 거래 수 확인 (어뷰징 방지)
    const prevCompleted = await checkedData(
      db
        .from('Trade')
        .select('id')
        .eq('buyerId', buyerId)
        .eq('sellerId', sellerId)
        .eq('status', 'completed')
        .limit(1),
    )
    const isFirstTime = !prevCompleted || prevCompleted.length === 0

    await checkedData(
      db
        .from('Trade')
        .update({ status: 'completed', completedAt: now })
        .eq('id', tradeId)
        .eq('buyerId', buyerId)
        .eq('status', 'seller_confirmed')
        .select('id')
        .single(),
    )
    await checkedData(db.from('Listing').update({ status: 'sold' }).eq('id', listingId).select('id').single())

    if (isFirstTime) {
      const { data: seller } = await db.from('User').select('tradeCount').eq('id', sellerId).single()
      await db
        .from('User')
        .update({ tradeCount: (seller?.tradeCount ?? 0) + 1 })
        .eq('id', sellerId)
    }

    alert('거래가 완료됐어요! 감사합니다 😊')
    location.reload()
  } catch (e) {
    console.error(e)
    alert('오류가 발생했어요: ' + e.message)
  }
}

function orderRow(item) {
  const { trade, room, status } = item
  let actions = ''
  if (status === 'active' && trade?.status === 'seller_confirmed' && trade.listingId) {
    actions = taskButton('receive', '수령 확인', 'minor')
  } else if (room) {
    actions = linkButton(
      chatLink(room),
      (room.stage === 'delivered' ? '수령 확인' : '거래 채팅') + marketIcon('right'),
      'minor',
    )
  }
  if (trade && item.id && status === 'completed' && !item.reviewed)
    actions += linkButton(tradeLink(trade), '후기 작성', 'minor')
  if (!actions && item.id)
    actions = linkButton(listingURL(item.id), '거래 상세' + marketIcon('right'), 'minor neutral')
  const label =
    room && status === 'active'
      ? titleForRoom(room)
      : trade?.status === 'seller_confirmed'
        ? '수령 확인 대기'
        : codes[status]
  return (
    '<article class="order" data-trade="' +
    safeMarket(trade?.id) +
    '">' +
    listingArt(item) +
    '<div class="copy">' +
    (item.game ? listingInfo(item, false) : '') +
    '<strong>' +
    (item.id
      ? '<a href="' + listingURL(item.id) + '">' + safeMarket(listingTitle(item)) + '</a>'
      : safeMarket(item.title || '판매글 정보 없음')) +
    '</strong>' +
    '<div class="muted">' +
    safeMarket(item.seller) +
    ' · ' +
    timeAgo(item.date) +
    '</div></div><div class="value">' +
    statusPill(status, label) +
    '<b>' +
    (item.amount == null ? '금액 미기록' : formatPrice(item.amount)) +
    '</b></div><div class="order-actions">' +
    actions +
    '</div></article>'
  )
}
async function loadPurchases(user, rooms) {
  const [trades, reviews] = await Promise.all([
    marketRows(() =>
      db
        .from('Trade')
        .select(
          'id,status,listingId,sellerId,dealPrice,createdAt,completedAt,listing:Listing(' +
            marketFields +
            ')',
        )
        .eq('buyerId', user.id)
        .order('createdAt', { ascending: false }),
    ),
    checkedData(db.from('Review').select('listingId').eq('reviewerId', user.id)),
  ])
  const reviewed = new Set(reviews.map((r) => r.listingId))
  const buyerRooms = rooms.filter((r) => r.buyer === user.id && r.stage !== 'chat')
  const tradeIds = new Set(trades.map((t) => t.id))
  const missing = buyerRooms.filter((r) => !r.trade_id || !tradeIds.has(r.trade_id))
  const [details, users] = await Promise.all([
    lookupRows(
      'Listing',
      marketFields,
      missing.map((r) => r.listing),
    ),
    lookupRows(
      'User',
      'id,nickname',
      trades.map((t) => t.sellerId),
    ),
  ])
  const linked = new Map(buyerRooms.filter((r) => r.trade_id).map((r) => [r.trade_id, r]))
  const items = trades.map((t) => {
    const room = linked.get(t.id)
    return {
      ...t.listing,
      trade: t,
      room,
      title: room?.title,
      amount: t.dealPrice ?? t.listing?.price ?? room?.amount,
      date: t.completedAt || t.createdAt,
      seller: users.get(t.sellerId)?.nickname || room?.nickname || '판매자',
      status: ['active', 'seller_confirmed'].includes(t.status) ? 'active' : t.status,
      reviewed: reviewed.has(t.listingId),
    }
  })
  for (const r of missing) {
    items.push({
      ...details.get(r.listing),
      room: r,
      title: r.title,
      date: r.changed || r.stamp || r.opened,
      amount: r.amount ?? r.price,
      seller: r.nickname || '판매자',
      status: r.stage === 'cancelled' ? 'cancelled' : r.stage === 'done' ? 'completed' : 'active',
    })
  }
  items.sort(
    (a, b) =>
      Number(b.status === 'active') - Number(a.status === 'active') || parseTs(b.date) - parseTs(a.date),
  )
  dashboard.innerHTML =
    '<section class="buyer"><div><h1>내 구매 내역</h1><p class="sub">구매한 계정과 진행 중인 거래를 확인하세요.</p></div>' +
    linkButton('/chat/?filter=buy', '구매 채팅', 'headbtn second', 'chat') +
    '</section>' +
    (items.length
      ? filtersMarkup(items)
      : '<section class="noitems paper"><i class="tool"></i><h2>아직 구매 내역이 없어요</h2><div class="actions">' +
        linkButton('/', '판매글 둘러보기', 'primary') +
        '</div></section>')
  if (!items.length) return
  mountFilters(items, orderRow)
  dashboard.onclick = (e) => {
    if (!e.target.closest('[data-job-name=receive]')) return
    const trade = trades.find((t) => t.id === e.target.closest('[data-trade]').dataset.trade)
    if (trade?.status === 'seller_confirmed')
      mgrBuyerConfirm(trade.id, trade.listingId, trade.sellerId, user.id)
  }
}
async function loadDashboard() {
  try {
    const user = await requireAuth()
    if (!user) return
    const { data, error } = await db.rpc('rl_inbox')
    await (buying ? loadPurchases : loadSeller)(user, data || [])
    if (error)
      dashboard.insertAdjacentHTML(
        'afterbegin',
        '<p class="sub">채팅 거래를 불러오지 못했어요. <a href="/chat/">채팅에서 확인하기</a></p>',
      )
  } catch (error) {
    console.error(error)
    dashboard.innerHTML =
      '<div class="empty paper">정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.<button onclick="location.reload()">새로고침</button><a href="/contact/">문의하기</a></div>'
  }
}
loadAndRenderGameUI(null)
loadDashboard()
