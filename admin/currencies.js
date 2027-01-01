// One game owns the list, editor and review queue. The server serializes writes
// and rejects edits based on an old list or a superseded suggestion.
const currencies = (() => {
  const { by, ic, esc, normalize, validImage, portrait, upload } = adminUI
  const el = (id) => by('currency-' + id)
  const section = by('section-currencies'),
    drawer = el('drawer'),
    pane = el('pane'),
    footer = drawer.querySelector('.dfoot')
  const labels = {
    idle: '미수집',
    queued: '수집 대기',
    running: '수집 중',
    done: '수집 완료',
    empty: '후보 없음',
    failed: '수집 실패',
  }
  const kinds = { currency: '재화', paid: '유료 재화', free: '무료 재화', ticket: '티켓' }
  const pending = (g) => ['queued', 'running'].includes(g.state)
  const button = (act, text, primary = false) =>
    `<button class="btn ${primary ? 'primary' : ''}" data-act="${act}">${text}</button>`
  const stamp = (value) =>
    new Date(value).toLocaleString('ko-KR', {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  let data,
    game,
    writing = false,
    revision = 0,
    poll,
    toast,
    preview,
    drag
  function message(text) {
    const box = el('toast')
    box.textContent = text
    box.hidden = false
    clearTimeout(toast)
    toast = setTimeout(() => (box.hidden = true), 3000)
  }
  function release() {
    if (preview) URL.revokeObjectURL(preview)
    preview = null
  }
  function close() {
    if (writing) return
    release()
    drawer.close()
    pane.replaceChildren()
  }
  function panel(title, content, buttons = '') {
    release()
    el('title').textContent = title
    el('error').textContent = ''
    pane.innerHTML = content
    footer.innerHTML = buttons
    footer.hidden = !buttons
    if (!drawer.open) drawer.showModal()
    drawer.querySelector('.inside').scrollTop = 0
    ;(pane.querySelector('input[type=search]') || drawer.querySelector('[data-act=close]')).focus()
  }
  drawer.oncancel = (e) => {
    e.preventDefault()
    close()
  }
  drawer.onclick = (e) => {
    if (e.target === drawer && e.clientX < drawer.getBoundingClientRect().left) close()
  }
  section.addEventListener(
    'error',
    (e) => {
      if (e.target instanceof HTMLImageElement && e.target.getAttribute('src') !== '/favicon.svg')
        e.target.src = '/favicon.svg'
    },
    true,
  )
  async function rpc(g, action, payload = {}) {
    const result = await db.rpc('rl_currency_admin', { g, action, payload })
    if (result.error) throw Error(result.error.message)
    return result.data
  }
  function schedule() {
    clearTimeout(poll)
    if (!data?.live || !data.games.some(pending)) return
    poll = setTimeout(async () => {
      if (!section.classList.contains('active')) return
      if (writing || document.hidden || drag != null || (drawer.open && !el('options'))) return schedule()
      const seq = revision
      try {
        const next = await rpc(game.id, 'list')
        if (seq !== revision || writing || drag != null || (drawer.open && !el('options'))) return
        render(next)
        if (el('options')) listGames()
      } catch {
      } finally {
        schedule()
      }
    }, 15000)
  }
  async function open(focus) {
    if (writing) return
    const seq = ++revision
    clearTimeout(poll)
    close()
    const id = focus?.gameId || game?.id || selectedCharGameId || null
    data = game = null
    el('add').disabled = el('overview').disabled = el('game').disabled = true
    el('filter').value = el('query').value = el('count').textContent = ''
    el('game').textContent = '게임 선택'
    el('summary').hidden = el('hint').hidden = el('toast').hidden = true
    el('rows').innerHTML = '<div class="empty">재화를 불러오고 있어요.</div>'
    try {
      const next = await rpc(id, 'list')
      if (seq !== revision) return
      render(next)
    } catch {
      if (seq === revision)
        el('rows').innerHTML =
          '<div class="empty">재화 목록을 불러오지 못했어요. ' + button('reload', '다시 불러오기') + '</div>'
    }
  }
  function render(next) {
    data = next
    game = data.games.find((g) => g.id === data.selected)
    if (!game) {
      el('rows').innerHTML = '<div class="empty">게임을 먼저 등록하세요.</div>'
      return
    }
    el('add').disabled = el('overview').disabled = el('game').disabled = false
    el('game').innerHTML =
      ic('game') + '<span>' + esc(game.nameKo) + (game.isActive ? '' : ' · 비공개') + '</span>' + ic('down')
    el('count').textContent = data.rows.length + '개'
    const total = data.games.reduce((sum, g) => sum + g.pending, 0)
    el('overview').innerHTML = ic('history') + '수집 현황' + (total ? ' <b>' + total + '</b>' : '')
    const busy = pending(game)
    const info = !data.live
      ? '수집기 연결 대기 중'
      : busy
        ? '완료되면 자동으로 갱신돼요.'
        : game.state === 'idle'
          ? '아직 재화를 찾지 않았어요.'
          : game.state === 'failed'
            ? '다음 재시도 ' + stamp(game.due)
            : game.state === 'empty'
              ? '새 후보를 찾지 못했어요. 내일 다시 확인해요.'
              : '최근 확인 ' + stamp(game.checked)
    const summary = el('summary')
    summary.hidden = false
    summary.innerHTML =
      ic('spark') +
      `<div><strong>${game.pending ? '승인 대기 ' + game.pending + '건' : labels[game.state]}</strong>
     <small>${game.pending && !busy && game.state === 'done' ? '승인한 재화만 판매글에 표시돼요.' : info}</small></div>
     ${game.pending ? button('review', '후보 검토', true) : busy ? button('reload', '새로고침') : button('retry', game.state === 'idle' ? '재화 수집' : '다시 수집')}`
    draw()
    schedule()
  }
  const filtered = () => !!(el('filter').value || normalize(el('query').value))
  const amount = (c) => (c.ratePerUnit ? Number(c.ratePerUnit).toLocaleString('ko-KR') + '개' : '미설정')
  function icon(c) {
    return validImage(c.imageUrl)
      ? `<img alt="" class="avatar" src="${portrait(c.imageUrl)}">`
      : '<span class="avatar placeholder">' + ic('gem') + '</span>'
  }
  function draw() {
    if (!game) return
    const q = normalize(el('query').value),
      state = el('filter').value
    const sortable = !filtered() && data.rows.length > 1
    el('hint').hidden = !sortable
    el('rows').innerHTML =
      data.rows
        .map((c, i) => {
          if (!normalize(c.nameKo).includes(q) || (state && state !== String(c.isActive))) return ''
          return `<div class="row" data-index="${i}">
     <button class="handle" data-act="options" draggable="${sortable}" aria-label="${esc(c.nameKo)} 순서 변경">${sortable ? '<span aria-hidden="true">⠿</span>' : i + 1}</button>
     <button class="name" data-act="edit">${icon(c)}<span>${esc(c.nameKo)}<small>1회 · ${amount(c)}</small></span></button>
     <span class="hidePhone">${amount(c)}</span>
     <div class="status ${c.isActive ? '' : 'off'}">${c.isActive ? '공개' : '숨김'}</div>
     <div class="flex actions"><button class="edit" data-act="edit">${ic('edit')}수정</button>
     <button class="dots" data-act="options" aria-label="${esc(c.nameKo)} 관리">${ic('more')}</button></div></div>`
        })
        .join('') ||
      '<div class="empty">' +
        (filtered()
          ? '조건에 맞는 재화가 없어요.'
          : game.pending
            ? '수집된 후보를 검토하고 등록해 주세요.'
            : '아직 등록된 재화가 없어요.') +
        '</div>'
  }
  function choose() {
    panel(
      '게임별 재화 수집 현황',
      `<input type="search" aria-label="게임 검색" placeholder="게임 이름 검색" class="input" id="currency-search">
    <select class="input" aria-label="수집 상태" id="currency-state"><option value="">전체 게임</option><option value="review">승인 대기</option><option value="none">등록 재화 없음</option>
     ${Object.entries(labels)
       .map(([s, l]) => `<option value="${s}">${l}</option>`)
       .join('')}</select>
     <p>게임을 선택하면 등록된 재화와 후보를 확인할 수 있어요.</p><div id="currency-options"></div>`,
    )
    el('search').oninput = el('state').onchange = listGames
    listGames()
  }
  function listGames() {
    const q = normalize(el('search').value),
      status = el('state').value
    el('options').innerHTML =
      data.games
        .map((g, i) => {
          if (!normalize(g.nameKo + g.nameEn + g.slug).includes(q)) return ''
          if (
            status &&
            !(status === 'review' ? g.pending : status === 'none' ? !g.registered : status === g.state)
          )
            return ''
          return `<div class="currency-option"><button class="chooser ${g.id === game.id ? 'active' : ''}" data-act="choose" data-game="${i}">
       ${g.imageUrl ? '<img src="' + portrait(g.imageUrl) + '" alt="">' : ic('game')}<span>${esc(g.nameKo)}${g.isActive ? '' : ' · 비공개'}
       <small>등록 ${g.registered}개 · ${labels[g.state]}</small></span></button>
       ${g.pending ? `<button data-act="choose" data-game="${i}" class="btn">검토 ${g.pending}</button>` : pending(g) ? '' : `<button data-act="retry" data-game="${i}" class="btn">${g.state === 'idle' ? '수집' : '다시 수집'}</button>`}</div>`
        })
        .join('') || '<p>해당하는 게임이 없어요.</p>'
  }
  async function submit(action, payload = {}, file = null, target = game.id) {
    if (writing) return
    writing = true
    ++revision
    el('error').textContent = ''
    drawer.setAttribute('aria-busy', 'true')
    pane.inert = footer.inert = true
    try {
      if (file) payload.imageUrl = await upload(file, 'currency')
      const next = await rpc(target, action, { ...payload, version: data.version })
      if (el('options') && action === 'retry') {
        data.games = next.games
        render(data)
        listGames()
        return
      }
      render(next)
      if (['approve', 'ignore'].includes(action) && data.candidates.length) review()
      else {
        writing = false
        close()
        message(
          {
            approve: '재화를 등록했어요.',
            ignore: '후보를 제외했어요.',
            retry: '수집을 요청했어요.',
            order: '순서를 저장했어요.',
          }[action] || '저장했어요.',
        )
      }
    } catch (err) {
      if (drawer.open) el('error').textContent = err.message
      else message(err.message)
    } finally {
      writing = false
      pane.inert = footer.inert = false
      drawer.removeAttribute('aria-busy')
      schedule()
    }
  }
  function review() {
    panel(
      '재화 후보 검토',
      `<p>${esc(game.nameKo)} · 이름과 뽑기 비용을 확인하고 등록하세요.</p>` +
        data.candidates
          .map(
            (c, i) => `
     <button class="chooser" data-act="candidate" data-candidate="${i}">${icon(c)}<span>${esc(c.nameKo)}<small>${kinds[c.kind]} · 1회 ${amount(c)}</small></span>${ic('right')}</button>`,
          )
          .join(''),
      button('retry', '다시 수집') + button('close', '닫기'),
    )
  }
  function edit(c = {}, candidate = false) {
    const title = candidate ? '후보 승인' : c.id ? '재화 수정' : '재화 추가'
    panel(
      title,
      `<form id="currency-form">
     <div class="plate"><img id="currency-preview" src="${portrait(c.imageUrl)}" alt="">
       <div><small>${esc(game.nameKo)}</small><b>${esc(c.nameKo || '새 재화')}</b><button type="button" data-act="upload">${ic('edit')}이미지 변경</button></div></div>
     ${candidate ? `<p>${kinds[c.kind]} · <a href="${esc(c.source)}" target="_blank" rel="noopener noreferrer">수집 출처 확인 ↗</a></p>` : ''}
     <input type="file" id="currency-upload" accept="image/jpeg,image/png,image/webp" hidden>
     <details id="currency-image-address"><summary>이미지 주소로 입력</summary>
       <input id="currency-image" class="input" aria-label="이미지 주소" placeholder="https://" value="${esc(c.imageUrl)}"></details>
     <label for="currency-name">재화 이름</label><input class="input" id="currency-name" required maxlength="60" value="${esc(c.nameKo)}" placeholder="예) 성옥">
     <label for="currency-rate">뽑기 1회에 필요한 수량 (선택)</label><input class="input" id="currency-rate" type="number" min="1" max="999999999" step="1" value="${esc(c.ratePerUnit)}" placeholder="예) 160">
     <p id="currency-example"></p>${c.id ? '<p>이름과 비용 변경은 기존 판매글에도 반영돼요.</p>' : ''}</form>`,
      (candidate ? button('ignore', '후보 제외') + button('review', '목록') : button('close', '취소')) +
        `<button class="btn primary" form="currency-form">${candidate ? '승인 및 등록' : '저장'}</button>`,
    )
    const file = el('upload'),
      image = el('image'),
      rate = el('rate')
    rate.oninput = () =>
      (el('example').textContent =
        rate.value && rate.validity.valid
          ? `예를 들어 ${(Number(rate.value) * 10).toLocaleString('ko-KR')}개는 뽑기 10회로 표시돼요.`
          : '비워두면 뽑기 횟수로 환산하지 않아요.')
    rate.oninput()
    file.onchange = () => {
      const f = file.files[0]
      if (!f) return
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(f.type) || f.size > 8 * 1024 * 1024) {
        file.value = ''
        image.oninput()
        el('error').textContent = '8MB 이하의 JPG, PNG, WebP 이미지를 선택하세요.'
        return
      }
      el('error').textContent = ''
      release()
      preview = URL.createObjectURL(f)
      el('preview').src = preview
      image.value = ''
    }
    image.oninput = () => {
      release()
      file.value = ''
      el('preview').src = validImage(image.value.trim()) ? image.value.trim() : '/favicon.svg'
    }
    if (candidate)
      footer.querySelector('[data-act=ignore]').onclick = () => {
        if (confirm(c.nameKo + ' 후보를 제외할까요? 같은 이름은 다시 추천하지 않아요.'))
          submit('ignore', { key: c.key, candidate: c })
      }
    el('form').onsubmit = (e) => {
      e.preventDefault()
      const nameKo = el('name').value.trim(),
        imageUrl = image.value.trim() || null
      if (!nameKo || data.rows.some((x) => x.id !== c.id && normalize(x.nameKo) === normalize(nameKo))) {
        el('error').textContent = nameKo ? '숨김을 포함해 이미 등록된 이름이에요.' : '이름을 입력해 주세요.'
        return
      }
      if (imageUrl && !validImage(imageUrl)) {
        el('error').textContent = '이미지 주소를 확인해 주세요.'
        return
      }
      submit(
        candidate ? 'approve' : 'save',
        {
          id: c.id,
          nameKo,
          imageUrl,
          ratePerUnit: rate.value ? Number(rate.value) : null,
          ...(candidate ? { key: c.key, candidate: c } : {}),
        },
        file.files[0],
      )
    }
  }
  function options(c, i) {
    panel(
      c.nameKo,
      `<p>숨기면 새 판매글의 선택 목록에서 빠져요. 기존 판매글의 재화와 수량은 유지돼요.</p>
     ${button('toggle', c.isActive ? '숨기기' : '다시 표시')}
     ${data.rows.length > 1 ? '<h3>판매글 등록 화면 순서</h3>' + (i > 0 ? button('up', '위로 이동') : '') + (i < data.rows.length - 1 ? button('down', '아래로 이동') : '') : ''}`,
    )
    pane.querySelector('[data-act=toggle]').onclick = () => submit('toggle', { id: c.id })
    for (const [key, diff] of [
      ['up', -1],
      ['down', 1],
    ]) {
      const b = pane.querySelector('[data-act=' + key + ']')
      if (b) b.onclick = () => move(i, i + diff)
    }
  }
  function move(i, j) {
    if (i === j) return
    const ids = data.rows.map((c) => c.id)
    ids.splice(j, 0, ids.splice(i, 1)[0])
    submit('order', { ids })
  }
  const rows = el('rows')
  rows.ondragstart = (e) => {
    if (!e.target.matches('.handle') || writing) return e.preventDefault()
    drag = Number(e.target.closest('.row').dataset.index)
    e.dataTransfer.setData('text/plain', String(drag))
  }
  function clearDrag() {
    rows.querySelector('.drop')?.classList.remove('drop')
  }
  rows.ondragover = (e) => {
    if (drag == null) return
    e.preventDefault()
    clearDrag()
    e.target.closest('.row')?.classList.add('drop')
  }
  rows.ondragend = () => {
    clearDrag()
    drag = null
  }
  rows.ondrop = (e) => {
    e.preventDefault()
    const row = e.target.closest('.row')
    if (row && drag != null) move(drag, Number(row.dataset.index))
    rows.ondragend()
  }
  el('query').oninput = el('filter').onchange = draw
  section.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]')
    if (!b || writing) return
    const i = Number(b.closest('[data-index]')?.dataset.index),
      g = data?.games[b.dataset.game]
    switch (b.dataset.act) {
      case 'menu':
        return adminUI.menu(panel, pane, close)
      case 'close':
        return close()
      case 'reload':
        return open()
      case 'games':
        return choose()
      case 'choose':
        await open({ gameId: g.id })
        if (b.classList.contains('btn') && game?.id === g.id && game.pending) review()
        return
      case 'retry':
        return submit('retry', {}, null, g?.id || game.id)
      case 'review':
        return review()
      case 'candidate':
        return edit(data.candidates[b.dataset.candidate], true)
      case 'options':
        return options(data.rows[i], i)
      case 'edit':
        return edit(data.rows[i])
      case 'add':
        return edit()
      case 'upload':
        return el('upload').click()
    }
  })
  return { open }
})()
