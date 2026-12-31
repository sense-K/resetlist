// Drafts stay in the current browser tab. Never persist UID, screenshots or payment data.
const SellerForm = (() => {
  const el = id => document.getElementById(id)
  const bulk = !!el('account-list')
  let owner, key, recent, ready = false, restoring = false
  const status = text => { el('draft-status').textContent = text }
  const number = id => Number(el(id).value.replaceAll(',', ''))
  const entries = () => bulk ? rows : [{
    chars:selectedChars, currencies:selectedCurrencies, price:number('price-input'),
    desc:el('desc-input').value, stock:number('stock-input'), request:publishRequest
  }]
  const pack = row => ({
    price:row.price, desc:row.desc, stock:row.stock, request:row.request,
    chars:Object.values(row.chars).map(x=>[x.char.id,x.count]),
    currencies:Object.values(row.currencies).map(x=>[x.currency.id,x.amount])
  })
  function save() {
    if (!ready || restoring) return
    try {
      const selection = {game:selectedGameId, server:selectedServerId}
      sessionStorage.setItem(key,JSON.stringify({...selection,items:entries().map(pack)}))
      status('이 탭에 임시저장됨' + (bulk?'':' · UID와 이미지는 제외'))
      if (selectedGameId) localStorage.setItem(recent,JSON.stringify(selection))
    } catch { status('브라우저 저장 공간을 확인하세요. 임시저장 실패') }
  }
  function clear() {
    ready=false
    try { sessionStorage.removeItem(key) } catch {}
  }
  function switching(id) {
    if (!ready || !selectedGameId || selectedGameId===id) return true
    const dirty = entries().some(r=>r.price||r.desc||Object.keys(r.chars).length||Object.keys(r.currencies).length)
    if ((dirty || (!bulk && (listingImages.length || el('uid-input').value))) &&
        !confirm('게임을 바꾸면 현재 계정의 가격, 설명, 캐릭터, 재화와 첨부가 초기화돼요. 계속할까요?')) return false
    if (bulk) { rows=[]; addRow() }
    else {
      el('price-input').value=el('desc-input').value=''
      el('stock-input').value=1
      for (const img of listingImages) if(img.preview) URL.revokeObjectURL(img.preview)
      listingImages=[]; renderImageGrid()
    }
    return true
  }
  function unpack(item) {
    const row={price:String(item.price||''),desc:String(item.desc||''),chars:{},currencies:{},request:item.request}
    for(const [id,count] of item.chars) {
      const char=allChars.find(c=>c.id===id)
      if(!char || !Number.isSafeInteger(count) || count<1) throw Error('캐릭터 목록 변경')
      row.chars[id]={char,count}
    }
    for(const [id,amount] of item.currencies) {
      const currency=allCurrencies.find(c=>c.id===id)
      if(!currency || !Number.isSafeInteger(amount) || amount<1) throw Error('재화 목록 변경')
      row.currencies[id]={currency,amount}
    }
    return row
  }
  async function start(user,games,copy=false) {
    owner=user
    key='rl.draft.'+user+'.'+(bulk?'bulk':editListingId||'single')
    recent='rl.last.'+user
    const slug=new URLSearchParams(location.search).get('game')
    let draft, last
    try { draft=JSON.parse(sessionStorage.getItem(key)); last=JSON.parse(localStorage.getItem(recent)) } catch {}
    if (copy && draft && !confirm('이전 임시저장을 복제한 내용으로 바꿀까요?')) { location.replace('/trade/register/'); return }
    if(copy) { draft=null; history.replaceState(null,'','/trade/register/') }
    const explicit=games.find(g=>g.slug===slug)
    if(draft && explicit && explicit.id!==draft.game && !confirm('다른 게임의 임시저장이 있어요. 이전 내용을 복구할까요?')) draft=null
    const game=games.find(g=>g.id===draft?.game) || explicit || games.find(g=>g.id===last?.game)
    restoring=true
    try {
      if(!copy && (bulk || !editListingId) && game) await selectGame(game.id)
      const source=draft || (!copy && (bulk||!editListingId) ? last : null)
      const server=el('server-select')
      if(source?.game===selectedGameId && source?.server && [...server.options].some(o=>o.value===source.server)){
        server.value=selectedServerId=source.server
      }
      if(draft){
        if(draft.game && selectedGameId!==draft.game) throw Error('게임 변경')
        const restored=draft.items.map(unpack)
        if(bulk){
          rows=restored.map(r=>({...r,id:++rowIdSeq}))
          renderAllRows()
        } else {
          const r=restored[0]
          selectedChars=r.chars; selectedCurrencies=r.currencies
          publishRequest=r.request || publishRequest
          el('price-input').value=r.price?Number(r.price).toLocaleString('ko-KR'):''
          el('desc-input').value=r.desc
          if(!el('stock-input').disabled) el('stock-input').value=draft.items[0].stock||1
          el('stock-input').closest('details').open=number('stock-input')>1
          el('contents').open=!!(Object.keys(r.chars).length+Object.keys(r.currencies).length)
          renderCharGrid(); renderSelectedChars(); renderCurrencyGrid()
        }
        status('임시저장을 복구했어요.'+(bulk?'':' UID와 이미지를 다시 확인하세요.'))
      }
    } catch { status('임시저장을 복구하지 못했어요. 게임과 보유 목록을 확인하세요.') }
    restoring=false; ready=true
    if(copy || (explicit && !draft)) save()
    el('clear-draft').onclick=()=>{
      if(!confirm('작성 중인 내용을 지우고 다시 시작할까요?'))return
      clear(); location.reload()
    }
    document.addEventListener('input',save)
    document.addEventListener('change',save)
    window.addEventListener('pagehide',save)
  }
  function preview() {
    const dialog=el('sale-preview'), box=dialog.querySelector('section')
    box.replaceChildren()
    for (const r of entries()) {
      const article=document.createElement('article')
      const lines=[selectedGame?.nameKo,selectedServerId?el('server-select').selectedOptions[0]?.textContent:'서버 미선택',
        ...Object.values(r.chars).map(x=>x.char.nameKo+' ×'+x.count),
        ...Object.values(r.currencies).map(x=>x.currency.nameKo+' '+Number(x.amount).toLocaleString('ko-KR'))]
      const title=document.createElement('strong')
      title.textContent=(r.price?formatPrice(Number(r.price)):'가격 미입력')+' · 재고 '+(r.stock||1)+'개'
      article.append(title,document.createTextNode('\n'+lines.filter(Boolean).join(' · ')+'\n'+r.desc))
      if(!bulk) for(const item of listingImages){
        const img=document.createElement('img'); img.src=item.preview||item.url; img.alt='등록 이미지'; article.append(img)
      }
      box.append(article)
    }
    dialog.showModal()
  }
  function checkUser(id) {
    if (!ready || owner!==id) throw Error('로그인한 사용자가 변경됐어요. 새로고침해 주세요.')
  }
  return {start, save, clear, switching, preview, checkUser}
})()
