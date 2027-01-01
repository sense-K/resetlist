// Uses the signed-in admin session. Only the worker can apply remote data.
const catalog = (() => {
  const el = (id) => document.getElementById(id)
  const esc = (v) =>
    String(v ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    )
  const inputs = (prefix) =>
    [el(prefix + 'url').value.trim(), el(prefix + 'backup').value.trim()].filter(Boolean)
  let games = [],
    profiles = [],
    timer,
    version = 0
  const origins = new Map(
    Object.entries({
      azurpromilia: '아주르 프로밀리아 · 게임 내 캐릭터 번호로 대조',
      nikke: 'JamesSleep/nikke-tier · Mi2O-nikke/Nikke-db',
      'cookie-run': 'Cookie Run Kingdom Wiki (Fandom)',
      sevenknightsre: 'quartzbae/sena-guild-guide',
      stardive: 'SouthSilverG/MonGilPartyManagers',
      leehwan: 'j-webhub/nte',
      trickcal: '트릭컬 사도 가이드',
      bluearchive: 'SchaleDB 한국어 도감',
      czn: 'workingyuanyuan/czn-wiki · CZN Compass',
      limbus: '림버스 인격 목록 · 한국어 현지화 파일 · 단빵숲',
      arknights: 'ArknightsAssets/ArknightsGamedata',
      endfield: 'rmxlinux/EndfieldData',
      starrail: 'Mar-7th/StarRailRes',
      zzz: 'Nanoka · 젠레스 존 제로',
      wuwa: 'Nanoka · 명조',
      genshin: 'Genshin DB',
      epicseven: 'STOVE 영웅 도감',
      umamusume: '카카오게임즈 · umapyoi',
      'umamusume-support': 'umapyoi · GameTora',
    }),
  )
  const labels = { preview: '미리보기', sync: '신규 수집', audit: '이미지 검사·복구', apply: '첫 등록' }
  const key = (p) => p.game_id + '/' + p.kind
  const selected = () => profiles.find((p) => key(p) === el('catalog-pick').value)
  const button = (action, label, primary = false) =>
    '<button class="btn-sm ' +
    (primary ? 'btn-black' : 'btn-gray') +
    '" data-action="' +
    action +
    '">' +
    label +
    '</button>'
  const stalled = (p) =>
    p.request
      ? Date.now() - Date.parse(p.due) > 3600000
      : p.enabled && Date.now() - Date.parse(p.due) > 86400000
  const attention = (p) =>
    p.result.error || p.result.stale || p.result.held?.length || p.result.mode === 'preview' || stalled(p)
  const status = (p) =>
    stalled(p)
      ? '실행 지연'
      : p.request
        ? p.lease_until
          ? '처리 중'
          : '대기 중'
        : p.result.error
          ? '자동 수집 실패'
          : p.result.stale
            ? '장기 미변경'
            : p.result.mode === 'preview'
              ? p.result.token
                ? '승인 대기'
                : '후보 확인 필요'
              : p.result.held?.length
                ? '보류 ' + p.result.held.length
                : p.enabled
                  ? '자동'
                  : '중지'
  async function updateNext(game, box) {
    const { count, error } = await db
      .from('Character')
      .select('id', { count: 'exact', head: true })
      .eq('gameId', game.id)
      .eq('isActive', true)
    if (!box.isConnected) return
    if (error) {
      box.textContent = '등록된 캐릭터 수를 확인할 수 없어요. 새로고침해 주세요.'
      return
    }
    if (count > 0)
      box.innerHTML =
        '<strong>공개 준비 완료 · 활성 캐릭터 ' +
        count +
        '명</strong><p>거래소에 공개하면 이용자가 판매글을 등록할 수 있어요.</p><div class="catalog-row">' +
        button('publish', '거래소 공개', true) +
        '</div>'
    else
      box.innerHTML =
        '<strong>캐릭터 1명부터 공개할 수 있어요.</strong><p>도감을 찾지 못해도 이름만 붙여 넣으면 돼요. 등급과 이미지는 나중에 추가할 수 있어요.</p>'
  }
  function render() {
    const p = selected(),
      r = p?.result || {}
    const game = games.find((g) => g.id === el('catalog-pick').value.split('/')[0])
    if (!game) {
      el('catalog-details').innerHTML = ''
      return
    }
    const busy = !!p?.request || Date.parse(p?.lease_until) > Date.now()
    const canResume = !busy && !p?.enabled && p?.approved_slug === game.slug && p?.approved_sources != null
    const candidates = r.candidates || []
    const review = r.mode === 'preview' && r.token
    const rows = candidates
      .map(
        (c) =>
          '<li>' +
          (c.url?.startsWith('https://')
            ? '<img loading="lazy" referrerpolicy="no-referrer" src="' + esc(c.url) + '" alt="">'
            : '') +
          '<b>' +
          esc(c.name) +
          '</b> ' +
          esc(c.tier) +
          ' · ' +
          (c.update ? '정보 보완' : '신규') +
          '</li>',
      )
      .join('')
    const evidence = (r.evidence || []).map(({ label, url, count, status }) => {
      const name = /^https:\/\//i.test(url)
        ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(label) + ' ↗</a>'
        : esc(label)
      return '<li>' + name + ' · ' + (count ? esc(count) + '건' : esc(status)) + '</li>'
    }).join('')
    el('catalog-details').innerHTML = `
      <div class="catalog-row"><strong>${esc(game.nameKo)} · ${game.isActive ? '공개' : '비공개'}${p ? ' · ' + status(p) : ''}</strong>
      <span>${p?.checked ? '최근 확인 ' + new Date(p.checked).toLocaleString('ko-KR') : ''}</span></div>
      ${
        busy
          ? '<div class="catalog-next"><strong>' +
            (p.request === 'preview'
              ? '캐릭터 탐색을 요청했어요'
              : labels[p.request || 'sync'] + ' 요청을 받았어요') +
            '</strong><p>' + (p.request === 'preview' ? '수집기가 도감을 찾고 이름과 이미지를 확인해요. 목록이 크면 몇 분 걸릴 수 있어요. ' : '') +
            '화면을 닫아도 계속 진행돼요. 신작 대시보드에서 이어서 확인할 수 있어요.</p></div>'
          : !game.isActive && !review
            ? '<div class="catalog-next" id="catalog-next">등록한 캐릭터 확인 중…</div>'
            : ''
      }
      ${!busy && review ? '<div class="catalog-next"><strong>후보와 출처를 확인하고 승인해 주세요.</strong><p>승인하면 매일 자동으로 갱신해요. 거래소 공개는 별도예요.</p></div>' : ''}
      ${p && stalled(p) ? '<p class="catalog-warn">수집기가 예정 시각을 넘겼어요. 실행 환경을 확인해 주세요.</p>' : ''}
      ${r.refreshed ? '<p class="catalog-warn">승인 직전에 후보가 달라져 저장을 보류했어요. 새 목록을 확인하고 다시 승인하세요.</p>' : ''}
      ${r.error && !busy ? '<details class="catalog-warn"><summary>캐릭터 자동 탐색 실패 · 자세히 보기</summary>' + esc(r.error) + '</details>' : ''}
      ${r.stale ? '<p class="catalog-warn">60일간 원본 목록 변화가 없어요. 최근 출시 일정을 확인하세요.</p>' : ''}
      ${
        r.total
          ? `<p>원본 ${r.total}건 · 검사 전 등록 ${r.existing}건 · ${review ? '변경 후보 ' + candidates.length : '신규 ' + r.added.length + '건 · 갱신 ' + r.updated + '건'} · 보류 ${r.held.length}건</p>
        <p>출처 ${esc(origins.get(r.source) || r.source)} ${r.source === 'trickcal' ? ' · <a href="https://mediate1082.github.io/trickcal-guide/">원문 보기 ↗</a>' : ''}</p>
        ${evidence ? '<details><summary>출처별 탐색 결과</summary><ul>' + evidence + '</ul></details>' : ''}
        ${rows ? '<details ' + (review ? 'open' : '') + '><summary>변경 목록</summary><ul>' + rows + '</ul></details>' : ''}
        ${r.held.length ? '<details><summary>보류 사유 확인</summary><ul>' + r.held.map((h) => '<li>' + esc(h.name) + ' · ' + esc(h.reason) + '</li>').join('') + '</ul></details>' : ''}
        ${r.missing.length ? '<details><summary>원본에 없거나 매칭되지 않은 기존 항목 ' + r.missing.length + '건 · 기존 정보 유지</summary>' + esc(r.missing.join(', ')) + '</details>' : ''}`
          : ''
      }
      <div class="catalog-row">
        ${!busy && review ? button('apply', candidates.length ? '후보 ' + candidates.length + '건 승인 및 등록' : '자동 갱신 승인', true) : ''}
        ${!busy && !game.isActive && !review && !el('catalog-pick').value.endsWith('/support') ? button('paste', '이름 붙여넣기', true) : ''}
        ${!busy && p?.enabled ? button('sync', '지금 동기화', game.isActive) : ''}
        ${!busy ? button('preview', r.error ? '다시 찾기' : '캐릭터 찾기', !p) : ''}
        ${canResume ? button('resume', '마지막 승인 도감으로 재개') : ''}
        ${!busy && p?.enabled && !review ? button('audit', '이미지 검사·복구') : ''}
        ${busy || p?.enabled ? button('pause', p?.request === 'preview' ? '탐색 중지' : '자동화 중지') : ''}
        ${button('manual', '캐릭터 직접 등록')}
        ${!game.isActive ? button('radar', '신작 대시보드로') : ''}
      </div>`
    const box = el('catalog-next')
    if (box) updateNext(game, box)
  }
  function pick() {
    const p = selected()
    el('catalog-url').value = p?.sources[0] || ''
    el('catalog-backup').value = p?.sources[1] || ''
    render()
  }
  async function refresh(list, focus) {
    const seq = ++version
    clearTimeout(timer)
    if (list) games = list
    const { data, error } = await db.from('CharacterSync').select('*')
    if (seq !== version) return
    const choice = focus || el('catalog-pick').value
    profiles = data || []
    el('catalog-summary').textContent = error
      ? '자동화 DB 연결을 확인해 주세요'
      : '자동 ' +
        profiles.filter((p) => p.enabled).length +
        ' · 처리 대기 ' +
        profiles.filter((p) => p.request).length +
        ' · 확인 필요 ' +
        profiles.filter(attention).length
    const tasks = el('catalog-tasks')
    tasks.replaceChildren()
    for (const p of profiles.filter(attention)) {
      const game = games.find((g) => g.id === p.game_id)
      if (!game) continue
      const b = document.createElement('button')
      b.className = 'btn-sm btn-gray'
      b.textContent = game.nameKo + (p.kind === 'support' ? ' 서포트' : '') + ' · ' + status(p)
      b.onclick = () => {
        el('catalog-pick').value = key(p)
        pick()
      }
      tasks.append(b)
    }
    const opts = games.flatMap((g) =>
      [g.id + '/character', ...(g.slug === 'umamusume' ? [g.id + '/support'] : [])].map((id) => {
        const p = profiles.find((p) => key(p) === id)
        return (
          '<option value="' +
          esc(id) +
          '">' +
          esc(g.nameKo) +
          (id.endsWith('/support') ? ' · 서포트' : '') +
          ' — ' +
          (p ? status(p) : '미설정') +
          '</option>'
        )
      }),
    )
    el('catalog-pick').innerHTML = opts.join('')
    if (choice && [...el('catalog-pick').options].some((o) => o.value === choice))
      el('catalog-pick').value = choice
    if (
      list ||
      focus ||
      (!el('catalog-url').matches(':focus') &&
        !el('catalog-backup').matches(':focus') &&
        !el('catalog-config').open)
    )
      pick()
    else render()
    if (el('section-radar').classList.contains('active')) radar.render()
    if (profiles.some((p) => p.request || Date.parse(p.lease_until) > Date.now()))
      timer = setTimeout(() => refresh(), radar.connected ? 10000 : 60000)
  }
  function open(id) {
    el('catalog-pick').value = id + '/character'
    pick()
    el('catalog-panel').scrollIntoView({ block: 'start' })
  }
  const normalize = (value) =>
    String(value || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, '')
  function existing(info) {
    const names = [info.nameKo, info.nameEn].map(normalize).filter(Boolean)
    return games.find((g) => names.includes(normalize(g.nameKo)) || names.includes(normalize(g.nameEn)))
  }
  // Keep suggested addresses stable when the dashboard is reopened.
  function address(info) {
    const base = String(info.slug || info.nameEn || info.nameKo)
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 60)
      .replace(/^-|-$/g, '')
    const store = info.url?.match(/^https:\/\/store\.steampowered\.com\/app\/(\d+)/)?.[1]
    let code = 0
    for (const c of normalize(info.nameKo)) code = (Math.imul(31, code) + c.codePointAt(0)) >>> 0
    const fallback = store ? 'steam-' + store : 'game-' + code.toString(36)
    const root = base.length >= 2 && !reserved.has(base) ? base : fallback
    const used = new Set(games.map((g) => g.slug))
    let slug = root
    for (let i = 2; used.has(slug); i++)
      slug = root.slice(0, 59 - String(i).length).replace(/-$/, '') + '-' + i
    return slug
  }
  const reserved = new Set(['bulk', 'price', 'register', 'umamusume-support'])
  const suggested = (x) => {
    const clean = (v) =>
      String(v || '')
        .replace(/['’]/g, '’')
        .replace(/"/g, '”')
        .replace(/[<>\x00-\x1f]/g, ' ')
        .trim()
    const nameKo = clean(x.nameKo)
    const nameEn = clean(x.nameEn) || nameKo
    // Other radar images are website assets, often a favicon. Let the store worker resolve them.
    const imageUrl = /^https:\/\/is[1-9](?:-ssl)?\.mzstatic\.com\/[A-Za-z0-9_/.~+=-]{1,970}$/.test(x.icon)
      ? x.icon
      : ''
    return { nameKo, nameEn, imageUrl, emoji: '🎮', slug: address({ ...x, nameKo, nameEn }) }
  }
  async function showGame(id) {
    selectedCharGameId = id
    await showSection('games', id + '/character')
    open(id)
  }
  function updateForm() {
    const nameKo = el('new-game-nameko').value.trim()
    const nameEn = el('new-game-nameen').value.trim()
    const slug = el('new-game-slug')
    slug.placeholder = nameKo || nameEn ? address({ nameKo, nameEn }) : '자동 생성'
    el('catalog-submit').textContent = el('catalog-auto').checked
      ? '비공개 등록 후 캐릭터 찾기'
      : '비공개 등록 후 직접 입력'
    el('catalog-create-error').textContent = ''
  }
  function resetForm() {
    document.querySelectorAll('[id^="new-game-"]').forEach((i) => {
      i.value = ''
    })
    el('catalog-auto').checked = true
    el('catalog-options').open = false
    updateForm()
  }
  function editSuggestion(item) {
    if (
      [...document.querySelectorAll('[id^="new-game-"]')].some((i) => i.value) &&
      !confirm('작성 중인 게임 정보를 교체할까요?')
    )
      return
    resetForm()
    const info = suggested(item)
    for (const [field, value] of Object.entries({
      nameko: info.nameKo,
      nameen: info.nameEn,
      slug: info.slug,
      image: info.imageUrl,
      emoji: info.emoji,
    }))
      el('new-game-' + field).value = value
    el('catalog-options').open = true
    updateForm()
    showSection('games')
    el('catalog-create').scrollIntoView({ block: 'start' })
  }
  let creating = false
  async function create(btn, item = null) {
    if (creating) return
    const errorBox = item ? btn.closest('article').querySelector('[role=alert]') : el('catalog-create-error')
    const complain = (message) => {
      errorBox.textContent = message
    }
    const value = (id) => el('new-game-' + id).value.trim()
    const nameKo = value('nameko')
    const nameEn = value('nameen') || nameKo
    const info = item
      ? suggested(item)
      : {
          nameKo,
          nameEn,
          slug: value('slug').toLowerCase() || address({ nameKo, nameEn }),
          emoji: value('emoji') || '🎮',
          imageUrl: value('image'),
        }
    if (!info.nameKo) return complain('게임 이름을 입력해 주세요.')
    const known = existing(info)
    if (known) {
      if (!item) complain('이미 등록된 게임이에요. 아래에서 캐릭터 설정을 이어가세요.')
      return showGame(known.id)
    }
    if (
      !/^[a-z0-9][a-z0-9-]{0,59}$/.test(info.slug) ||
      reserved.has(info.slug) ||
      games.some((g) => g.slug === info.slug)
    ) {
      el('catalog-options').open = true
      return complain('다른 거래소 주소를 입력하세요. 영문 소문자, 숫자, 하이픈을 쓸 수 있어요.')
    }
    const preview = !!item || el('catalog-auto').checked
    const urls = !item && preview ? inputs('new-game-') : []
    if ((info.imageUrl && !/^https:\/\//.test(info.imageUrl)) || urls.some((u) => !/^https:\/\//.test(u)))
      return complain('아이콘과 도감 주소는 https://로 시작해야 해요. 비워도 괜찮아요.')
    if (Object.values(info).some((v) => /[<>"'\\\x00-\x1f]/.test(v)))
      return complain('이름과 아이콘에서 따옴표나 꺾쇠를 빼 주세요.')
    const label = btn.textContent
    creating = btn.disabled = true
    btn.textContent = '등록 중…'
    complain('')
    try {
      const { data, error } = await db.rpc('rl_catalog_create', {
        info,
        servers: item
          ? ['통합']
          : value('servers')
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
        urls,
        preview,
      })
      if (error) {
        if (error.code === '23505') {
          await loadGames()
          const game = existing(info)
          if (game) return showGame(game.id)
          return item
            ? alert('주소가 겹쳐요. 정보 수정 후 등록에서 주소를 변경해 주세요.')
            : complain('이 주소는 이미 사용 중이에요. 다른 주소를 입력해 주세요.')
        }
        return complain('게임 등록 실패 · ' + error.message)
      }
      if (!item) resetForm()
      if (preview) await showGame(data)
      else {
        await loadGames(data + '/character')
        await manual(data)
      }
    } finally {
      creating = btn.disabled = false
      btn.textContent = label
      if (!item) updateForm()
    }
  }
  el('catalog-create').addEventListener('input', updateForm)
  async function manual(id) {
    document.querySelector('[onclick="showSection(\'characters\')"]').click()
    await catalog.selectReady
    el('char-game-select').value = id
    selectedCharGameId = id
    document
      .querySelectorAll('#char-game-filter button')
      .forEach((b, i) => b.classList.toggle('active', allGames[i]?.id === id))
    await loadCharsForGame()
    el('new-char-name').focus()
  }
  async function handle(event) {
    const btn = event.target.closest('[data-action]')
    if (!btn) return
    const action = btn.dataset.action
    const [g, k] = el('catalog-pick').value.split('/')
    const p = selected()
    if (action === 'radar') return showSection('radar')
    if (action === 'paste') {
      const dialog = el('catalog-paste')
      dialog.dataset.game = g
      el('catalog-paste-title').textContent = games.find((game) => game.id === g).nameKo + ' · 캐릭터 등록'
      el('catalog-names').value = ''
      el('catalog-paste-error').textContent = ''
      dialog.showModal()
      return
    }
    if (action === 'manual') return manual(g)
    if (action === 'publish') {
      const { count, error } = await db
        .from('Character')
        .select('id', { count: 'exact', head: true })
        .eq('gameId', g)
        .eq('isActive', true)
      if (error || !count) return alert('활성 캐릭터를 먼저 등록하세요.')
      if (!confirm('활성 캐릭터 ' + count + '건을 확인했어요. 거래소에 공개할까요?')) return
      return toggleGame(g, false)
    }
    if (
      action === 'preview' &&
      p?.enabled &&
      !confirm('다시 승인할 때까지 자동 갱신이 중지돼요. 계속할까요?')
    )
      return
    if (
      action === 'resume' &&
      !confirm('현재 미리보기를 닫고 마지막으로 승인한 도감에서 자동 수집을 재개할까요?')
    )
      return
    if (action === 'apply' && JSON.stringify(inputs('catalog-')) !== JSON.stringify(p.sources))
      return alert('주소가 변경됐어요. 도감 탐색 · 미리보기를 다시 실행하세요.')
    if (action === 'apply' && !confirm('출처와 항목을 확인하셨나요? 검증된 항목을 반영하고 매일 갱신해요.'))
      return
    btn.disabled = true
    try {
      const { error } = await db.rpc('rl_catalog_request', {
        g,
        k,
        action,
        urls: inputs('catalog-'),
        expected: p?.result.token || '',
      })
      if (error) return alert(error.message)
      el('catalog-config').open = false
      await refresh(null, g + '/' + k)
    } finally {
      btn.disabled = false
    }
  }
  el('catalog-paste').addEventListener('cancel', (e) => {
    if (el('catalog-add-names').disabled) e.preventDefault()
  })
  el('catalog-add-names').onclick = async function () {
    const dialog = el('catalog-paste')
    const gameId = dialog.dataset.game
    const complain = (msg) => {
      el('catalog-paste-error').textContent = msg
    }
    const names = el('catalog-names')
      .value.split(/[\n,]/)
      .map((n) => n.trim())
      .filter(Boolean)
    if (!names.length || names.length > 200) return complain('한 번에 1~200명까지 입력해 주세요.')
    if (names.some((n) => n.length > 150 || /[<>"'`\\\x00-\x1f]/.test(n)))
      return complain('이름은 150자 이내로 입력하고 따옴표, 꺾쇠, 역슬래시를 빼 주세요.')
    this.disabled = dialog.querySelector('.btn-gray').disabled = true
    try {
      const { data, error, count } = await db
        .from('Character')
        .select('nameKo,sortOrder', { count: 'exact' })
        .eq('gameId', gameId)
      if (error || count > data.length)
        return complain('기존 캐릭터를 모두 확인할 수 없어요. 캐릭터 직접 등록을 이용해 주세요.')
      const norm = (n) => n.normalize('NFKC').trim().toLowerCase()
      const seen = new Set(data.map((c) => norm(c.nameKo)))
      const added = names.filter((n) => {
        if (seen.has(norm(n))) return false
        seen.add(norm(n))
        return true
      })
      if (!added.length) return complain('모두 이미 등록된 이름이에요.')
      const order = data.reduce((m, c) => Math.max(m, c.sortOrder || 0), 0)
      const now = new Date().toISOString()
      const { error: failure } = await db.from('Character').insert(
        added.map((nameKo, i) => ({
          id: crypto.randomUUID(),
          gameId,
          nameKo,
          nameEn: nameKo,
          kind: 'character',
          tier: '',
          isLimited: false,
          basePrice: 0,
          isActive: true,
          sortOrder: order + i + 1,
          createdAt: now,
          updatedAt: now,
        })),
      )
      if (failure) return complain('캐릭터 등록 실패 · ' + failure.message)
      dialog.close()
      await refresh(null, gameId + '/character')
    } finally {
      this.disabled = dialog.querySelector('.btn-gray').disabled = false
    }
  }
  el('catalog-details').addEventListener('click', handle)
  function progress(id) {
    const p = profiles.find((p) => p.game_id === id && p.kind === 'character')
    return p ? status(p) : '캐릭터 설정'
  }
  return { open, create, pick, refresh, existing, showGame, editSuggestion, progress }
})()
