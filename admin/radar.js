const radar = (() => {
  const el = (id) => document.getElementById(id)
  const norm = (s) =>
    String(s || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^a-z0-9가-힣]/g, '')
  let rows = []
  let connected = false
  let autoChosen = false
  el('catalog-auto').addEventListener('change', () => { autoChosen = true })
  function render() {
    const filter = el('radar-filter').value
    const known = new Set(allGames.flatMap((g) => [norm(g.nameKo), norm(g.nameEn)]).filter(Boolean))
    const today = new Date(Date.now() + 32400000).toISOString().slice(0, 10)
    const active = rows.filter(
      (r) =>
        !known.has(r.key) &&
        !known.has(norm(r.item.nameEn)) &&
        (r.item.date
          ? Date.parse(today) - Date.parse(r.item.date) < 61 * 86400000
          : Date.now() - Date.parse(r.first_seen) < 60 * 86400000),
    )
    el('radar-count').textContent = active.filter((r) => !r.seen && !r.hidden).length || ''
    const list = el('radar-list')
    list.replaceChildren()
    for (const r of active) {
      const x = r.item
      if (filter === '숨김' ? !r.hidden : r.hidden) continue
      if (
        (filter === '안 읽음' && r.seen) ||
        (filter === '출시' && !x.released) ||
        (filter === '출시 예정' && !(x.date > today)) ||
        (['PC', '모바일'].includes(filter) && !x.platforms.includes(filter))
      )
        continue
      const card = document.createElement('article')
      const add = (tag, text, parent = card) => {
        const child = document.createElement(tag)
        child.textContent = text
        parent.append(child)
        return child
      }
      if (!r.seen) add('b', 'NEW　')
      add('span', x.platforms.join(' · ') || '플랫폼 확인 필요')
      add('h3', x.nameKo)
      add(
        'p',
        (x.date || '일정 미정') +
          (x.released ? ' · 출시' : x.tentative ? ' · 잠정' : x.date > today ? ' · 출시 예정' : ' · 출시일 경과'),
      )
      const link = add('a', x.source + ' ↗')
      if (x.url?.startsWith('https://')) link.href = x.url
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      const controls = add('div', '')
      controls.className = 'catalog-row'
      const btn = (label, fn, primary = false) => {
        const b = add('button', label, controls)
        b.className = 'btn-sm ' + (primary ? 'btn-black' : 'btn-gray')
        b.onclick = fn
      }
      async function mark(hidden) {
        const { error } = await db.from('GameRadar').update({ seen: true, hidden }).eq('key', r.key)
        if (error) {
          alert(error.message)
          return
        }
        Object.assign(r, { seen: true, hidden })
        render()
      }
      btn(
        '게임 등록 →',
        () => {
          if (el('new-game-nameko').value && !confirm('작성 중인 게임 정보를 교체할까요?')) return
          document.querySelector('[onclick="showSection(\'games\')"]').click()
          document.querySelectorAll('[id^="new-game-"]').forEach((i) => (i.value = ''))
          el('new-game-nameko').value = x.nameKo
          el('new-game-nameen').value = x.nameEn || (/^[\x20-\x7e]+$/.test(x.nameKo) ? x.nameKo : '')
          el('new-game-slug').value = String(x.slug || el('new-game-nameen').value)
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '')
          if (x.icon && !x.icon.endsWith('.ico')) el('new-game-image').value = x.icon
          el('catalog-auto').checked = connected
          el('catalog-create').scrollIntoView()
          mark(false)
        },
        true,
      )
      if (!r.seen) btn('읽음', () => mark(false))
      btn(r.hidden ? '복원' : '숨기기', () => mark(!r.hidden))
      list.append(card)
    }
    if (!list.children.length) list.textContent = '표시할 신작 후보가 없어요.'
  }
  async function load() {
    const [items, latest] = await Promise.all([
      db.from('GameRadar').select('*').order('first_seen', { ascending: false }).limit(1000),
      db.from('RadarStatus').select('*').eq('id', 1).maybeSingle(),
    ])
    const state = latest.data
    connected = !!state?.checked && Date.now() - Date.parse(state.checked) <= 86400000
    if (!autoChosen) el('catalog-auto').checked = connected
    el('catalog-connection').textContent = latest.error
      ? '수집기 상태를 확인하지 못했어요.'
      : connected
        ? '수집기 연결됨 · 자동 탐색 결과를 검토하고 승인할 수 있어요.'
        : (state?.checked ? '수집기 지연' : '수집기 연결 대기 중') +
          ' · 캐릭터는 지금 직접 등록할 수 있어요. 자동 탐색 요청은 연결 후 처리돼요.'
    rows = items.data || []
    el('radar-time').textContent =
      items.error || latest.error
        ? '신작 수집 DB를 확인하세요.'
        : !state?.checked
          ? '첫 수집 대기 중'
          : '최근 확인 ' +
            new Date(state.checked).toLocaleString('ko-KR') +
            ' · 12시간 간격' +
            (state.errors?.length ? ' · 확인 실패 ' + state.errors.join(', ') : '') +
            (Date.now() - Date.parse(state.checked) > 86400000 ? ' · 수집기 지연' : '')
    render()
  }
  return { render, load, get connected() { return connected } }
})()
