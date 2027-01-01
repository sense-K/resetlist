// Character administration shares the admin session with the catalog.
const adminUI = (() => {
  const paths = {
    menu: 'M3 6h18M3 12h18M3 18h18',
    more: 'M4 12h.1M12 12h.1M20 12h.1',
    down: 'm6 9 6 6 6-6',
    right: 'm9 6 6 6-6 6',
    left: 'm15 6-6 6 6 6',
    history: 'M3 11a9 9 0 1 1 2 7M3 4v7h6M12 7v5l3 2',
    plus: 'M12 4v16M4 12h16',
    search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0M16 16l5 5',
    filter: 'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
    star: 'm12 2 3 6.5 7 1-5 5 .95 7-5.95-3.3-6 3.3 1-7-5-5 7-1z',
    edit: 'm4 15 12-12q1-1 2 0l3 3q1 1 0 2L9 20l-6 1zM14 5l5 5',
    close: 'M5 5l14 14M19 5 5 19',
    spark: 'M10 4Q9 12 2 13q7 1 8 9 1-8 8-9-7-1-8-9ZM19 2v6M16 5h6',
    game: 'M9 6h6c4-2 6 2 7 10 0 4-3 4-6 0H8c-3 4-6 4-6 0C3 8 5 4 9 6ZM6 11h4M8 9v4m7-2h.1m2.9-2h.1',
    server:
      'M4 3h16q1 0 1 1v5q0 1-1 1H4q-1 0-1-1V4q0-1 1-1ZM4 14h16q1 0 1 1v5q0 1-1 1H4q-1 0-1-1v-5q0-1 1-1ZM7 6.5h1M7 17.5h1',
    gem: 'M2 9l5-6h10l5 6-10 12ZM2 9h20M9 4 7 9l5 12 5-12-2-5',
    cart: 'M3 7h18l-1 14H4ZM8 9V6a4 4 0 0 1 8 0v3',
    stats: 'M4 20v-8m7 8V4m7 16V9',
    fire: 'M12 2c1 6-7 8-7 13a7 7 0 0 0 14 0c0-3-1-5-2-7l-2 3q1-5-3-9ZM10 20q-1-3 2-6 3 3 2 6',
    leaf: 'M4 19 15 8M5 18Q1 4 21 3Q21 23 5 18Z',
    ice: 'M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7M9 4l3 3 3-3M9 20l3-3 3 3M4 11l3-2-1-4M18 19l-1-4 3-2M4 13l3 2-1 4M18 5l-1 4 3 2',
    bolt: 'M14 2 4 14h7l-1 8 10-13h-7Z',
    physical: 'm4 4 5 1 11 13-2 2L5 9ZM13 20l7-7M4 20l5-5M15 9l4-5 2-1-1 5-3 3',
  }

  const by = (id) => document.getElementById(id)
  const ic = (k) =>
    '<svg aria-hidden="true" viewBox="0 0 24 24"><path ' +
    (k === 'more' ? 'style="stroke-width:3.5"' : '') +
    ' d="' +
    paths[k] +
    '"/></svg>'
  const esc = (v) =>
    String(v ?? '').replace(
      /[&<>"']/g,
      (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    )
  document.querySelectorAll('[data-i]').forEach((el) => (el.outerHTML = ic(el.dataset.i)))
  const normalize = (text) =>
    String(text || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/\s/g, '')
  function validImage(url) {
    if (!url || !/^(https:\/\/|\/(?!\/))/.test(url) || /[\s<>"'`\\]/.test(url)) return false
    try {
      const u = new URL(url, location.origin)
      return !u.username && !u.password
    } catch {
      return false
    }
  }
  const portrait = (url) => (validImage(url) ? esc(url) : '/favicon.svg')
  async function upload(file, prefix = 'character') {
    const {
      data: { session },
    } = await db.auth.getSession()
    if (session?.user?.email !== ADMIN_EMAIL || !session.user.id)
      throw Error('관리자 로그인을 확인해 주세요.')
    const bitmap = await createImageBitmap(file)
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 800 / Math.max(bitmap.width, bitmap.height))
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    const image = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.9))
    if (!image || image.type !== 'image/webp')
      throw Error('이미지를 변환하지 못했어요. 다른 이미지를 선택해 주세요.')
    const store = db.storage.from('listing-images')
    const path = session.user.id + '/' + prefix + '-' + crypto.randomUUID() + '.webp'
    const { error } = await store.upload(path, image, { contentType: image.type })
    if (error) throw Error('이미지를 저장하지 못했어요. 파일과 업로드 권한을 확인해 주세요.')
    return store.getPublicUrl(path).data.publicUrl
  }
  function menu(panel, pane, close) {
    const items = document.querySelectorAll('.admin-nav-item')
    panel(
      '관리자 센터',
      Array.from(
        items,
        (b, i) =>
          `<button class="chooser ${b.classList.contains('active') ? 'active' : ''}" data-section="${i}">${b.innerHTML.replace('id="radar-count"', '')}</button>`,
      ).join(''),
    )
    pane.querySelectorAll('[data-section]').forEach(
      (b, i) =>
        (b.onclick = () => {
          close()
          items[i].click()
        }),
    )
  }
  return { by, ic, esc, normalize, validImage, portrait, upload, menu }
})()

const characters = (() => {
  const { by, ic, esc, normalize, validImage, portrait, upload } = adminUI
  const menu = () => adminUI.menu(panel, pane, close)
  const element = {
    열기: ['fire', '#f36847'],
    자연: ['leaf', '#16ad81'],
    전기: ['bolt', '#9562df'],
    물리: ['physical', '#7786a3'],
    냉기: ['ice', '#3fa6ec'],
  }
  const section = by('section-characters'),
    drawer = by('char-drawer'),
    pane = by('char-pane'),
    footer = drawer.querySelector('.dfoot')
  const rows = by('chars-table-body'),
    query = by('char-query'),
    tier = by('char-tier'),
    state = by('char-state'),
    selector = by('char-game-select')
  const pageSize = 7
  let games = [],
    game = null,
    records = [],
    page = 1,
    revision = 0,
    view = 0,
    writing = false,
    previewUrl,
    toastTimer
  const active = () => section.classList.contains('active')
  const fields = 'id,gameId,nameKo,nameEn,tier,element,weaponType,imageUrl,isActive,kind,sortOrder,updatedAt'
  const tierLabel = () => ({ limbus: '수감자', bluearchive: '학교', umamusume: '분류' })[game.slug] || '등급'
  const jobLabel = () => (['genshin', 'wuwa', 'zzz'].includes(game.slug) ? '무기' : '직업')
  const gameName = () => game.nameKo + (game.isActive ? '' : ' · 비공개')
  function notify(text) {
    const box = by('char-toast')
    box.textContent = text
    box.hidden = false
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => (box.hidden = true), 2700)
  }
  section.addEventListener(
    'error',
    (e) => {
      if (e.target instanceof HTMLImageElement && e.target.getAttribute('src') !== '/favicon.svg') {
        e.target.src = '/favicon.svg'
        e.target.title = '이미지를 불러오지 못했어요'
      }
    },
    true,
  )
  function loading(text) {
    rows.innerHTML = '<div class="empty">' + text + '</div>'
    by('char-pager').replaceChildren()
    by('char-count').textContent = ''
    by('char-add').disabled = true
  }
  async function open(focus) {
    const seq = ++revision
    by('char-toast').hidden = true
    loading('게임을 불러오는 중이에요.')
    by('char-tools').disabled = selector.disabled = true
    const { data, error } = await db
      .from('Game')
      .select('id,nameKo,nameEn,slug,imageUrl,isActive')
      .order('nameKo')
    if (seq !== revision || !active()) return
    if (error) return loading('게임을 불러올 수 없어요. <button data-act="retry">다시 시도</button>')
    games = data || []
    if (!games.length) {
      game = null
      selectedCharGameId = null
      selector.textContent = '게임 선택'
      return loading('등록된 게임이 없어요. <button data-act="catalog">게임 관리로 이동</button>')
    }
    selector.disabled = false
    const id = focus?.gameId || selectedCharGameId
    const target = games.find((g) => g.id === id)
    // An explicit registration request must never fall through to another game.
    if (focus?.gameId && !target) return loading('해당 게임을 찾을 수 없어요. 다른 게임을 선택해 주세요.')
    await selectGame(target || games[0], focus)
  }
  function filters(open) {
    by('char-filters').hidden = !open
    by('char-filter').setAttribute('aria-expanded', String(open))
  }
  function clearFields() {
    tier.value = state.value = query.value = ''
    page = 1
  }
  async function selectGame(g, focus) {
    if (game?.id !== g.id || focus?.gameId) {
      clearFields()
      filters(false)
    }
    game = g
    by('char-toast').hidden = true
    selectedCharGameId = g.id
    rememberGame('characters',g.id)
    selector.value = g.id
    selector.innerHTML = ic('game') + '<span>' + esc(gameName()) + '</span>' + ic('down')
    by('char-tools').disabled = false
    by('char-tier-title').textContent = tierLabel()
    by('char-job-title').textContent = jobLabel()
    if ((await refresh()) && focus?.add) edit(null, focus.kind)
  }
  async function refresh(focusId) {
    if (!game || !active()) return
    const seq = ++revision,
      all = []
    if (!records.length || records[0].gameId !== game.id) loading('캐릭터를 불러오는 중이에요.')
    // Supabase caps response sizes. Stable ordering prevents ties from dropping rows.
    const size = 500
    for (;;) {
      const { data, error, count } = await db
        .from('Character')
        .select(fields, { count: 'exact' })
        .eq('gameId', game.id)
        .order('tier')
        .order('nameKo')
        .order('id')
        .range(all.length, all.length + size - 1)
      if (seq !== revision || !active()) return
      if (error || (!data.length && count > all.length))
        return loading('목록을 불러올 수 없어요. <button data-act="retry">다시 시도</button>')
      all.push(...data)
      if (count != null ? all.length >= count : data.length < size) break
    }
    records = all
    const selected = tier.value
    tier.replaceChildren(new Option('전체 ' + tierLabel(), ''))
    for (const t of new Set(records.map((c) => c.tier).filter(Boolean))) tier.add(new Option(t, t))
    tier.value = selected
    if (tier.selectedIndex < 0) tier.selectedIndex = 0
    by('char-add').disabled = false
    by('char-count').textContent = all.length + '명'
    draw(page, focusId)
    return true
  }
  function renderRow(c) {
    const { nameKo, nameEn, tier: t, element: attr, weaponType: job, isActive: on } = c
    const symbol = Object.hasOwn(element, attr) ? element[attr] : null
    const star = /^\d성$/.test(t)
    const sub = c.kind === 'support' ? '서포트 카드' : nameKo !== nameEn ? nameEn : ''
    return `<div class="row" data-id="${esc(c.id)}">
    <button class="name" data-act="edit"><img alt="" class="avatar" src="${portrait(c.imageUrl)}"><span>${esc(nameKo)}<small>${esc(sub)}</small></span></button>
    <div>${t ? `<span class="grade ${star ? 'g' + t[0] : ''}">${star ? ic('star') : ''}${esc(t)}</span>` : '—'}</div>
    <div class="element">${symbol ? `<span style="color:${symbol[1]};display:flex">${ic(symbol[0])}</span>` : ''}${esc(attr || '—')}</div>
    <span class="job">${esc(job || '—')}</span>
    <div class="status ${on ? '' : 'off'}">${on ? '공개' : '숨김'}</div>
    <div class="flex actions"><button class="edit" data-act="edit">${ic('edit')}수정</button>
    <button class="dots" aria-label="${esc(nameKo)} 관리" data-act="options">${ic('more')}</button></div>
  </div>`
  }
  function draw(n = 1, focusId) {
    const q = normalize(query.value)
    const hits = records.filter(
      (c) =>
        (!q || [c.nameKo, c.nameEn].some((v) => normalize(v).includes(q))) &&
        (!tier.value || tier.value === c.tier) &&
        (!state.value || String(c.isActive) === state.value),
    )
    const len = hits.length,
      last = Math.max(1, Math.ceil(len / pageSize))
    const index = focusId ? hits.findIndex((c) => c.id === focusId) : -1
    page = index < 0 ? Math.min(last, Math.max(1, n)) : Math.floor(index / pageSize) + 1
    const start = (page - 1) * pageSize
    const filters = [tier.value, state.value].filter(Boolean).length
    by('char-filter').innerHTML = ic('filter') + '필터' + (filters ? ' ' + filters : '')
    if (by('char-add').disabled) return
    rows.innerHTML =
      hits
        .slice(start, start + pageSize)
        .map(renderRow)
        .join('') ||
      (records.length
        ? '<div class="empty">조건에 맞는 캐릭터가 없어요. <button data-act="reset">필터 초기화</button></div>'
        : '<div class="empty">등록된 캐릭터가 없어요. <button data-act="add">첫 캐릭터 추가</button></div>')
    const first = Math.max(1, Math.min(page - 2, last - 4))
    const nums = Array.from({ length: Math.min(last, 5) }, (_, i) => first + i)
    const link = (num, content, label, disabled = false) =>
      `<button data-act="page" data-page="${num}" aria-label="${label}" ${disabled ? 'disabled' : ''} ${page === num ? 'aria-current="page" class="current"' : ''}>${content}</button>`
    by('char-pager').innerHTML = len
      ? `<span>총 <b>${len}명</b> 중 ${start + 1}–${Math.min(start + pageSize, len)}명</span>
  <div class="flex">${link(page - 1, ic('left'), '이전', page === 1)}${nums.map((i) => link(i, i, i + '페이지')).join('')}${link(page + 1, ic('right'), '다음', page === last)}</div>`
      : ''
  }
  function releasePreview() {
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    previewUrl = null
  }
  function close() {
    if (writing) return
    drawer.close()
    view++
    releasePreview()
    pane.replaceChildren()
  }
  drawer.addEventListener('cancel', (e) => {
    e.preventDefault()
    close()
  })
  drawer.addEventListener('click', (e) => {
    if (e.target === drawer && e.clientX < drawer.getBoundingClientRect().left) close()
  })
  function panel(title, content, buttons = '') {
    releasePreview()
    delete pane.dataset.id
    delete footer.dataset.id
    by('char-title').textContent = title
    by('legacy-tools').hidden = true
    by('char-error').textContent = ''
    pane.innerHTML = content
    footer.hidden = !buttons
    footer.innerHTML = buttons
    if (!drawer.open) drawer.showModal()
    drawer.querySelector('.inside').scrollTop = 0
    const target = pane.querySelector('input[type=search]') || drawer.querySelector('[data-act=close]')
    target.focus({ preventScroll: true })
    return ++view
  }
  function choose() {
    panel(
      '게임 선택',
      '<input class="input" type="search" placeholder="게임 검색" aria-label="게임 검색"><div id="char-options"></div>',
    )
    const input = pane.querySelector('input')
    function list() {
      by('char-options').innerHTML =
        games
          .map((g, i) =>
            normalize(g.nameKo + g.slug + g.nameEn).includes(normalize(input.value))
              ? `<button class="chooser ${g.id === game?.id ? 'active' : ''}" data-act="choose" data-index="${i}">${g.imageUrl ? '<img alt="" src="' + portrait(g.imageUrl) + '">' : ic('game')}${esc(g.nameKo)}${g.isActive ? '' : ' · 비공개'}</button>`
              : '',
          )
          .join('') || '<p>검색 결과가 없어요.</p>'
    }
    input.oninput = list
    list()
  }
  async function history(all = false) {
    const target = game && !all ? game : null
    const seq = panel(
      '수집 기록',
      `<div class="spread"><strong>${target ? esc(target.nameKo) : '전체 게임'}</strong>
    ${game ? `<button class="btn" data-act="${target ? 'all-logs' : 'history'}">${target ? '전체 게임' : '선택한 게임'}</button>` : ''}</div>
    <div id="auto-sync-status"><p>기록을 불러오는 중이에요.</p></div>`,
    )
    let req = db
      .from('ImportLog')
      .select('ranAt,game,added,updated,error,detail')
      .order('ranAt', { ascending: false })
      .limit(240)
    if (target)
      req =
        target.slug === 'umamusume'
          ? req.in('game', ['umamusume', 'umamusume-support'])
          : req.eq('game', target.slug)
    const { data, error } = await req
    if (view !== seq) return
    const labels = new Map(games.map((g) => [g.slug, g.nameKo]))
    labels.set('umamusume-support', '우마무스메 서포트 카드')
    by('auto-sync-status').innerHTML = error
      ? '<p>기록을 불러올 수 없어요.</p>'
      : data
          .map((log) => {
            const detail = log.detail || {}
            const note = detail.recovered
              ? '자동 복구 완료'
              : detail.notice || (!log.error ? '수집 완료' : '수집 실패')
            const summary = log.error || `신규 ${log.added || 0}명 · 갱신 ${log.updated || 0}명`
            const names = (list, label) =>
              Array.isArray(list) && list.length
                ? '<div>' + label + ' · ' + esc(list.join(', ')) + '</div>'
                : ''
            return `<div class="log"><time>${new Date(log.ranAt).toLocaleString('ko-KR')}</time><strong>${esc(labels.get(log.game) || log.game)} · ${esc(note)}</strong>
      <p class="${log.error ? 'failure' : ''}">${esc(summary)}</p>${names(detail.added, '신규')}${names(detail.deferred, '보류')}</div>`
          })
          .join('') || '<p>아직 수집 기록이 없어요.</p>'
  }
  function tools() {
    panel(
      '게임별 관리 도구',
      `<strong>${esc(gameName())}</strong>
    <button class="chooser" data-act="history">${ic('history')}수집 기록 보기</button>
    <button class="chooser" data-act="catalog">${ic('game')}게임 관리에서 자동 수집·이미지 복구 열기</button>`,
    )
    const legacy = by('legacy-tools')
    let found = false
    for (const card of legacy.querySelectorAll('[data-game]')) {
      card.hidden = card.dataset.game !== game.slug
      if (!card.hidden) found = true
    }
    if (found) {
      pane.insertAdjacentHTML(
        'beforeend',
        '<h3>고급 도구</h3><p>일괄 동기화는 직접 수정한 정보를 바꿀 수 있어요. 자동 수집으로 처리되지 않는 경우에만 사용하세요.</p>',
      )
      legacy.hidden = false
    }
  }
  // The existing bulk dialogs live outside the drawer. Close the modal first.
  by('legacy-tools').addEventListener(
    'click',
    (e) => {
      if (e.target.closest('.action-import')) close()
    },
    true,
  )
  const cancel = '<button type="button" class="btn" data-act="close">취소</button>'
  function errorText(text) {
    const alert = by('char-error')
    alert.textContent = text
    if (text) alert.scrollIntoView({ block: 'nearest' })
  }
  function edit(c, defaultKind = 'character') {
    const field = (label, key, id = key) => `<div><label for="new-char-${id}">${label}</label>
    <input class="input" id="new-char-${id}" name="${key}" maxlength="150" value="${esc(c?.[key])}" ${key === 'nameKo' ? 'required' : ''}></div>`
    const kind = c?.kind || defaultKind
    panel(
      c ? '캐릭터 수정' : '캐릭터 추가',
      `
    <form id="char-edit">
      <div class="plate">
        <img id="char-preview" alt="" src="${portrait(c?.imageUrl)}">
        <div><small>${esc(gameName())}</small><b>${esc(c?.nameKo || '새 캐릭터')}</b>
          <div><button type="button" data-act="upload">${ic('edit')}이미지 변경</button></div>
        </div>
      </div>
      <input type="file" hidden id="char-upload" accept="image/jpeg,image/png,image/webp" aria-label="캐릭터 이미지 파일">
      <details id="char-image-address"><summary>이미지 주소로 입력</summary>
        <input class="input" id="new-char-image" name="imageUrl" aria-label="이미지 주소" placeholder="https://" value="${esc(c?.imageUrl)}">
      </details>
      ${field('캐릭터 이름', 'nameKo', 'name')}${field('영문 이름', 'nameEn')}
      ${
        game.slug === 'umamusume'
          ? `<label for="char-kind">종류</label><select id="char-kind" name="kind" class="input" ${c ? 'disabled' : ''}>
        <option value="character">육성 캐릭터</option><option value="support" ${kind === 'support' ? 'selected' : ''}>서포트 카드</option></select>`
          : ''
      }
      <div class="flex">${field(tierLabel(), 'tier')}${field('속성', 'element')}</div>
      ${field(jobLabel(), 'weaponType')}
      <label for="char-visibility">공개 상태</label>
      <select class="input" name="isActive" id="char-visibility"><option value="true">공개</option><option value="false" ${c && !c.isActive ? 'selected' : ''}>숨김</option></select>
      <p>숨기면 새 판매글의 캐릭터 선택 목록에서 빠져요.</p>
    </form>`,
      cancel +
        `<button type="submit" form="char-edit" class="btn primary">${c ? '변경사항 저장' : '추가하기'}</button>`,
    )
    const form = by('char-edit'),
      address = by('new-char-image'),
      file = by('char-upload'),
      preview = by('char-preview')
    form.elements.nameKo.focus({ preventScroll: true })
    file.onchange = () => {
      const f = file.files[0]
      if (!f) return
      releasePreview()
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(f.type) || f.size > 8 * 1024 * 1024) {
        file.value = ''
        preview.src = validImage(address.value) ? address.value : '/favicon.svg'
        return errorText('8MB 이하의 JPG, PNG, WebP 이미지를 선택해 주세요.')
      }
      errorText('')
      address.value = ''
      previewUrl = URL.createObjectURL(f)
      preview.src = previewUrl
    }
    address.oninput = () => {
      releasePreview()
      file.value = ''
      preview.src = validImage(address.value.trim()) ? address.value.trim() : '/favicon.svg'
    }
    form.onsubmit = (e) => {
      e.preventDefault()
      const values = Object.fromEntries(new FormData(form))
      const attrs = {}
      for (const k of ['nameKo', 'nameEn', 'tier', 'element', 'weaponType']) {
        const v = values[k].trim()
        if (/[<>"`\\\x00-\x1f]/.test(v))
          return errorText('입력한 이름과 분류에 사용할 수 없는 문자가 있어요.')
        attrs[k] = v
      }
      if (!attrs.nameKo) return errorText('캐릭터 이름을 입력해 주세요.')
      if (!attrs.nameEn && !c) attrs.nameEn = attrs.nameKo
      attrs.isActive = values.isActive === 'true'
      attrs.imageUrl = values.imageUrl.trim() || null
      if (attrs.imageUrl && !validImage(attrs.imageUrl) && attrs.imageUrl !== c?.imageUrl)
        return errorText('이미지 주소는 https:// 또는 사이트 내부 경로로 입력해 주세요.')
      if (!c) attrs.kind = values.kind || 'character'
      // Editing visibility or a portrait must leave untouched source fields alone.
      if (c)
        for (const key of Object.keys(attrs)) {
          if (attrs[key] === c[key] || (attrs[key] === '' && c[key] == null)) delete attrs[key]
        }
      save(c, attrs, file.files[0])
    }
  }
  function options(c) {
    panel(
      c.nameKo,
      `<button class="chooser" data-act="edit">${ic('edit')}캐릭터 수정</button>
    <button class="chooser" data-act="toggle">${c.isActive ? '목록에서 숨기기' : '목록에 공개하기'}</button>
    <button class="chooser danger" data-act="remove">캐릭터 삭제</button>`,
    )
    pane.dataset.id = c.id
  }
  function remove(c) {
    panel(
      '캐릭터 삭제',
      `<strong>${esc(c.nameKo)}</strong><p>삭제하면 기존 판매글과 연결된 정보가 사라질 수 있어요.
  자동 수집 대상은 다시 등록될 수 있어요. 판매글 등록 목록에서만 빼려면 숨김을 사용하세요.</p>`,
      cancel + '<button class="btn danger" data-act="confirm-delete">삭제하기</button>',
    )
    footer.dataset.id = c.id
  }
  // Use the same authenticated, per-user upload path as the seller photo form.
  // A unique filename keeps replacements independent of cached and historical images.
  async function save(c, attrs, file) {
    if (writing) return
    const gameId = game.id,
      deleting = attrs === null
    const buttons = [...drawer.querySelectorAll('button,input,select')].filter((el) => !el.disabled)
    writing = true
    buttons.forEach((el) => (el.disabled = true))
    errorText('')
    try {
      if (file) {
        attrs.imageUrl = await upload(file)
        by('new-char-image').value = attrs.imageUrl
        by('char-upload').value = ''
      }
      const now = new Date().toISOString()
      let request = db.from('Character')
      if (!c) {
        const sortOrder = records.reduce((order, row) => Math.max(order, row.sortOrder || 0), 0) + 1
        request = request.insert({
          ...attrs,
          id: crypto.randomUUID(),
          gameId,
          sortOrder,
          createdAt: now,
          updatedAt: now,
          basePrice: 0,
          isLimited: false,
        })
      } else {
        request = (deleting ? request.delete() : request.update({ ...attrs, updatedAt: now }))
          .eq('id', c.id)
          .eq('gameId', gameId)
        if (c.updatedAt) request = request.eq('updatedAt', c.updatedAt)
      }
      const { data, error } = await request.select('id')
      if (error)
        return errorText(
          error.code === '23505'
            ? '같은 캐릭터가 이미 등록돼 있어요.'
            : error.code === '23503'
              ? '연결된 판매글이 있어요. 삭제 대신 숨김을 사용하세요.'
              : '저장하지 못했어요. ' + error.message,
        )
      if (data?.length !== 1)
        return errorText('목록이 변경되었거나 권한이 없어요. 창을 닫고 목록을 새로고침해 주세요.')
      writing = false
      close()
      if (!c) clearFields()
      if (await refresh(c ? undefined : data[0].id))
        notify(deleting ? '캐릭터를 삭제했어요.' : c ? '변경사항을 저장했어요.' : '캐릭터를 추가했어요.')
    } catch (error) {
      if (drawer.open) errorText(error.message)
      else notify('목록을 다시 불러와 주세요.')
    } finally {
      writing = false
      buttons.forEach((el) => (el.disabled = false))
    }
  }
  query.oninput = tier.onchange = state.onchange = () => draw()
  section.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]')
    if (!b || writing) return
    const id = b.closest('[data-id]')?.dataset.id
    const c = id && records.find((row) => row.id === id)
    switch (b.dataset.act) {
      case 'menu':
        return menu()
      case 'games':
        return choose()
      case 'choose':
        close()
        return selectGame(games[Number(b.dataset.index)])
      case 'filter':
        return filters(by('char-filters').hidden)
      case 'reset':
        clearFields()
        return draw()
      case 'retry':
        return open()
      case 'page':
        return draw(Number(b.dataset.page))
      case 'history':
        return history()
      case 'all-logs':
        return history(true)
      case 'tools':
        return tools()
      case 'catalog': {
        close()
        const target = game?.id
        await showSection('games', target ? target + '/character' : undefined)
        if (target && by('section-games').classList.contains('active')) catalog.open(target)
        return
      }
      case 'close':
        return close()
      case 'upload':
        return by('char-upload').click()
      case 'add':
        return edit()
      case 'edit':
        if (c) edit(c)
        return
      case 'options':
        if (c) options(c)
        return
      case 'toggle':
        if (c) return save(c, { isActive: !c.isActive })
        return
      case 'remove':
        if (c) remove(c)
        return
      case 'confirm-delete':
        if (c) return save(c, null)
        return
    }
  })
  return { open, refresh }
})()
