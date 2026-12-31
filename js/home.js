// Only show available listings. Game links and seller shortcuts work independently.
async function renderLatestListings() {
  const feed = document.getElementById('guild-latest')
  try {
    const { data, error } = await db.from('Listing')
      .select('id,price,game:Game(nameKo,imageUrl),server:Server(nameKo),characters:ListingCharacter(character:Character(nameKo)),currencies:ListingCurrency(amount,currency:Currency(nameKo))')
      .eq('status','active').gt('stock',0).order('createdAt',{ascending:false}).limit(6)
    if (error) throw error
    if (!data?.length) {
      feed.textContent = '아직 판매 중인 계정이 없어요.'
      return
    }
    const fragment = document.createDocumentFragment()
    for (const post of data) {
      const row = document.createElement('a')
      row.href = '/listing/?id=' + encodeURIComponent(post.id)
      row.innerHTML = '<img alt=""><div><span></span><small></small><b></b></div><strong></strong>'
      const icon = row.querySelector('img')
      icon.onerror = () => { icon.src = '/favicon.svg'; icon.onerror = null }
      icon.src = post.game?.imageUrl || '/favicon.svg'
      row.querySelector('span').textContent = post.game?.nameKo || '게임'
      row.querySelector('small').textContent = post.server?.nameKo || ''
      const names = (post.characters || []).map(c => c.character?.nameKo).filter(Boolean)
      const funds = (post.currencies || []).filter(c => c.currency && c.amount > 0)
        .map(c => c.currency.nameKo + ' ' + Number(c.amount).toLocaleString('ko-KR'))
      row.querySelector('b').textContent = [...names, ...funds].join(' + ') || '판매계정 상세 보기'
      row.querySelector('strong').textContent = formatPrice(post.price)
      fragment.append(row)
    }
    feed.replaceChildren(fragment)
  } catch {
    feed.innerHTML = '<a class="guild-retry" href="/trade/">목록을 불러오지 못했어요. 거래소에서 확인하기 〉</a>'
  }
}
renderLatestListings()
