// Uses the signed-in admin session. Only the worker can apply remote data.
const catalog = (() => {
  const el = (id) => document.getElementById(id)
  const esc = (v) =>
    String(v ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    )
  const inputs = (prefix) => [el(prefix + 'url').value.trim(), el(prefix + 'backup').value.trim()].filter(Boolean)
  let games = [],
    profiles = [],
    timer,
    version = 0
  const origins = new Map(
    Object.entries({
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
    p.request ? Date.now() - Date.parse(p.due) > 3600000 : p.enabled && Date.now() - Date.parse(p.due) > 86400000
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
          ? '실패'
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
    el('catalog-details').innerHTML = `
      <div class="catalog-row"><strong>${esc(game.nameKo)} · ${p ? status(p) : '미설정'}</strong>
      <span>${p?.checked ? '최근 확인 ' + new Date(p.checked).toLocaleString('ko-KR') : ''}</span></div>
      ${busy ? '<p>' + labels[p.request || 'sync'] + ' 요청을 받았어요. 수집기가 처리하면 자동으로 갱신돼요.</p>' : ''}
      ${p && stalled(p) ? '<p class="catalog-warn">수집기가 예정 시각을 넘겼어요. 실행 환경을 확인해 주세요.</p>' : ''}
      ${r.refreshed ? '<p class="catalog-warn">승인 직전에 후보가 달라져 저장을 보류했어요. 새 목록을 확인하고 다시 승인하세요.</p>' : ''}
      ${r.error ? '<p class="catalog-warn">' + esc(r.error) + '</p>' : ''}
      ${r.stale ? '<p class="catalog-warn">60일간 원본 목록 변화가 없어요. 최근 출시 일정을 확인하세요.</p>' : ''}
      ${
        r.total
          ? `<p>원본 ${r.total}건 · 검사 전 등록 ${r.existing}건 · ${review ? '변경 후보 ' + candidates.length : '신규 ' + r.added.length + '건 · 갱신 ' + r.updated + '건'} · 보류 ${r.held.length}건</p>
        <p>출처 ${esc(origins.get(r.source) || r.source)} ${r.source === 'trickcal' ? ' · <a href="https://mediate1082.github.io/trickcal-guide/">원문 보기 ↗</a>' : ''}</p>
        ${rows ? '<details ' + (review ? 'open' : '') + '><summary>변경 목록</summary><ul>' + rows + '</ul></details>' : ''}
        ${r.held.length ? '<details><summary>보류 사유 확인</summary><ul>' + r.held.map((h) => '<li>' + esc(h.name) + ' · ' + esc(h.reason) + '</li>').join('') + '</ul></details>' : ''}
        ${r.missing.length ? '<details><summary>원본에 없거나 매칭되지 않은 기존 항목 ' + r.missing.length + '건 · 기존 정보 유지</summary>' + esc(r.missing.join(', ')) + '</details>' : ''}`
          : ''
      }
      <div class="catalog-row">
        ${!busy && review ? button('apply', '검증 통과분 등록 · 매일 자동 갱신', true) : ''}
        ${!busy && p?.enabled ? button('sync', '지금 동기화', true) : ''}
        ${!busy ? button('preview', '도감 탐색 · 미리보기', !p) : ''}
        ${canResume ? button('resume', '마지막 승인 도감으로 재개') : ''}
        ${!busy && p?.enabled && !review ? button('audit', '이미지 검사·복구') : ''}
        ${busy || p?.enabled ? button('pause', '자동화 중지') : ''}
        ${button('manual', '캐릭터 직접 등록')}
        ${!game.isActive && !busy ? button('publish', '거래소 공개') : ''}
      </div>`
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
    const choice = focus || el('catalog-pick').value
    const { data, error } = await db.from('CharacterSync').select('*')
    if (seq !== version) return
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
    if (profiles.some((p) => p.request || Date.parse(p.lease_until) > Date.now()))
      timer = setTimeout(() => refresh(), radar.connected ? 10000 : 60000)
  }
  function open(id) {
    el('catalog-pick').value = id + '/character'
    pick()
    el('catalog-panel').scrollIntoView({ block: 'start' })
  }
  async function create(btn) {
    const value = (id) => el('new-game-' + id).value.trim()
    const info = {
      nameKo: value('nameko'),
      nameEn: value('nameen'),
      slug: value('slug').toLowerCase(),
      emoji: value('emoji'),
      imageUrl: value('image'),
    }
    if (!info.nameKo || !info.nameEn || !/^[a-z0-9][a-z0-9-]{0,59}$/.test(info.slug))
      return alert('게임 이름과 영문 소문자·숫자·하이픈으로 된 주소를 확인하세요.')
    if (games.some((g) => g.slug === info.slug)) return alert('이미 등록된 게임 주소예요.')
    btn.disabled = true
    try {
      const preview = el('catalog-auto').checked
      const { data, error } = await db.rpc('rl_catalog_create', {
        info,
        servers: value('servers').split(','),
        urls: inputs('new-game-'),
        preview,
      })
      if (error) return alert('게임 생성 실패 · ' + error.message)
      document.querySelectorAll('[id^="new-game-"]').forEach((i) => (i.value = ''))
      await loadGames(data + '/character')
      if (preview) open(data)
      else await manual(data)
    } finally {
      btn.disabled = false
    }
  }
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
    if (action === 'preview' && p?.enabled && !confirm('다시 승인할 때까지 자동 갱신이 중지돼요. 계속할까요?'))
      return
    if (action === 'resume' && !confirm('현재 미리보기를 닫고 마지막으로 승인한 도감에서 자동 수집을 재개할까요?'))
      return
    if (action === 'apply' && JSON.stringify(inputs('catalog-')) !== JSON.stringify(p.sources))
      return alert('주소가 변경됐어요. 도감 탐색 · 미리보기를 다시 실행하세요.')
    if (action === 'apply' && !confirm('출처와 항목을 확인하셨나요? 검증된 항목을 반영하고 매일 갱신해요.')) return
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
  el('catalog-details').addEventListener('click', handle)
  return { open, create, pick, refresh }
})()
