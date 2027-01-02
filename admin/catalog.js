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
      stellasora: '스텔라 소라 · 한국어 이름, 모집 일정과 기본 초상 대조',
      silverpalace: '실버 팰리스 · 출시 명단, 한국어 도감, 플레이 가능 캐릭터 대조',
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
  const selected = () => profiles.find((p) => key(p) === choice)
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
  let choice = '',
    filter = 'all'
  const search = el('catalog-search')
  const visibility = el('catalog-visibility')
  const tasks = el('catalog-tasks')
  const filters = {
    all: '전체',
    approve: '승인 대기',
    error: '오류',
    hold: '보류',
    running: '처리 중',
    ok: '정상',
    off: '수동',
  }
  const retrying = (p) => p?.result.recovery?.state === 'retry' && (p.enabled || !!p.request) && !stalled(p)
  const diagnostics = {
    network: '외부 서버가 응답하지 않거나 요청을 제한했어요.',
    images: '일부 캐릭터 이미지를 확인하지 못했어요.',
    source: '도감 형식이나 캐릭터 목록을 확인해야 해요.',
    config: '도감 주소나 수집기 연결 설정을 확인해야 해요.',
    storage: '수집 결과를 저장하지 못했어요.',
    unknown: '수집을 끝내지 못했어요.',
  }
  const diagnostic = (p) =>
    p.result.error?.includes('한국어 이름과 이미지가 있는 목록을 못 찾았어요')
      ? '한국어 이름과 이미지가 함께 있는 캐릭터 목록을 찾지 못했어요.'
      : diagnostics[p.result.recovery?.reason] || diagnostics.unknown
  const busyNow = (p) => !!p?.request || Date.parse(p?.lease_until) > Date.now()
  const category = (p) => {
    if (!p) return 'off'
    if (stalled(p)) return 'error'
    if (busyNow(p) || retrying(p)) return 'running'
    const r = p.result
    if (r.recovery?.state === 'retry') return 'off'
    if (r.error) return 'error'
    if (r.mode === 'preview' && r.token) return 'approve'
    if (r.recovery?.state === 'inspect') return 'error'
    if (r.held?.length || r.stale || r.mode === 'preview') return 'hold'
    return p.enabled ? 'ok' : 'off'
  }
  const status = (p) => {
    if (!p) return '미설정'
    if (stalled(p)) return '실행 지연'
    if (retrying(p)) return p.result.recovery.reason === 'source' ? '재탐색 예정' : '자동 복구 중'
    if (busyNow(p)) return Date.parse(p.lease_until) > Date.now() ? '처리 중' : '대기 중'
    if (category(p) === 'error') return '점검 필요'
    if (category(p) === 'ok' && p.result.recovered) return '복구 완료'
    if (category(p) === 'hold')
      return p.result.held?.length
        ? '보류 ' + p.result.held.length
        : p.result.stale
          ? '출처 확인'
          : '후보 없음'
    return category(p) === 'off' ? '중지' : filters[category(p)]
  }
  const flag = (p) => '<span class="catalog-flag" data-kind="' + category(p) + '">' + status(p) + '</span>'
  for (const [value, label] of Object.entries(filters)) {
    const b = document.createElement('button')
    b.dataset.filter = value
    b.innerHTML = label + ' <span></span>'
    b.onclick = () => {
      filter = value
      listGames()
    }
    el('catalog-filters').append(b)
  }
  search.oninput = visibility.onchange = () => listGames()
  const reset = () => {
    filter = 'all'
    search.value = ''
    visibility.value = ''
  }
  let failed = false
  function gameIcon(slot, game) {
    const fallback = () => {
      slot.textContent = game.emoji || '✦'
    }
    if (/^https:\/\//.test(game.imageUrl)) {
      const img = new Image()
      img.alt = ''
      img.loading = 'lazy'
      img.referrerPolicy = 'no-referrer'
      img.onerror = fallback
      img.src = game.imageUrl
      slot.append(img)
    } else fallback()
  }
  const panel = el('catalog-panel')
  const decisions = el('catalog-decisions')
  const issues = el('catalog-issues')
  const needsReview = (p) =>
    (p?.result.held || []).filter((h) => h.reason !== '출시 예정' && !/이미지/.test(h.reason))
  function view(name) {
    panel.dataset.view = name
    el('catalog-title').hidden = name !== 'inbox'
    el('catalog-back').hidden = name === 'inbox'
    el('catalog-all').hidden = name === 'all'
    el('catalog-refresh').hidden = name === 'inbox' && !failed
    el('catalog-inbox').hidden = name !== 'inbox'
    el('catalog-filters').hidden = name !== 'all'
    panel.querySelector('.catalog-layout').hidden = name === 'inbox'
    panel.querySelector('.catalog-layout > div').hidden = name !== 'all'
    el('catalog-connection').hidden = name !== 'all'
  }
  function home() {
    view('inbox')
    reset()
    listGames()
  }
  el('catalog-back').onclick = () => {
    home()
    el('catalog-title').focus()
  }
  function browse(kind) {
    view('all')
    reset()
    filter = kind
    listGames()
    el('catalog-filters').querySelector('[aria-pressed=true]').focus()
  }
  el('catalog-all').onclick = () => browse('all')
  issues.onclick = () => browse('error')
  function reviewLabel(items) {
    const first = items[0]
    if (items.length > 1) return '캐릭터 ' + items.length + '건의 이름과 등록 여부 확인'
    const label = /중복|충돌|일치/.test(first.reason)
      ? '중복 여부 확인'
      : /한국어|이름|표기/.test(first.reason)
        ? '한국어 이름 확인'
        : '캐릭터 정보 확인'
    return first.name + ' · ' + label
  }
  function decision({ game, p, kind, id }) {
    if (busyNow(p) || retrying(p)) return
    if (kind === 'approve') {
      const candidates = p.result.candidates || []
      if (candidates.length === 1) {
        const [item] = candidates
        return item.name + (item.update ? ' · 정보 변경 검토' : ' · 신규 등록 검토')
      }
      return candidates.length ? '등록 후보 ' + candidates.length + '건 검토' : '자동 수집 승인 여부 결정'
    }
    if (!game.isActive && id.endsWith('/character') && kind !== 'error') return '비공개 거래소 설정 이어가기'
    const items = needsReview(p)
    if (items.length) return reviewLabel(items)
  }
  function renderInbox(entries) {
    const jobs = entries.map((entry) => ({ ...entry, label: decision(entry) })).filter((job) => job.label)
    for (const [tab, name, key, icon] of [
      ['servers', '서버', 'serverPending', 'server'],
      ['currencies', '재화', 'currencyPending', 'gem'],
    ]) {
      const waiting = games.filter((g) => inventorySummary[g.id]?.[key])
      if (!waiting.length) continue
      const total = waiting.reduce((sum, g) => sum + inventorySummary[g.id][key], 0)
      const game = waiting[0]
      jobs.push({
        id: 'inventory/' + tab,
        tab,
        icon,
        game,
        name: name + ' 후보 ' + total + '건',
        label: waiting.length === 1 ? game.nameKo : waiting.length + '개 게임에서 승인 대기 중',
        multiple: waiting.length > 1,
      })
    }
    const count = entries.filter((e) => e.kind === 'error').length
    issues.hidden = failed || !count
    issues.textContent = '수집 오류 ' + count + '건 보기 ›'
    const title = el('catalog-title')
    title.textContent = '확인할 일'
    if (failed || !jobs.length) {
      decisions.textContent = failed
        ? '목록을 불러오지 못했어요. 새로고침해 주세요.'
        : '지금은 승인하거나 확인할 일이 없어요.'
      return
    }
    const badge = document.createElement('span')
    badge.textContent = jobs.length
    title.append(' ', badge)
    const current = decisions.querySelector('button:focus')?.dataset.key
    const rows = jobs.map(({ id, name, game, label, tab, icon, multiple }) => {
      const b = document.createElement('button')
      b.dataset.key = id
      b.innerHTML =
        '<span class="catalog-icon" aria-hidden="true"></span><span><strong>' +
        esc(name) +
        '</strong><small>' +
        esc(label) +
        '</small></span><span aria-hidden="true">확인하기</span>'
      if (tab) b.firstChild.innerHTML = adminUI.ic(icon)
      else gameIcon(b.firstChild, game)
      b.onclick = () => {
        if (tab) return showSection(tab, { gameId: game.id, review: multiple ? 'games' : 'candidates' })
        listGames(id)
        el('catalog-back').focus()
      }
      return b
    })
    decisions.replaceChildren(...rows)
    if (current) rows.find((b) => b.dataset.key === current)?.focus({ preventScroll: true })
  }
  function listGames(focus = '', keep = false) {
    const byId = new Map(profiles.map((p) => [key(p), p]))
    const order = Object.keys(filters)
    const entries = games
      .flatMap((game) =>
        (game.slug === 'umamusume' ? ['character', 'support'] : ['character']).map((kind) => {
          const id = game.id + '/' + kind,
            p = byId.get(id)
          return {
            id,
            game,
            p,
            kind: category(p),
            name: game.nameKo + (kind === 'support' ? ' · 서포트' : ''),
          }
        }),
      )
      .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
    if (focus && entries.some((x) => x.id === focus)) {
      view('one')
      choice = focus
      reset()
    }
    if (
      failed ||
      panel.dataset.view === 'inbox' ||
      (panel.dataset.view === 'one' && !entries.some((e) => e.id === choice))
    ) {
      view('inbox')
      choice = ''
      rememberGame('games', null)
      tasks.replaceChildren()
      el('catalog-details').replaceChildren()
      el('catalog-config').open = false
      renderInbox(entries)
      return
    }
    const query = normalize(search.value)
    const matches = entries.filter(
      ({ game, name }) =>
        (!visibility.value || game.isActive === (visibility.value === 'public')) &&
        [name, game.nameEn, game.slug].some((v) => normalize(v).includes(query)),
    )
    const show = (kind) => (kind === 'all' ? matches : matches.filter((x) => x.kind === kind))
    // A completed job stays selected even if it has just moved to another status.
    if (keep && matches.some((x) => x.id === choice) && !show(filter).some((x) => x.id === choice))
      filter = 'all'
    for (const b of el('catalog-filters').children) {
      b.setAttribute('aria-pressed', filter === b.dataset.filter)
      b.firstElementChild.textContent = failed ? '–' : show(b.dataset.filter).length
    }
    const visible = failed ? [] : show(filter)
    const old = tasks.querySelector('[aria-pressed=true]')?.dataset.key
    if (!visible.some((x) => x.id === choice)) choice = visible[0]?.id || ''
    const scroll = tasks.scrollTop
    const fragment = document.createDocumentFragment()
    for (const { id, p, game, name } of visible) {
      const b = document.createElement('button')
      b.dataset.key = id
      b.setAttribute('aria-pressed', choice === id)
      b.innerHTML =
        '<span class="catalog-icon" aria-hidden="true"></span><span>' + esc(name) + '</span>' + flag(p)
      gameIcon(b.firstChild, game)
      b.onclick = () => {
        if (choice === id) return
        choice = id
        for (const row of tasks.children) row.setAttribute('aria-pressed', row === b)
        pick()
      }
      fragment.append(b)
    }
    tasks.replaceChildren(fragment)
    tasks.scrollTop = scroll
    const current = tasks.querySelector('[aria-pressed=true]')
    if (current && (old !== choice || focus)) {
      const top = current.getBoundingClientRect().top - tasks.getBoundingClientRect().top
      if (top < 0 || top + current.offsetHeight > tasks.clientHeight) tasks.scrollTop += top
    }
    el('catalog-summary').textContent = failed
      ? ''
      : visible.length + (filter === 'all' ? '개 목록 · 승인 대기와 오류부터 표시' : '개 목록')
    el('catalog-config').hidden = !choice
    if (!choice) {
      rememberGame('games', null)
      el('catalog-details').innerHTML =
        '<div class="catalog-empty"><p>' +
        (failed
          ? '수집 상태를 불러오지 못했어요. 새로고침해 주세요.'
          : !entries.length
            ? '위에서 게임을 먼저 등록해 주세요.'
            : '조건에 맞는 게임이 없어요.') +
        '</p>' +
        (!failed && entries.length ? button('reset', '필터 초기화') : '') +
        '</div>'
      return
    }
    if (choice !== old || focus || !el('catalog-config').open) pick(choice !== old)
    else render()
  }
  function pick(changed = true) {
    rememberGame('games', choice.split('/')[0])
    const p = selected()
    if (changed) el('catalog-config').open = false
    el('catalog-url').value = p?.sources[0] || ''
    el('catalog-backup').value = p?.sources[1] || ''
    render(changed)
  }
  async function refresh(list, focus) {
    const seq = ++version
    clearTimeout(timer)
    if (list) games = list
    const { data, error } = await db.from('CharacterSync').select('*')
    if (seq !== version) return
    profiles = data || []
    failed = !!error
    listGames(focus, true)
    if (el('section-games').classList.contains('active')) loadGameSummary()
    if (el('section-radar').classList.contains('active')) radar.render()
    if (profiles.some((p) => busyNow(p) || retrying(p))) {
      const pending = profiles.some((p) => busyNow(p) && (!retrying(p) || Date.parse(p.due) <= Date.now()))
      timer = setTimeout(() => refresh(), pending && radar.connected ? 10000 : 60000)
    }
  }
  function open(id) {
    listGames(id + '/character')
    el('game-tabs').scrollIntoView({ block: 'start' })
  }
  const tips = (reason, enabled) => {
    if (reason === '출시 예정') return '출시 전에는 등록하지 않아요. 출시일 이후 다시 수집할 때 확인해요.'
    if (/이미지/.test(reason))
      return enabled
        ? '기존 캐릭터는 이미지 검사·복구를 누르세요. 새 캐릭터는 수집 도구에서 지금 동기화를 누르세요.'
        : '이미지가 있는 도감에서 다시 찾거나 캐릭터를 직접 등록하세요.'
    if (/중복|충돌|불일치|일치/.test(reason))
      return '기존 캐릭터의 이름과 등급을 비교하세요. 같은 캐릭터라면 추가하지 않아도 돼요.'
    if (/이름|한국어|표기/.test(reason)) return '공식 한국어 이름을 확인하고 누락된 캐릭터만 직접 등록하세요.'
    return '출처와 등록 목록을 비교한 뒤 누락된 캐릭터만 직접 등록하세요.'
  }
  const stamp = (date) =>
    new Date(date).toLocaleString('ko-KR', {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Seoul',
    })
  function nextStep(game, p, kind) {
    const r = p?.result || {},
      n = r.candidates?.length || 0
    const guide = (title, help, actions = '') =>
      '<strong>' + title + '</strong><p>' + help + '</p><div class="catalog-row">' + actions + '</div>'
    if (retrying(p) && r.recovery.reason === 'source')
      return guide(
        '공개 도감을 다시 찾을 예정이에요',
        '이름과 초상을 확인할 수 있는 목록이 아직 없어요. ' +
          stamp(p.due) +
          '부터 다시 찾아요. 게임을 다시 등록할 필요는 없어요.',
        button('pause', '재탐색 중지'),
      )
    if (retrying(p))
      return guide(
        r.recovery.reason === 'images' ? '이미지를 다시 확인할 예정이에요' : '자동으로 다시 시도해요',
        diagnostic(p) +
          ' ' +
          (Date.parse(p.due) > Date.now()
            ? stamp(p.due) + '부터 순서대로 다시 확인해요.'
            : '수집 순서를 기다리고 있어요.') +
          ' 직접 재시도할 필요가 없어요.',
        p.request ? button('pause', '재시도 중지') : '',
      )
    if (busyNow(p))
      return guide(
        stalled(p)
          ? '처리가 지연되고 있어요'
          : p.request === 'preview'
            ? '도감에서 캐릭터를 찾고 있어요'
            : (labels[p.request || 'sync'] || '수집') + ' 진행 중',
        stalled(p)
          ? '수집기 연결 상태를 확인하세요. 계속 지연되면 중지 후 다시 요청하세요.'
          : p.request === 'preview' && p.kind === 'character'
            ? '서버와 재화도 함께 요청했어요. 위 탭에서 각각 확인할 수 있어요.'
            : '완료되면 결과가 자동으로 표시돼요. 화면을 닫거나 다른 게임을 관리해도 괜찮아요.',
        button('pause', p.request === 'preview' ? '도감 탐색 중지' : '자동화 중지'),
      )
    if (kind === 'approve')
      return guide(
        r.rediscovered
          ? '새 수집 방법을 확인해 주세요'
          : r.refreshed
            ? '후보가 바뀌었어요. 다시 확인해 주세요.'
            : n
              ? '등록 후보 ' + n + '건을 확인해 주세요'
              : '자동 갱신을 승인해 주세요',
        (r.rediscovered
          ? '기존 도감을 읽지 못해 다른 방법을 찾았어요. 승인 전까지 기존 명단은 유지돼요. '
          : '') +
          (r.recipe?.by === 'filename'
            ? '초상 파일명에서 이름을 가져왔어요. 실제 캐릭터인지 확인해 주세요. '
            : n
              ? '아래에서 이름과 이미지, 출처를 확인하세요. '
              : '변경할 캐릭터는 없어요. ') +
          '승인하면 매일 자동으로 갱신해요.' +
          (r.held?.length ? ' 보류 항목은 제외돼요.' : '') +
          (!game.isActive ? ' 거래소는 따로 공개해야 해요.' : ''),
        button('apply', n ? '후보 ' + n + '건 승인 및 등록' : '자동 갱신 승인', true),
      )
    if (kind === 'error' && !(panel.dataset.view === 'one' && !r.error && needsReview(p).length)) {
      if (r.error?.startsWith('신규 30% 초과'))
        return guide(
          '새 캐릭터가 많아 자동 등록을 보류했어요',
          esc(r.error) + '건이에요. 기존 명단은 유지돼요. 미리보기에서 이름과 등급을 확인한 뒤 승인하면 자동 수집이 다시 시작돼요.',
          button('preview', '등록 후보 미리보기', true),
        )
      const help = stalled(p) ? '수집이 지연되고 있어요.' : diagnostic(p)
      return guide(
        '수집기 점검이 필요해요',
        help +
          ' 기존 캐릭터는 유지돼요. 오류 보고서를 복사해 수정을 요청하세요.' +
          (p.enabled && Date.parse(p.due) > Date.now()
            ? ' 다음 자동 수집은 ' + stamp(p.due) + ' 예정이에요.'
            : ''),
        button('report', '오류 보고서 복사', true),
      )
    }
    if (panel.dataset.view === 'one' && needsReview(p).length) {
      const items = needsReview(p)
      const names = items.map((h) => esc(h.name)).join(', ')
      const comparisons = items
        .filter((h) => h.existingNames?.length)
        .map((h) => '수집한 이름 ' + esc(h.name) + ' / 등록된 이름 ' + esc(h.existingNames.join(', ')))
        .join('<br>')
      const guidance = items.every((h) => /이름|한국어|표기|중복|일치|충돌/.test(h.reason))
        ? '등록 목록에서 같은 캐릭터가 있는지 확인하세요. 없을 때만 공식 한국어 이름으로 추가하세요.'
        : '공식 도감과 등록 목록을 비교해 주세요. 정보가 확실하지 않으면 보류해 두세요.'
      return guide(
        esc(reviewLabel(items)),
        (items.length > 1 ? names + '<br>' : '') + (comparisons ? comparisons + '<br>' : '') + guidance,
        button('roster', '등록 목록 확인', true),
      )
    }
    if (r.held?.length) {
      const pending = r.held.filter((h) => h.reason !== '출시 예정')
      const image = pending.some((h) => /이미지/.test(h.reason))
      return guide(
        pending.length
          ? (pending.length === r.held.length ? '보류된 ' : '보류 ' + r.held.length + '건 중 ') +
              pending.length +
              '건을 확인해 주세요'
          : '출시까지 기다리면 돼요',
        pending.length
          ? (pending.length < r.held.length
              ? '출시 예정 ' + (r.held.length - pending.length) + '건은 기다려도 돼요. '
              : '') + '보류된 항목은 반영하지 않았어요. 기존 정보는 유지돼요.'
          : p.enabled
            ? '출시일이 지나면 자동으로 다시 확인해요.'
            : '출시일이 지나면 다시 찾아보세요.',
        pending.length
          ? button('held', '해결 방법 보기', true) +
              (image && p.enabled ? button('audit', '이미지 검사·복구') : '')
          : '',
      )
    }
    if (r.stale)
      return guide(
        '최근 출시 목록과 비교해 주세요',
        '60일 동안 원본에 변화가 없었어요. 누락된 캐릭터가 있으면 수집 주소를 확인하세요.',
        button('source', '수집 주소 확인', true),
      )
    if (r.mode === 'preview')
      return guide(
        '등록할 후보가 없어요',
        '출처를 확인하고 다시 찾거나 직접 등록하세요.',
        button('preview', '다시 찾기', true),
      )
    if (p?.enabled)
      return guide(
        r.recovered ? '자동 복구를 마쳤어요' : '지금은 할 일이 없어요',
        p.due ? '다음 자동 수집은 ' + stamp(p.due) + ' 예정이에요.' : '매일 새 캐릭터가 있는지 확인해요.',
      )
    if (p?.approved_slug === game.slug && p.approved_sources != null)
      return guide(
        '자동 수집이 중지됐어요',
        '마지막 승인 도감으로 다시 시작할 수 있어요.',
        button('resume', '자동 수집 재개', true),
      )
    return guide(
      '캐릭터 자동 수집을 시작할까요?',
      '도감에서 찾은 이름과 이미지를 확인한 뒤 승인하면 자동 수집이 시작돼요.',
      button('preview', '캐릭터 찾기', true),
    )
  }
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
    if (count > 0) {
      box.innerHTML =
        '<strong>거래소 공개 준비 완료 · 활성 캐릭터 ' +
        count +
        '명</strong><p>공개하면 판매글을 등록할 수 있어요. 공개 전에는 거래소가 검색에 노출되지 않아요.</p><div class="catalog-row">' +
        button('publish', '거래소 공개', true) +
        '</div>'
      const action = el('catalog-guide')
      if (category(selected()) === 'ok') action.hidden = true
      else action.querySelector('.btn-black')?.classList.replace('btn-black', 'btn-gray')
    } else box.remove()
  }
  function render(changed = false) {
    const p = selected(),
      r = p?.result || {}
    const game = games.find((g) => g.id === choice.split('/')[0])
    if (!game) {
      el('catalog-details').innerHTML = ''
      return
    }
    const busy = busyNow(p) || retrying(p)
    const canResume = !busy && !p?.enabled && p?.approved_slug === game.slug && p?.approved_sources != null
    const candidates = r.candidates || []
    const kind = category(p)
    const review = kind === 'approve'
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
    const evidence = (r.evidence || [])
      .map(({ label, url, count, status }) => {
        const name = /^https:\/\//i.test(url)
          ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(label) + ' ↗</a>'
          : esc(label)
        return '<li>' + name + ' · ' + (count ? esc(count) + '건' : esc(status)) + '</li>'
      })
      .join('')
    const held = r.held || []
    const reasons = new Map()
    for (const h of held) {
      const names = reasons.get(h.reason) || []
      names.push(h.name)
      reasons.set(h.reason, names)
    }
    const guide = nextStep(game, p, kind)
    const actions = (items) =>
      items
        .filter(([action]) => !guide.includes('data-action="' + action + '"'))
        .map(([action, label]) => button(action, label))
        .join('')
    const tools = actions([
      ...(!busy && p?.enabled
        ? [
            ['sync', '지금 동기화'],
            ['audit', '이미지 검사·복구'],
          ]
        : []),
      ...(!busy ? [['preview', '캐릭터 찾기']] : []),
      ...(canResume ? [['resume', '마지막 승인 도감으로 재개']] : []),
      ...(p?.enabled ? [['pause', '자동화 중지']] : []),
    ])
    const details = el('catalog-details')
    const simple = panel.dataset.view === 'one'
    const deciding = simple && !busy && ['hold', 'error'].includes(kind) && !r.error && needsReview(p).length
    const opened = changed ? [] : Array.from(details.querySelectorAll('details[open]'), (d) => d.id)
    const heldItems = Array.from(
      reasons,
      ([reason, names]) =>
        '<li><b>' +
        esc(reason) +
        ' · ' +
        names.length +
        '건</b><span>' +
        esc(names.join(', ')) +
        '</span><p>' +
        tips(reason, p?.enabled) +
        '</p></li>',
    ).join('')
    const showReasons = !changed && !!details.querySelector('[data-action="held"][aria-expanded=true]')
    const list = '<ul class="catalog-reasons">' + heldItems + '</ul>'
    details.innerHTML = `
      <div class="catalog-game"><h3>${esc(game.nameKo)}${choice.endsWith('/support') ? ' · 서포트' : ''}</h3><small>${game.isActive ? '공개' : '비공개'}</small>${flag(p)}</div>
      <p class="catalog-meta">${p?.enabled ? '자동 수집 켜짐' : review ? '승인 후 자동 수집' : retrying(p) ? '다음 탐색 예약됨' : '자동 수집 꺼짐'}${p?.checked ? ' · 최근 확인 ' + stamp(p.checked) : ''}</p>
      ${!busy && !game.isActive && !review ? '<div class="catalog-next" id="catalog-next">등록한 캐릭터 확인 중…</div>' : ''}
      <div class="catalog-next" data-kind="${kind}" id="catalog-guide">${guide}</div>
      ${kind === 'error' ? '<textarea id="catalog-report" readonly hidden aria-label="복사용 오류 보고서"></textarea>' : ''}
      ${r.error && !busy ? '<details class="catalog-warn" id="catalog-error"><summary>실패 원인 보기</summary>' + esc(r.error) + '</details>' : ''}
      ${held.length && !deciding ? (guide.includes('data-action="held"') ? '<div id="catalog-held" hidden>' + list + '</div>' : '<details id="catalog-held"><summary>보류 사유 및 해결 방법 · ' + held.length + '건</summary>' + list + '</details>') : ''}
      ${review && !evidence && r.source ? '<p>출처 ' + esc(origins.get(r.source) || r.source) + '</p>' : ''}
      ${review && rows ? '<details open id="catalog-candidates"><summary>등록 후보 ' + candidates.length + '건</summary><ul>' + rows + '</ul></details>' : ''}
      ${review && evidence ? '<details id="catalog-evidence"><summary>출처별 탐색 결과</summary><ul>' + evidence + '</ul></details>' : ''}
      ${
        r.total && !simple
          ? `<details id="catalog-history"><summary>수집 결과${review ? '' : ' · 신규 ' + (r.added?.length || 0) + '건 · 갱신 ' + (r.updated || 0) + '건'}</summary>
        ${r.repaired ? '<p>이미지 복구 ' + esc(r.repaired) + '건</p>' : ''}
        ${r.reused && !review ? '<p>승인한 출처와 수집 방법을 다시 사용했어요.</p>' : ''}
        ${r.fallback ? '<p>예비 도감에서 수집했어요.</p>' : ''}
        <p>원본 ${esc(r.total)}건 · 검사 전 등록 ${esc(r.existing)}건 · 보류 ${held.length}건</p>
        <p>출처 ${esc(origins.get(r.source) || r.source)} ${r.source === 'trickcal' ? ' · <a href="https://mediate1082.github.io/trickcal-guide/">원문 보기 ↗</a>' : ''}</p>
        ${!review && evidence ? '<details id="catalog-evidence"><summary>출처별 탐색 결과</summary><ul>' + evidence + '</ul></details>' : ''}
        ${!review && rows ? '<details id="catalog-changes"><summary>변경 목록</summary><ul>' + rows + '</ul></details>' : ''}
        ${r.missing?.length ? '<details id="catalog-missing"><summary>원본에서 찾지 못한 기존 항목 ' + r.missing.length + '건 · 기존 정보 유지</summary>' + esc(r.missing.join(', ')) + '</details>' : ''}
        </details>`
          : ''
      }
      <div class="catalog-row catalog-tools" ${deciding || (simple && review) ? 'hidden' : ''}>
        ${!busy && !game.isActive && !review && !choice.endsWith('/support') ? button('paste', '이름 붙여넣기') : ''}
        ${!deciding ? button('manual', '캐릭터 직접 등록') : ''}
        ${!game.isActive ? button('radar', '신작 대시보드로') : ''}
      </div>
      ${tools && !deciding && !(simple && review) ? '<details id="catalog-tools"><summary>수집 도구</summary><div class="catalog-row">' + tools + '</div></details>' : ''}`
    for (const id of opened) if (el(id)) el(id).open = true
    const heldButton = details.querySelector('[data-action="held"]')
    if (heldButton) {
      heldButton.setAttribute('aria-controls', 'catalog-held')
      revealReasons(heldButton, showReasons)
    }
    el('catalog-source-preview').disabled = busy
    el('catalog-config').hidden = !!deciding || (simple && review)
    const box = el('catalog-next')
    if (box) updateNext(game, box)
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
      ? '비공개 등록 후 캐릭터·서버·재화 찾기'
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
  function manual(id, kind = 'character') {
    return showSection('characters', { gameId: id, add: true, kind })
  }
  function revealReasons(btn, open) {
    btn.setAttribute('aria-expanded', String(open))
    btn.textContent = open ? '해결 방법 접기' : '해결 방법 보기'
    el('catalog-held').hidden = !open
  }
  async function handle(event) {
    const btn = event.target.closest('[data-action]')
    if (!btn) return
    const action = btn.dataset.action
    const [g, k] = choice.split('/')
    const p = selected()
    if (!choice && action !== 'reset') return
    if (action === 'reset') {
      reset()
      listGames()
      search.focus()
      return
    }
    if (action === 'report') {
      // Use allowlisted diagnostics only. Raw exceptions and URLs can contain credentials.
      const r = p.result
      const message = [
        '리세리스트 캐릭터 수집 점검 요청',
        '게임 ' +
          games.find((game) => game.id === g).nameKo +
          ' (' +
          games.find((game) => game.id === g).slug +
          ') · ' +
          (k === 'support' ? '서포트' : '캐릭터'),
        '작업 ' +
          (labels[r.mode] || '수집') +
          ' · 시각 ' +
          (p.checked ? new Date(p.checked).toISOString() : '기록 없음'),
        '원인 ' + (stalled(p) ? '실행 지연' : diagnostic(p)),
        '연속 실패 ' + Number(p.failures || 0) + '회 · 이미지 미확인 ' + Number(r.imageFailures || 0) + '건',
        '수집 주소 ' +
          (r.recipe ? '자동 탐색' : p.sources.length ? '직접 지정' : '기본 도감') +
          ' · 자동 수집 ' +
          (p.enabled ? '켜짐' : '꺼짐'),
      ].join('\n')
      const field = el('catalog-report')
      try {
        await navigator.clipboard.writeText(message)
        btn.textContent = '복사 완료'
      } catch {
        field.value = message
        field.hidden = false
        field.select()
        btn.textContent = '아래 내용을 복사하세요'
      }
      return
    }
    if (action === 'held') return revealReasons(btn, el('catalog-held').hidden)
    if (action === 'source') {
      const item = el('catalog-config')
      item.open = true
      item.querySelector('summary').focus()
      return
    }
    if (action === 'pause' && p?.enabled && !confirm('자동 수집을 중지할까요? 기존 캐릭터는 유지돼요.'))
      return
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
    if (action === 'roster') return showSection('characters', { gameId: g })
    if (action === 'manual') return manual(g, k)
    if (action === 'publish') {
      const { count, error } = await db
        .from('Character')
        .select('id', { count: 'exact', head: true })
        .eq('gameId', g)
        .eq('isActive', true)
      if (error || !count) return alert('활성 캐릭터를 먼저 등록하세요.')
      if (choice !== g + '/' + k || !btn.isConnected) return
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
        // Re-run discovery if an unapproved automatic preview is refreshed.
        // Sending the generated tree URL alone would lose its image mapping.
        urls:
          action === 'preview' &&
          p?.result.recipe &&
          !p.enabled &&
          JSON.stringify(inputs('catalog-')) === JSON.stringify(p.sources)
            ? []
            : inputs('catalog-'),
        expected: p?.result.token || '',
      })
      if (error) return alert(error.message)
      el('catalog-config').open = false
      await refresh()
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
      await refresh()
    } finally {
      this.disabled = dialog.querySelector('.btn-gray').disabled = false
    }
  }
  el('catalog-details').addEventListener('click', handle)
  el('catalog-source-preview').addEventListener('click', handle)
  function progress(id) {
    const p = profiles.find((p) => p.game_id === id && p.kind === 'character')
    return p ? status(p) : '캐릭터 설정'
  }
  function refreshInbox() {
    if (panel.dataset.view === 'inbox') listGames()
  }
  return { home, open, create, pick, refresh, refreshInbox, existing, showGame, editSuggestion, progress }
})()
