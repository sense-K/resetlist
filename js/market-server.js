// Pages Functions use the same aggregate as the calculator. No individual deals reach HTML.
export async function marketSnapshot(base, key, game, character) {
  try {
    const response = await fetch(base + '/rest/v1/rpc/rl_market', {
      method: 'POST',
      headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_slug: game, p_ids: [character] }),
      signal: AbortSignal.timeout(4500),
    })
    if (!response.ok) return null
    const d = await response.json()
    return Number.isInteger(d?.n) ? d : null
  } catch {
    return null
  }
}
export function summary(d) {
  if (!d) return '판매글을 집계하고 있어요.'
  if (!d.n) return '현재 판매 중인 매물이 없어요.'
  const won = (price) => Math.round(price).toLocaleString('ko-KR') + '원'
  const listings =
    '판매자 ' +
    Number(d.sellers) +
    '명의 판매글 ' +
    Number(d.n) +
    '건에서 등록가 중앙값은 ' +
    won(d.median) +
    '이에요.'
  const deal = d.sales?.recent
  return (
    listings +
    (deal
      ? ' 최근 30일간 인수 확인된 ' + Number(deal.n) + '건의 완료가 중앙값은 ' + won(deal.median) + '이에요.'
      : '')
  )
}
