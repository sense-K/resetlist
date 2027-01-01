;(() => {
  const el = (id) => document.getElementById('market-' + id)
  const panel = el('results')
  const card = document.querySelector('[data-market-character]')
  const query = new URLSearchParams(location.search)
  const game = card?.dataset.game || el('filter').dataset.game || query.get('game')
  const selected = new Map()
  const money = (v) => (v == null ? '—' : Math.round(v).toLocaleString('ko-KR') + '원')
  const esc = (s) =>
    String(s)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
  const aliases = { epicseven: 'epic7', 'cookie-run': 'cookierunkingdom' }
  const pages = new Set(
    'bluearchive cookierunkingdom czn epic7 genshin leehwan limbus nikke sevenknightsre stardive starrail trickcal umamusume wuwa zzz'.split(
      ' ',
    ),
  )
  let roster = [],
    seq = 0,
    latest
  function compare() {
    const answer = el('verdict')
    if (!answer || !latest) return
    const raw = el('price').value.trim().replaceAll(',', '')
    if (!raw) {
      answer.textContent = '비교할 가격을 입력하면 등록가 분포에서 어디에 해당하는지 알려드려요.'
      return
    }
    if (!/^[1-9]\d{0,8}$/.test(raw)) {
      answer.textContent = '1원 이상, 9자리 이하의 정수를 입력하세요.'
      return
    }
    const d = latest,
      value = Number(raw)
    if (d.n < 5 || d.sellers < 2) {
      answer.textContent = '판매글 5건과 판매자 2명 이상이 모이면 가격 위치를 표시해요.'
      return
    }
    const area = value < d.q1 ? '하위 25% 구간' : value > d.q3 ? '상위 25% 구간' : '중간 50% 구간'
    const diff = value - d.median
    answer.textContent =
      money(value) +
      '은 ' +
      area +
      '에 있어요. ' +
      (diff === 0
        ? '중앙값과 같아요.'
        : '중앙값보다 ' + money(Math.abs(diff)) + (diff > 0 ? ' 높아요.' : ' 낮아요.')) +
      ' 장비와 재화, 연동 상태는 별도로 확인하세요.'
  }
  function render(d, filtered) {
    const { recent, prior } = d.sales
    const trend =
      recent && prior
        ? '직전 30일 ' +
          money(prior.median) +
          ' (' +
          prior.n +
          '건) 대비 ' +
          (recent.median === prior.median
            ? '동일'
            : money(Math.abs(recent.median - prior.median)) +
              (recent.median > prior.median ? ' 상승' : ' 하락'))
        : ''
    const bins = ['1만 미만', '1만~3만', '3만~5만', '5만~10만', '10만 이상']
    const peak = Math.max(...d.bins, 1)
    panel.innerHTML = `<div class="market-metrics">
      <section><span>판매 중 · 판매자 ${d.sellers}명</span><strong>${d.n}건</strong><small>${d.n ? money(d.min) + ' ~ ' + money(d.max) : '조건에 맞는 판매글 없음'}</small></section>
      <section><span>등록가 중앙값</span><strong>${money(d.median)}</strong><small>${d.n ? '평균 ' + money(d.avg) : '매물 대기 중'}</small></section>
      <section><span>30일 완료가 중앙값</span><strong>${recent ? money(recent.median) : '—'}</strong><small>${recent ? recent.n + '건 · 천 원 단위 반올림' : filtered ? '서버 전체에서 1명까지 비교 가능' : '5건 이상 · 구매자와 판매자 각각 3명부터 공개'}</small></section>
    </div>
    ${trend ? '<p class="market-note">' + trend + '</p>' : ''}
    ${card ? '' : '<p id="market-verdict" role="status"></p>'}
    ${
      d.n
        ? `<div class="market-split"><section class="market-panel"><h3>등록가 분포</h3>
    ${d.bins.map((v, i) => `<div class="market-bar"><span>${bins[i]}</span><i><b style="width:${(100 * v) / peak}%"></b></i><b>${v}건</b></div>`).join('')}
    <small>원 단위 · 경계값은 높은 쪽에 포함</small>
    ${d.n >= 5 ? `<p>중간 50%　<b>${money(d.q1)} ~ ${money(d.q3)}</b></p>` : ''}</section>
    <section class="market-panel"><h3>${selected.size ? '함께 보유한 캐릭터' : '판매글에 자주 등장한 캐릭터'}</h3>
    <small>같은 글에 여러 번 나와도 한 번만 집계해요.</small>
    <ol>${d.rank.map((c, i) => `<li><span>${i + 1}</span>${esc(c.name)}<b>${c.n}건</b></li>`).join('')}</ol>
    ${!d.rank.length ? '추가 캐릭터 정보가 없어요.' : ''}</section></div>`
        : '<p class="market-note">현재 일치하는 판매글이 없어요. ' +
          (card ? '같은 게임의 다른 구성을 비교해 보세요.' : '서버나 캐릭터 조건을 줄여 보세요.') +
          '</p>'
    }
    <p class="market-note">한국 시간 ${new Date(d.checked).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })} 집계 · 계정 전체 가격 · <a href="/guide/#method">통계 기준</a></p>`
    if (card && d.n >= 5 && d.sellers >= 2 && recent && d.rank.length) {
      card.dataset.analysisReady = 'true'
      mountAds()
    }
    if (!card) compare()
  }
  async function refresh() {
    const turn = ++seq
    latest = null
    panel.textContent = '판매글을 집계하고 있어요.'
    const server = el('server')?.value || null
    try {
      const { data, error } = await db.rpc('rl_market', {
        p_slug: game,
        p_ids: [...selected.keys()],
        p_server: server,
      })
      if (turn !== seq) return
      if (error || !data) throw Error()
      latest = data
      render(data, server || selected.size > 1)
    } catch {
      if (turn === seq)
        panel.innerHTML = '<p>시세를 확인하지 못했어요. <button type="button">다시 시도</button></p>'
      if (turn === seq) panel.querySelector('button').onclick = refresh
    }
  }
  function suggest() {
    const term = el('query').value.trim().toLowerCase()
    const box = el('suggestions')
    box.replaceChildren()
    if (!term) return
    const found = roster
      .filter((c) => !selected.has(c.id) && c.nameKo.toLowerCase().includes(term))
      .slice(0, 12)
    for (const c of found) {
      const btn = document.createElement('button')
      btn.textContent = '+ ' + c.nameKo + (c.tier ? ' · ' + c.tier : '')
      btn.onclick = () => {
        if (selected.size >= 5) return
        selected.set(c.id, c)
        el('query').value = ''
        change()
      }
      box.append(btn)
    }
    if (!found.length) box.textContent = '추가할 캐릭터가 없어요.'
  }
  function change() {
    const picks = el('picks')
    picks.replaceChildren()
    for (const [id, c] of selected) {
      const btn = document.createElement('button')
      btn.textContent = c.nameKo + ' ×'
      btn.setAttribute('aria-label', c.nameKo + ' 제외')
      btn.onclick = () => {
        selected.delete(id)
        change()
      }
      picks.append(btn)
    }
    el('query').disabled = !roster.length || selected.size >= 5
    el('hint').textContent = !roster.length
      ? '캐릭터 등록 전이에요. 게임과 서버로 비교할 수 있어요.'
      : selected.size === 5
        ? '최대 5명까지 비교할 수 있어요.'
        : '선택한 캐릭터를 모두 포함하는 판매글만 집계해요.'
    if (query.get('from') === 'studio')
      el('hint').textContent +=
        ' 여기서는 내 판매글과 다른 계정 유형도 포함해요. 판매자 센터의 유사 매물 통계와 다를 수 있어요.'
    suggest()
    refresh()
  }
  async function start() {
    if (card) {
      selected.set(card.dataset.marketCharacter, true)
      const cached = JSON.parse(panel.dataset.snapshot || 'null')
      if (cached) return render(cached, false)
      return refresh()
    }
    const games = await db.from('Game').select('id,slug,nameKo').eq('isActive', true).order('nameKo')
    if (games.error) throw Error()
    const select = el('game')
    select.replaceChildren(new Option('게임을 선택하세요', ''))
    const go = (slug) => {
      const key = Object.hasOwn(aliases, slug) ? aliases[slug] : slug
      location.assign(
        pages.has(key) ? '/trade/price/' + key + '/' : '/trade/price/?game=' + encodeURIComponent(slug),
      )
    }
    for (const g of games.data) select.add(new Option(g.nameKo, g.slug))
    select.onchange = () => {
      if (select.value) go(select.value)
    }
    select.disabled = false
    const g = games.data.find((g) => g.slug === game)
    if (!g) {
      panel.textContent = game
        ? '현재 이용할 수 없는 게임이에요. 다른 게임을 선택하세요.'
        : '비교할 게임을 골라보세요.'
      el('links').classList.add('market-games')
      for (const g of games.data) {
        const btn = document.createElement('button')
        btn.textContent = g.nameKo
        btn.onclick = () => go(g.slug)
        el('links').append(btn)
      }
      return
    }
    select.value = g.slug
    if (!el('filter').dataset.game)
      document.querySelector('.market-banner h1').textContent = g.nameKo + ' 계정 시세 비교'
    el('links').innerHTML =
      `<a href="${esc(gameSlugToPath(g.slug))}">거래소 보기</a><a href="/trade/register/?game=${encodeURIComponent(g.slug)}">판매글 등록</a>`
    const servers = await db.from('Server').select('id,nameKo').eq('gameId', g.id).order('nameKo')
    if (servers.error) throw Error()
    for (const s of servers.data)
      el('server').add(new Option(s.nameKo, s.id, false, s.id === query.get('server')))
    for (let i = 0; ; i += 500) {
      const r = await db
        .from('Character')
        .select('id,nameKo,tier')
        .eq('gameId', g.id)
        .eq('isActive', true)
        .order('nameKo')
        .order('id')
        .range(i, i + 499)
      if (r.error) throw Error()
      roster.push(...r.data)
      if (r.data.length < 500) break
    }
    for (const id of query.getAll('char').slice(0, 5)) {
      const c = roster.find((c) => c.id === id)
      if (c) selected.set(id, c)
    }
    el('server').disabled = false
    el('server').onchange = refresh
    const initial = new URLSearchParams(location.hash.slice(1)).get('price')
    if (/^[1-9]\d{0,8}$/.test(initial)) el('price').value = Number(initial).toLocaleString('ko-KR')
    el('price').oninput = compare
    el('query').oninput = suggest
    change()
  }
  start().catch(() => {
    panel.innerHTML = '<p>비교 조건을 불러오지 못했어요. <a href="">다시 불러오기</a></p>'
  })
})()
