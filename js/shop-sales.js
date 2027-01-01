// Authenticated seller center only. The RPCs scope data to the signed-in seller.
function sellerDate(time) {
  if (!time) return ''
  const ms = parseTs(time)
  return Number.isFinite(ms) ? new Date(ms + 9 * 3600000).toISOString().slice(0, 19).replace('T', ' ') : ''
}
function salesCSVFile(sales) {
  const rows = [
    ['거래번호', '관리번호', '게임', '서버', '완료시각 (한국)', '실거래가 (원)', '매입가 (원)', '차익 (원)'],
  ]
  for (const s of sales)
    rows.push([
      s.id,
      s.number,
      s.game,
      s.server,
      sellerDate(s.time),
      s.amount,
      s.cost,
      s.amount != null && s.cost != null ? s.amount - s.cost : null,
    ])
  const cell = (value) => {
    let text = String(value ?? '')
    if (/^\s*[=+@-]/.test(text)) text = "'" + text
    return '"' + text.replaceAll('"', '""') + '"'
  }
  return '\ufeff' + rows.map((row) => row.map(cell).join(',')).join('\r\n')
}
async function mountSellerTools(listings) {
  const root = document.getElementById('seller-tools')
  const [info, history] = await Promise.all([db.rpc('rl_inventory'), db.rpc('rl_sales')])
  root.hidden = false
  if (info.error || history.error || !Array.isArray(history.data)) {
    root.textContent = '판매 관리 정보를 불러오지 못했어요. 새로고침해 주세요.'
    return
  }
  const inventory = info.data || {},
    sales = history.data,
    esc = mgrEscapeHtml
  root.dataset.sales = String(sales.length)
  const today = sellerDate(Date.now()).slice(0, 10)
  const total = (prefix) =>
    sales.reduce((sum, s) => sum + (sellerDate(s.time).startsWith(prefix) ? Number(s.amount || 0) : 0), 0)
  const unknown = sales.filter((s) => s.amount == null).length
  const labels = {
    active: '판매중',
    paused: '중지',
    trading: '거래중',
    seller_confirmed: '인수 대기',
    sold: '판매완료',
  }
  root.innerHTML = `
    <div class="seller-totals"><div>오늘 판매액<strong>${formatPrice(total(today))}</strong></div>
    <div>이번 달 판매<strong>${formatPrice(total(today.slice(0, 7)))}</strong></div></div>
    <details><summary>판매 내역 · ${sales.length}건</summary>
      <p>한국 시간 기준 · 거래 완료 금액 합계${unknown ? ' · 거래가 미기록 ' + unknown + '건 제외' : ''}</p>
      <button id="sales-download">전체 내역 CSV 저장</button>
      <div class="sales-list">${
        sales
          .map(
            (
              s,
              i,
            ) => `<article data-listing="${esc(s.listing)}"><b>${s.number ? '#' + esc(s.number) : '이전 거래'} ${esc(s.game)} ${esc(s.server)}</b>
        <span>${s.amount == null ? '금액 미기록' : formatPrice(s.amount)}</span><small>${sellerDate(s.time)}</small><button data-sale-cost="${i}">매입가 ${s.cost == null ? '입력' : formatPrice(s.cost)}</button></article>`,
          )
          .join('') || '<p>완료된 거래가 없어요.</p>'
      }</div>
    </details>
    <details id="inventory-panel"><summary>판매글 관리 · 검색 및 일괄 작업</summary>
      <input type="search" aria-label="판매글 검색" placeholder="관리번호, 게임, 서버, 캐릭터, 메모" id="inventory-search">
      <select aria-label="판매 상태" id="inventory-filter"><option value="">전체 상태</option>${Object.entries(
        labels,
      )
        .map(([key, text]) => `<option value="${key}">${text}</option>`)
        .join('')}</select>
      <label><input type="checkbox" id="inventory-all"> 검색 결과 선택</label> <span id="inventory-count"></span>
      <div class="seller-row"><button data-job="price">가격 변경</button><button data-job="bump">끌올</button>
        <button data-job="pause">판매 중지</button><button data-job="resume">판매 재개</button></div>
      <p>선택은 최대 200개 · 끌올은 5분 간격 · 거래 중인 글은 변경할 수 없어요.</p>
      <div id="inventory-rows" class="sales-list"></div>
    </details>`
  const get = (id) => root.querySelector('#' + id)
  root.querySelectorAll('[data-sale-cost]').forEach(
    (btn) =>
      (btn.onclick = () => {
        const sale = sales[btn.dataset.saleCost]
        editCost(sale.id, sale.cost, true)
      }),
  )
  get('sales-download').onclick = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([salesCSVFile(sales)], { type: 'text/csv;charset=utf-8' }))
    a.download = '리세리스트-판매내역-' + today + '.csv'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  const list = get('inventory-rows'),
    all = get('inventory-all')
  function render() {
    const q = get('inventory-search').value.toLowerCase().trim(),
      state = get('inventory-filter').value
    all.checked = false
    list.innerHTML =
      listings
        .map((l, i) => {
          const meta = inventory[l.id] || {},
            st = l.status
          const title = [
            l.game?.nameKo,
            l.server?.nameKo,
            ...(l.characters || []).map((c) => c.character?.nameKo),
          ]
            .filter(Boolean)
            .join(' · ')
          if (
            (state && state !== st) ||
            !('#' + meta.number + ' ' + title + ' ' + (meta.note || '')).toLowerCase().includes(q)
          )
            return ''
          const disabled = l.chatLocked || !['active', 'paused'].includes(l.status)
          return `<article data-listing="${esc(l.id)}">
        <label><input type="checkbox" value="${i}" ${disabled ? 'disabled' : ''}> #${esc(meta.number)} · ${esc(labels[st] || st)}</label>
        <b>${formatPrice(l.price)} · 재고 ${l.stock ?? 1}</b>
        <a href="/listing/?id=${encodeURIComponent(l.id)}">${esc(title)} ↗</a>
        <small>${esc(meta.note || '메모 없음')}</small>
        <div class="seller-row"><button data-edit="${i}">비공개 메모</button>
          <a class="seller-link" href="/trade/register/?copy=${encodeURIComponent(l.id)}">복제 등록</a>
          <a class="seller-link" href="/chat/?sales=${encodeURIComponent(l.id)}">판매 채팅</a>
        </div></article>`
        })
        .join('') || '<p>검색 결과가 없어요.</p>'
    count()
  }
  function checked() {
    return [...list.querySelectorAll('input:checked')].map((x) => listings[x.value].id)
  }
  function count() {
    const n = checked().length,
      max = list.querySelectorAll('input:enabled').length
    get('inventory-count').textContent = n + '개 선택'
    all.checked = n > 0 && n === max
    all.indeterminate = n > 0 && n < max
  }
  all.onchange = () => {
    list.querySelectorAll('input:enabled').forEach((box, i) => (box.checked = all.checked && i < 200))
    count()
  }
  list.onchange = count
  get('inventory-search').oninput = get('inventory-filter').onchange = render
  let pending = false
  root.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-job],button[data-edit]')
    if (!btn || pending) return
    const action = btn.dataset.job || 'note',
      item = listings[btn.dataset.edit]
    const ids = item ? [item.id] : checked()
    if (!ids.length || ids.length > 200) return alert('판매글을 1~200개 선택하세요.')
    let value = ''
    if (item) {
      value = prompt(
        '판매자 전용 메모 (200자) · 비밀번호, 계좌, 개인정보 입력 금지',
        inventory[item.id]?.note || '',
      )
      if (value == null) return
      if (value.length > 200) return alert('메모는 200자 이내로 작성하세요.')
    } else {
      if (action === 'price') {
        value = prompt('선택한 판매글에 적용할 새 가격 (원)')
        if (value == null) return
        if (!/^[1-9]\d{0,8}$/.test(value)) return alert('가격은 1~999,999,999원 정수로 입력하세요.')
      }
      const warning = ['price', 'pause'].includes(action) ? ' 진행 중인 가격 제안이 종료될 수 있어요.' : ''
      if (
        !confirm(
          ids.length +
            '개 글에 ' +
            btn.textContent +
            (value ? ' (' + formatPrice(Number(value)) + ')' : '') +
            ' 작업을 적용할까요?' +
            warning,
        )
      )
        return
    }
    pending = true
    btn.disabled = true
    try {
      const { data, error } = await db.rpc('rl_manage', { p_ids: ids, p_action: action, p_value: value })
      if (error || data !== ids.length) throw error || Error('적용 결과를 확인하세요.')
      if (item) {
        if (inventory[item.id]) inventory[item.id].note = value.trim()
        render()
      } else location.reload()
    } catch (err) {
      alert(err.message || '연결을 확인하세요.')
    } finally {
      pending = false
      btn.disabled = false
    }
  })
  render()
  return { inventory, sales }
}
