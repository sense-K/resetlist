'use strict'
Object.assign(listingIcons, {
  dash: 'M3 3h7v9H3zM14 3h7v5h-7zM3 16h7v5H3zM14 12h7v9h-7z',
  box: 'M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5',
  chart: 'M3 3v18h18M8 16v-4m5 4V6m5 10V9',
  palette: 'M20 14c3-2 1-11-8-11a9 9 0 0 0 0 18c3 0 0-4 2-6 1-1 4 0 6-1M7 11h.3M10 7.5h.3M15 7.5h.3M17 11h.3',
  wallet: 'M4 6h15a2 2 0 0 1 2 2v11a1 1 0 0 1-1 1H5a2 2 0 0 1-2-2V6q0-2 2-2l12-2v4M21 11h-5a2 2 0 0 0 0 4h5',
  rise: 'm3 17 6-6 4 4 8-9m-6 0h6v6',
  eye: 'M2 12Q12-4 22 12Q12 28 2 12M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  link: 'M9 14l6-6m-4-2 2-2a5 5 0 0 1 7 7l-3 3m-4 4-2 2a5 5 0 0 1-7-7l3-3',
  copy: 'M9 9h12v12H9zM5 15H3V3h12v2',
  check: 'M4 12l5 5L20 6',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 6v6l4 2',
  list: 'M3 5h.1M3 12h.1M3 19h.1M8 5h13M8 12h13M8 19h13',
  share: 'M12 15V3M7 8l5-5 5 5M5 11H3v10h18V11h-2',
  pin: 'M8 3h8M9 3l-1 7-3 3v1h14v-1l-3-3-1-7M12 14v7',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  badge: 'M12 2l3 2 4 1 1 4 2 3-2 3-1 4-4 1-3 2-3-2-4-1-1-4-2-3 2-3 1-4 4-1zM8 12l3 3 5-6',
})
// Only loaded by the signed-in seller page. Public shops use storefront.js.
let bannerOwner,
  bannerVersion,
  inventoryMap = {},
  listView = true
const shopPath = () => marketURL('/shop/', PAGE_USERNAME)
const studioButton = (key, label, icon = '', cls = '') =>
  taskButton(key, (icon ? marketIcon(icon) : '') + label, cls)
const studioTile = (name, color = '') => '<i class="tile ' + color + '">' + marketIcon(name) + '</i>'
const bannerSrc = () =>
  bannerVersion
    ? SUPABASE_URL +
      '/storage/v1/object/public/rl-banners/' +
      encodeURIComponent(bannerOwner) +
      '/banner.webp?v=' +
      bannerVersion
    : '/img/guild/moon.webp'

function openBanner() {
  const dialog = marketEl('#banner')
  dialog.innerHTML = `<div class="cap"><h3>공개 상점 배너</h3><button aria-label="닫기" id="cancel-banner">${marketIcon('close')}</button></div>
 <p>구매자가 상점 상단에서 보는 이미지예요. 공개해도 되는 이미지만 사용하세요.</p>
 <div class="banner-preview"><img alt="PC 미리보기"><b></b></div>
 <div class="banner-preview phone"><img alt="모바일 미리보기"><b></b></div>
 <p>권장 1800 × 600px · JPG, PNG, WebP · 최대 10MB<br>작은 화면에서는 양옆이 잘릴 수 있어요.</p>
 <label class="choose-banner">이미지 선택<input id="upload" type="file" accept="image/jpeg,image/png,image/webp" aria-label="배너 이미지 선택"></label><span id="file-name"></span>
 <p role="status"></p><div class="acts"><button id="reset-banner" class="pale">기본 이미지로</button><button id="save-banner" class="primary" disabled>배너 저장</button></div>`
  const file = marketEl('#upload'),
    save = marketEl('#save-banner'),
    reset = marketEl('#reset-banner'),
    msg = dialog.querySelector('[role=status]')
  let blob,
    preview,
    busy = false,
    revision = 0
  const release = () => {
    if (preview) URL.revokeObjectURL(preview)
  }
  const fileName = marketEl('#file-name')
  const display = (url) => dialog.querySelectorAll('.banner-preview img').forEach((i) => (i.src = url))
  dialog.querySelectorAll('b').forEach((el) => (el.textContent = marketEl('.profile strong').textContent))
  display(bannerSrc())
  marketEl('#cancel-banner').onclick = () => dialog.close()
  dialog.oncancel = (e) => {
    if (busy) e.preventDefault()
  }
  dialog.onclose = () => {
    revision++
    release()
  }
  reset.onclick = () => {
    revision++
    release()
    blob = null
    file.value = ''
    fileName.textContent = ''
    display('/img/guild/moon.webp')
    save.disabled = !bannerVersion
    msg.textContent = bannerVersion ? '저장하면 업로드한 배너가 삭제돼요.' : '기본 이미지예요.'
  }
  file.onchange = async () => {
    const current = ++revision,
      f = file.files[0]
    save.disabled = true
    msg.textContent = ''
    fileName.textContent = f?.name || ''
    if (!f) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(f.type) || f.size > 10485760) {
      msg.textContent = '10MB 이하의 JPG, PNG, WebP 파일을 선택해 주세요.'
      return
    }
    try {
      msg.textContent = '이미지 확인 중…'
      const image = await createImageBitmap(f)
      try {
        if (image.width * image.height > 50000000) throw Error()
        const ratio = Math.min(1, 2400 / image.width, 1600 / image.height)
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(image.width * ratio))
        canvas.height = Math.max(1, Math.round(image.height * ratio))
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
        let result
        for (const q of [0.92, 0.8, 0.65]) {
          result = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', q))
          if (result?.type === 'image/webp' && result.size <= 2097152) break
          result = null
        }
        if (current !== revision) return
        if (!result) throw Error()
        release()
        blob = result
        preview = URL.createObjectURL(blob)
        display(preview)
        save.disabled = false
        msg.textContent = '미리보기를 확인한 뒤 저장해 주세요.'
      } finally {
        image.close()
      }
    } catch {
      if (current === revision) msg.textContent = '이미지를 처리할 수 없어요. 다른 사진을 선택해 주세요.'
    }
  }
  save.onclick = async () => {
    if (busy) return
    busy = true
    dialog.querySelectorAll('button,input').forEach((b) => (b.disabled = true))
    msg.textContent = '저장 중…'
    try {
      const bucket = db.storage.from('rl-banners'),
        path = bannerOwner + '/banner.webp'
      const { error } = blob
        ? await bucket.upload(path, blob, { upsert: true, contentType: 'image/webp', cacheControl: '60' })
        : await bucket.remove([path])
      if (error) throw error
      bannerVersion = blob ? Date.now() : null
      const step = marketEl('.tasks [data-job-name=banner]')
      if (step) markShopStep(step, !!blob)
      dialog.close()
      showShopMgrToast('공개 상점 배너를 저장했어요.')
    } catch {
      msg.textContent = '저장하지 못했어요. 연결과 로그인 상태를 확인한 뒤 다시 시도해 주세요.'
    } finally {
      busy = false
      dialog.querySelectorAll('button,input').forEach((b) => (b.disabled = false))
    }
  }
  dialog.showModal()
}

function markShopStep(step, complete) {
  step.classList.toggle('done', complete)
  step.querySelector('.circle').innerHTML = complete ? marketIcon('check') : ''
  const count = marketRoot.querySelectorAll('.tasks .done').length
  marketEl('.tasks .cap b').textContent = count + ' / 4'
  marketEl('.track i').style.width = count * 25 + '%'
}
function studioLayout(me, unread, notices, empty, body) {
  const name = safeMarket(me.nickname || me.username || '내 상점')
  const button = studioButton
  const chat = linkButton(
    '/chat/?filter=sell',
    '판매 채팅' + (unread ? '<i>' + unread + '</i>' : ''),
    '',
    'chat',
  )
  const register = linkButton('/trade/register/', '판매글 등록', 'primary', 'plus')
  const bulk = linkButton('/trade/bulk/', '일괄 등록', 'pale', 'layers')
  const heading = empty
    ? '나만의 상점을 <em>시작해 볼까요?</em>'
    : notices.length
      ? '오늘 확인할 거래가 <em>' + notices.length + '건 있어요</em>'
      : '오늘도 <em>판매를 시작해 볼까요?</em>'
  const steps = [
    ['address', PAGE_USERNAME ? '상점 주소 설정' : '상점 주소 만들기', !!PAGE_USERNAME],
    ['banner', '상점 배너 꾸미기', !!bannerVersion],
    ['register', '첫 판매글 등록하기', false],
    ['copy', '내 상점 주소 복사하기', false],
  ]
  const progress = steps.filter((s) => s[2]).length
  const todo = empty
    ? `<div class="cap"><h3>내 상점 준비하기</h3><b>${progress} / 4</b></div><div class="track"><i style="width:${progress * 25}%"></i></div>` +
      steps
        .map(([k, t, done]) =>
          button(
            k,
            '<span class="circle">' +
              (done ? marketIcon('check') : '') +
              '</span>' +
              t +
              (done ? '' : marketIcon('right')),
            '',
            'task ' + (done ? 'done' : ''),
          ),
        )
        .join('')
    : '<div class="cap"><h3>지금 할 일</h3>' +
      chat +
      '</div><div class="todo">' +
      (notices.join('') ||
        '<p>처리할 거래가 없어요.</p>' + button('copy', '상점 주소 복사', 'copy', 'pale')) +
      '</div>'
  return `<div class="area">
 <aside><div class="boxed sidebox"><div class="profile"><i class="tool shop"></i><strong class="shop-name">${name}</strong></div>
 <div class="side">${button('desk', '대시보드', 'dash', 'on')}${button('inventory', '판매 계정 관리', 'box')}${chat}${button('history', '판매 분석', 'chart')}<hr>
 ${button('banner', '상점 꾸미기', 'palette')}${button('settings', '상점 설정', 'settings')}</div></div>
 <section class="boxed address" aria-label="내 공개상점 주소">
   <div class="address-title">${marketIcon('link')}내 공개상점 주소
    ${PAGE_USERNAME ? '<button class="change-address" data-job-name="address" aria-label="주소 변경" title="주소 변경">' + marketIcon('pen') + '</button>' : ''}
   </div>
   ${
     PAGE_USERNAME
       ? `<p class="address-url">https://resetlist.kr/shop/<wbr>${safeMarket(PAGE_USERNAME)}</p>
    <p class="share-help">내가 판매 중인 계정들을 다른 사람에게 전달해 주세요.</p>
    <div class="share-actions">
     ${linkButton(shopPath(), '내 공개상점 바로가기 ' + marketIcon('ext'), 'shop-shortcut')}
     ${button('copy', '주소 복사', 'copy', 'pale')}
    </div>`
       : '<p class="share-help">상점 아이디를 설정하면 판매 중인 계정을 링크로 공유할 수 있어요.</p>' +
         button('address', '주소 설정', 'link', 'pale')
   }
 </section></aside>
 <section id="stage"><div class="mast"><div class="tag">${marketIcon('spark')} 판매자 센터</div><h1>${heading}</h1><div class="acts">${register}${bulk}</div></div>
 <div class="metrics"></div><div class="mid"><section class="plot boxed"></section><section class="tasks boxed">${todo}</section></div>
 <section class="boxed ledger"><div class="cap"><h3>판매 계정 관리</h3>${button('view', '카드형', 'grid', 'pale')}</div>${body}</section>
 </section></div><dialog id="banner"></dialog>`
}

function renderAnalysis(sales, days, listings) {
  const today = sellerDate(Date.now()).slice(0, 10)
  const monthly = sales?.filter((s) => sellerDate(s.time).startsWith(today.slice(0, 7))) || []
  const paid = monthly.filter((s) => s.amount != null),
    priced = paid.filter((s) => s.cost != null)
  const gross = paid.reduce((n, s) => n + Number(s.amount), 0)
  const margin = priced.reduce((n, s) => n + Number(s.amount) - s.cost, 0)
  const count = listings.reduce((n, l) => n + (l.status === 'active' ? Number(l.stock ?? 1) : 0), 0)
  const kpis = [
    [
      'wallet',
      '이번 달 판매',
      sales ? gross : null,
      '원',
      '',
      monthly.length > paid.length ? '판매가 미기록 ' + (monthly.length - paid.length) + '건 제외' : '',
    ],
    [
      'rise',
      '이번 달 매매 차익',
      sales && (!paid.length || priced.length) ? margin : null,
      '원',
      'mint',
      paid.length > priced.length ? '매입가 미기록 ' + (paid.length - priced.length) + '건 제외' : '',
    ],
    ['eye', '오늘 방문자', days ? Number(days[today] || 0) : null, '명', 'lilac', ''],
    ['box', '판매 중인 계정', count, '개', 'mango', ''],
  ]
  marketEl('.metrics').innerHTML = kpis
    .map(
      ([ic, t, num, u, c, note]) =>
        `<div class="meter boxed"><div class="kpi">${studioTile(ic, c)}${t}</div><div class="num">${num == null ? '—' : num.toLocaleString('ko-KR') + '<small>' + u + '</small>'}</div>${note ? '<small>' + note + '</small>' : ''}</div>`,
    )
    .join('')
  const plot = marketEl('.plot')
  let period = 7,
    visits = false
  const totals = {}
  for (const s of sales || []) {
    const key = sellerDate(s.time).slice(0, 10)
    totals[key] = (totals[key] || 0) + Number(s.amount || 0)
  }
  function draw() {
    const values = visits ? days : sales && totals
    const dates = Array.from({ length: period }, (_, i) =>
      sellerDate(Date.now() - (period - i - 1) * 86400000).slice(0, 10),
    )
    const series = dates.map((d) => Number(values?.[d] || 0))
    const peak = Math.max(...series)
    const step = peak ? Math.ceil(peak / 3) : visits ? 100 : 150000
    const ticks = [3, 2, 1, 0].map((i) => i * step)
    const points = series.map((y, i) => [(500 * i) / (series.length - 1), 128 - (128 * y) / (3 * step)])
    const d = points.reduce((s, [x, y], i) => {
      if (!i) return 'M0 ' + y
      const [a, b] = points[i - 1],
        m = (x + a) / 2
      return s + ' C' + m + ' ' + b + ' ' + m + ' ' + y + ' ' + x + ' ' + y
    }, '')
    const unit = visits ? '명' : '원'
    const graph = peak
      ? `<defs><linearGradient id="fade" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#607dff" stop-opacity=".35"/><stop offset="1" stop-color="#8dcbff" stop-opacity=".03"/></linearGradient></defs>
   <path d="${d} V128 H0Z" fill="url(#fade)"/><path d="${d}" fill="none" stroke="#3858ff" stroke-width="3" vector-effect="non-scaling-stroke"/>` +
        points
          .map(
            ([x, y], i) =>
              `<circle cx="${x}" cy="${y}" r="${period === 7 ? 4 : 2}" stroke="#3452ff" stroke-width="2.5" fill="white"><title>${dates[i]} · ${series[i].toLocaleString('ko-KR') + unit}</title></circle>`,
          )
          .join('')
      : ''
    const fmt = new Intl.NumberFormat('ko-KR', { notation: 'compact', maximumFractionDigits: 1 })
    const emptyText = !values
      ? '통계를 불러올 수 없어요.'
      : visits
        ? '이 기간에 상점 방문이 없어요.'
        : '이 기간에 기록된 판매 금액이 없어요.'
    plot.innerHTML = `<div class="cap"><div class="chartTab"><button class="${visits ? '' : 'on'}">판매 추이</button><i></i><button class="${visits ? 'on' : ''}">상점 방문자</button></div>
   <button class="period">최근 ${period}일 ${marketIcon('down')}</button></div>
   <div class="graph"><div class="ticks">${ticks.map((y) => '<span>' + fmt.format(y) + (visits || !y ? unit : '') + '</span>').join('')}</div>
   <div class="svgbox"><svg viewBox="0 0 500 128" preserveAspectRatio="none">${[0, 42.66, 85.33, 128].map((y) => '<path d="M0 ' + y + 'H500" stroke="#dce5f6" stroke-dasharray="5 4" stroke-width="1"/>').join('') + graph}</svg>
   <div class="dates">${dates
     .filter((d, i) => period === 7 || i === 0 || i % 5 === 4)
     .map((d) => '<span>' + (d === today ? '오늘' : d.slice(5).replace('-', '/')) + '</span>')
     .join('')}</div>
   ${!peak ? '<div class="nodata"><i class="tool"></i><span>' + emptyText + '</span></div>' : ''}</div></div>
   ${visits ? '<small>브라우저별 하루 한 번 집계한 추정치예요.</small>' : ''}`
    plot.querySelectorAll('.chartTab button').forEach(
      (b, i) =>
        (b.onclick = () => {
          visits = !!i
          draw()
        }),
    )
    plot.querySelector('.period').onclick = () => {
      period = period === 7 ? 30 : 7
      draw()
    }
  }
  draw()
}

async function editCost(id, old, completed) {
  const text = prompt(
    completed ? '이 거래의 매입가 (원)' : '계정 1개당 매입가 (원) · 비워두면 미기록으로 저장돼요.',
    old ?? '',
  )
  if (text === null) return
  const raw = text.trim().replaceAll(',', '')
  if (!/^\d{1,9}$/.test(raw) && (raw !== '' || completed)) return alert('0~999,999,999원 사이로 입력하세요.')
  const amount = raw ? Number(raw) : null
  try {
    const { data, error } = await (completed
      ? db.rpc('rl_sale_cost', { p_trade: id, p_cost: amount })
      : db.rpc('rl_set_cost', { p_listing: id, p_cost: amount }))
    if (error || data !== true) throw Error()
    location.reload()
  } catch {
    alert('매입가 저장에 실패했어요. 로그인과 판매글을 확인해 주세요.')
  }
}
function ledgerRow(l, actions) {
  const { number, cost } = inventoryMap[l.id] || {}
  const title = safeMarket(listingTitle(l))
  const costButton = studioButton(
    'cost',
    cost == null ? '매입가 입력' : formatPrice(cost),
    'pen',
    'unit-cost',
  )
  const gain = cost == null ? '—' : formatPrice(l.price - cost)
  return `<article class="post-card entry" data-id="${safeMarket(l.id)}">
 <a class="product" href="${listingURL(l.id)}">${listingArt(l)}<div><b>${safeMarket(l.game?.nameKo)} · ${l.type === 'currency' ? '돌계' : '리세계'}</b>
 <small title="${title}">${number ? '#' + safeMarket(number) + '　' : ''}${title}</small></div></a>
 <div class="amounts"><span><small>매입</small>${costButton}</span><span><small>판매</small>${formatPrice(l.price)}</span><span><small>예상 차익</small>${gain}</span></div>
 <span class="units">재고 ${l.stock ?? 1}개</span>${statusPill(tradeStatus(l))}
 <div class="cardbuttons">${actions}</div>${priceBand(l)}</article>`
}

let sellerPrices
const priceEligible = (l) => l.status === 'active' && l.stock > 0 && l.price > 0 && l.game?.slug
function priceGuide() {
  return `<div class="price-guide">
    <details><summary>유사 매물 비교 기준</summary>
      <p>내 판매글을 제외하고 같은 게임과 계정 유형의 등록가를 비교해요. 서버를 지정했다면 같은 서버만, 보유 캐릭터는 최대 5명까지 모두 포함한 글만 집계해요. 돌계는 재화 종류도 맞춰요.</p>
      <p>판매자 2명 이상, 판매글 5건 이상일 때 중앙값을 표시해요. 실제 거래 금액과 다를 수 있어요. 재화 수량과 육성 상태도 확인해 주세요.</p>
    </details>
    <a href="/trade/price/" target="_blank" rel="noopener">게임별 시세 비교 ${marketIcon('ext')}</a>
  </div>`
}
function priceBand(l) {
  if (!priceEligible(l)) return ''
  const data = sellerPrices?.[l.id]
  const params = new URLSearchParams({ game: l.game.slug, from: 'studio' })
  if (l.serverId) params.set('server', l.serverId)
  for (const id of data?.chars || []) params.append('char', id)
  const url = '/trade/price/?' + params + '#price=' + Number(l.price)
  let result = sellerPrices === undefined ? '집계 중…' : '비교 정보 없음'
  if (sellerPrices === null) result = '집계 실패'
  if (data) {
    result = '표본 부족 · ' + Number(data.n) + '건'
    if (data.median > 0) {
      const gap = ((l.price - data.median) * 100) / data.median
      const pct = Math.abs(gap).toLocaleString('ko-KR', { maximumFractionDigits: 1 })
      const label =
        gap === 0 ? '같음' : (pct === '0' ? '0.1% 미만' : pct + '%') + (gap > 0 ? ' 높음' : ' 낮음')
      result = `중앙값 <b>${formatPrice(Math.round(data.median))}</b> · ${Number(data.n)}건
        <strong class="${gap > 0 ? 'higher' : gap < 0 ? 'lower' : ''}">${label}</strong>`
    }
  }
  return `<div class="price-band"><span>유사 매물</span><span>${result}</span>
    <a href="${safeMarket(url)}" target="_blank" rel="noopener">시세 비교 ${marketIcon('ext')}</a></div>`
}
async function loadPrices(listings) {
  // One request for the entire inventory. A slow comparison never blocks editing or chat.
  try {
    const { data, error } = await db.rpc('rl_seller_prices')
    sellerPrices = error ? null : (data ?? null)
  } catch {
    sellerPrices = null
  }
  const byId = new Map(listings.map((l) => [l.id, l]))
  marketRoot.querySelectorAll('.mine .price-band').forEach((el) => {
    const l = byId.get(el.closest('[data-id]').dataset.id)
    if (l) el.outerHTML = priceBand(l)
  })
}
