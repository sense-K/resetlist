import test from 'node:test'
import assert from 'node:assert/strict'
import { cookiePage } from '../catalog.mjs'
import { plan } from '../plan.mjs'
const page = (name, grade, id = 1, title = 'Example Cookie') =>
  cookiePage({
    title,
    pageid: id,
    thumbnail: { source: 'https://static.wikia.nocookie.net/test.png' },
    revisions: [{ slots: { main: { content: name + '\n|rarity = ' + grade + '\n' } } }],
  })
test('Kingdom infobox, rarity variants, nonstandard names and unknown pages', () => {
  for (const [source, grade, name, tier] of [
    ['Korean: 파인 드래곤 쿠키,', 'dragon', '파인 드래곤 쿠키', '드래곤'],
    ['|name_kor = 커스터드 3세맛 쿠키 (name)', 'rare', '커스터드 3세맛 쿠키', '레어'],
    ['|name_kor = 용군주: 다크카카오 쿠키', 'Awakened Ancient', '용군주: 다크카카오 쿠키', '에인션트 각성'],
    ['(Korean: 도우엘, romanized)', 'super epic', '도우엘', '슈퍼에픽'],
    ["(지하명왕 쿠키, ''romanized'')", 'legendary', '지하명왕 쿠키', '레전더리'],
    ['Korean: RM 쿠키,', 'Special', 'RM 쿠키', '스페셜'],
    ['{{lang|ko|마이쿠키}}', 'MyCookie', '마이쿠키', '마이쿠키'],
  ]) {
    const c = page(source, grade)
    assert.deepEqual([c.nameKo, c.tier, c.review], [name, tier, null])
  }
  assert.equal(page('Korean: 다크초코 쿠키[1]', 'Epic').nameKo, '다크초코 쿠키')
  assert.equal(page('Korean: 다크초코 쿠키; alternative', 'Epic').nameKo, '다크초코 쿠키')
  assert.ok(page('Korean: 바다 쿠키', 'unknown').review)
  assert.ok(page('', 'special', 100963, 'Unrelated Cookie').review)
  assert.ok(page('Korean: 쿠키', 'Epic').review)
})
test('Kingdom backfill requires review, preserves legacy names and sync is idempotent', async () => {
  const game = { slug: 'cookie-run', kind: 'character' }
  const rows = Array.from({ length: 207 }, (_, i) =>
    page('Korean: 별' + i + '맛 쿠키', 'Epic', i + 1, 'Cookie ' + i),
  )
  const existing = rows
    .slice(0, 38)
    .map((r, i) => ({ id: String(i), nameKo: '별' + i + '맛', tier: r.tier, imageUrl: r.imageUrl }))
  const base = { game, rows, existing, source: game.slug, read: async () => Buffer.from('image') }
  await assert.rejects(plan(base), /신규 30% 초과/)
  await assert.rejects(plan({ ...base, rows: rows.slice(0, 22) }), /목록 급감/)
  const preview = await plan({ ...base, manual: true })
  assert.equal(preview.changes.filter((c) => !c.id).length, 169)
  const updated = existing.map((c) => ({ ...c, ...preview.changes.find((x) => x.id === c.id).fields }))
  assert.deepEqual(
    updated.map((c) => c.nameKo),
    existing.map((c) => c.nameKo),
  )
  const all = updated.concat(
    preview.changes.filter((c) => !c.id).map(({ fields }, i) => ({ ...fields, id: 'new' + i })),
  )
  const repeat = await plan({ ...base, existing: all })
  assert.deepEqual([repeat.changes, repeat.held, repeat.missing], [[], [], []])
})
