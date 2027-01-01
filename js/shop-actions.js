const SHOP_RESERVED_USERNAMES = [
  'admin',
  'shop',
  'shops',
  'api',
  'trade',
  'listing',
  'mypage',
  'auth',
  'game',
  'seller',
]

let PAGE_USERNAME = ''
let mgrBumpedAt = {}
// --- 상점 설정 (모달) ---
function mgrRenderSettingsPanel(authUser, me) {
  const nickname = me.nickname ?? ''
  const username = me.username ?? ''
  const shopBio = me.shopBio ?? ''
  const deliveryTime = me.deliveryTime ?? ''
  const refundPolicy = me.refundPolicy ?? ''
  const supportRecovery = !!me.supportRecovery
  const businessHours = me.businessHours ?? ''
  const sellerGrade = me.sellerGrade ?? ''

  const badgeRow = sellerGrade
    ? `<div class="shop-mgr-badges">
          <button type="button" class="badge-info-btn" onclick="mgrToggleBadgeHelp('grade')" title="등급 조건 보기">
            <span class="shop-grade-badge" style="background:rgba(255,255,255,0.15);color:#fff;font-size:11px;font-weight:700;padding:3px 9px;border-radius:999px;">🏅 ${mgrEscapeHtml(sellerGrade)} &#9432;</span>
          </button>
        </div>`
    : `<div class="shop-mgr-verify-hint">
           아직 판매자 등급이 없어요 ·
           <button type="button" class="badge-info-btn" style="text-decoration:underline;font-weight:700;" onclick="mgrToggleBadgeHelp('grade')">등급 조건 보기</button>
         </div>`

  const badgesHtml =
    badgeRow +
    `
      <div class="badge-help" id="badge-help-grade">
        <h5>🏅 판매자 등급이란?</h5>
        <p style="margin:0 0 8px;">거래 실적과 평점에 따라 <b>매일 자동으로</b> 반영되는 등급이에요. 따로 신청하지 않아도 조건을 채우면 붙습니다.</p>
        <div class="grade-row"><span class="grade-name">등급 없음</span><span>거래 완료 10건 미만</span></div>
        <div class="grade-row"><span class="grade-name">우수 판매자</span><span>거래 완료 10건 이상 · 평점 4.0 이상</span></div>
        <div class="grade-row"><span class="grade-name">파워 판매자</span><span>거래 완료 30건 이상 · 평점 4.5 이상 · 최근 30일 내 판매 활동</span></div>
        <div class="grade-row"><span class="grade-name">공식 파트너</span><span>운영자가 직접 선정한 판매자</span></div>
        <div class="apply">집계 기준은 <b>거래 완료된 판매 건수</b>와 <b>받은 후기 평균 평점</b>이에요. 조건에서 내려가면 등급도 자동으로 조정돼요.</div>
      </div>`

  return `
      <button type="button" class="btn btn-outline" onclick="mgrCloseSettings();openBanner()">공개 상점 배너 변경</button>
      <div class="shop-mgr-nick-row">
        <div style="flex:1;">
          <label class="shop-mgr-label-sm" for="mgr-nickname-input">상점 이름 (닉네임)</label>
          <input type="text" class="form-input" id="mgr-nickname-input" value="${mgrEscapeHtml(nickname)}" placeholder="닉네임" maxlength="20">
        </div>
        <button class="btn btn-outline" style="align-self:flex-end;" onclick="mgrSaveNickname('${authUser.id}')">닉네임 저장</button>
      </div>

      <div class="shop-mgr-link-card">
        <div class="shop-mgr-link-label">내 상점 주소</div>
        <div class="shop-mgr-link-row">
          <div class="shop-mgr-link-text" id="mgr-shop-address-text">resetlist.kr/shop/${username ? mgrEscapeHtml(username) : '-'}</div>
          <div class="shop-mgr-link-actions">
            <button class="shop-mgr-link-btn" onclick="mgrCopyShopLink()">복사</button>
          </div>
        </div>
        ${badgesHtml}
      </div>

      <div class="shop-form-group">
        <label class="shop-form-label" for="mgr-username-input">공개 주소용 상점 아이디</label>
        <div class="shop-username-prefix">
          <span>resetlist.kr/shop/</span>
          <input type="text" id="mgr-username-input" value="${mgrEscapeHtml(username)}" placeholder="my-shop" maxlength="20"
            oninput="this.value = this.value.toLowerCase()">
        </div>
        <div class="shop-form-hint">닉네임을 바꿔도 주소는 유지돼요. 한글·영문 소문자·숫자·하이픈을 20자까지 쓸 수 있어요. 직접 주소를 바꾼 뒤에는 새 링크를 공유해 주세요. 닉네임 주소로 이전된 예전 자동 발급 링크는 계속 연결돼요.</div>
      </div>

      <div class="shop-form-group">
        <label class="shop-form-label" for="mgr-bio-input">상점 소개</label>
        <textarea class="form-input" id="mgr-bio-input" placeholder="상점을 소개해주세요">${mgrEscapeHtml(shopBio)}</textarea>
      </div>

      <div class="shop-form-group">
        <label class="shop-form-label" for="mgr-delivery-input">전달 시간 정책</label>
        <input type="text" class="form-input" id="mgr-delivery-input" value="${mgrEscapeHtml(deliveryTime)}" placeholder="예: 30분 이내">
      </div>

      <div class="shop-form-group">
        <label class="shop-form-label" for="mgr-refund-input">환불 정책</label>
        <input type="text" class="form-input" id="mgr-refund-input" value="${mgrEscapeHtml(refundPolicy)}" placeholder="예: 밴 시 100% 환불">
      </div>

      <div class="shop-form-group">
        <label class="shop-checkbox-row">
          <input type="checkbox" id="mgr-recovery-input" ${supportRecovery ? 'checked' : ''}>
          <span>계정복구 지원</span>
        </label>
      </div>

      <div class="shop-form-group">
        <label class="shop-form-label" for="mgr-hours-input">영업시간</label>
        <input type="text" class="form-input" id="mgr-hours-input" value="${mgrEscapeHtml(businessHours)}" placeholder="예: 10:00~24:00">
      </div>

      <button class="btn btn-primary shop-save-btn" id="mgr-save-btn" onclick="mgrSaveShopSettings('${me.id}')">저장</button>

      ${authUser.email === ADMIN_EMAIL ? `<a href="/admin/" class="btn btn-primary" style="display:block;text-align:center;margin-top:16px;">관리자 페이지 →</a>` : ''}
      <button class="shop-mgr-logout-btn" onclick="mgrLogout()">로그아웃</button>
    `
}

function mgrOpenSettings(editAddress = false) {
  document.getElementById('shop-settings-modal').classList.add('open')
  document.body.style.overflow = 'hidden'
  if (editAddress) {
    const input = document.getElementById('mgr-username-input')
    input.focus()
    input.select()
    input.scrollIntoView({ block: 'center' })
  } else document.querySelector('.shop-modal-close').focus()
}

function mgrCloseSettings() {
  document.getElementById('shop-settings-modal').classList.remove('open')
  document.body.style.overflow = ''
  marketEl('[data-job-name=settings]')?.focus()
}

// 배지 설명 토글 (데스크톱 hover는 title, 모바일/클릭은 이 토글)
function mgrToggleBadgeHelp(kind) {
  const target = document.getElementById('badge-help-' + kind)
  if (!target) return
  const wasOpen = target.classList.contains('open')
  document.querySelectorAll('.badge-help').forEach((el) => el.classList.remove('open'))
  if (!wasOpen) target.classList.add('open')
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && document.getElementById('shop-settings-modal').classList.contains('open'))
    mgrCloseSettings()
})

async function mgrSaveNickname(userId) {
  const val = document.getElementById('mgr-nickname-input').value.trim()
  if (!val) return
  const { error } = await db.from('User').update({ nickname: val }).eq('id', userId)
  if (!error) {
    showShopMgrToast('닉네임이 저장됐어요!')
    const nameEl = document.querySelector('.shop-name')
    if (nameEl) nameEl.textContent = val
    const navName = document.querySelector('.account-dropdown summary span')
    if (navName) navName.textContent = val
  } else {
    showShopMgrToast('저장 중 오류가 발생했어요: ' + error.message)
  }
}

async function mgrSaveShopSettings(userId) {
  const usernameInput = document.getElementById('mgr-username-input')
  const username = usernameInput.value.trim().normalize('NFC').toLowerCase()
  usernameInput.value = username

  if (!/^[a-z0-9가-힣-]{1,20}$/.test(username)) {
    showShopMgrToast('아이디는 한글·영문 소문자·숫자·하이픈으로 20자 이내로 입력해주세요')
    return
  }
  if (username !== PAGE_USERNAME && SHOP_RESERVED_USERNAMES.includes(username)) {
    showShopMgrToast('사용할 수 없는 아이디예요')
    return
  }

  const payload = {
    username,
    shopBio: document.getElementById('mgr-bio-input').value.trim(),
    deliveryTime: document.getElementById('mgr-delivery-input').value.trim(),
    refundPolicy: document.getElementById('mgr-refund-input').value.trim(),
    supportRecovery: document.getElementById('mgr-recovery-input').checked,
    businessHours: document.getElementById('mgr-hours-input').value.trim(),
  }

  const saveBtn = document.getElementById('mgr-save-btn')
  saveBtn.disabled = true
  saveBtn.textContent = '저장 중...'

  const { data, error } = await db.from('User').update(payload).eq('id', userId).select('id')

  saveBtn.disabled = false
  saveBtn.textContent = '저장'

  if (error) {
    if (error.code === '23505') {
      showShopMgrToast('이미 사용 중인 아이디예요')
    } else {
      showShopMgrToast('저장 중 오류가 발생했어요: ' + error.message)
    }
    return
  }
  if (!data || data.length === 0) {
    showShopMgrToast('저장에 실패했어요 (권한 문제일 수 있어요)')
    return
  }

  showShopMgrToast('상점 정보가 저장됐어요!')
  setTimeout(() => location.reload(), 600)
}

async function mgrCopyShopLink() {
  const username = PAGE_USERNAME
  if (!username) {
    showShopMgrToast('먼저 상점 아이디를 저장해주세요')
    return
  }
  const url = 'https://resetlist.kr/shop/' + encodeURIComponent(username)
  try {
    await navigator.clipboard.writeText(url)
    showShopMgrToast('링크가 복사됐어요!')
    const step = marketEl('.tasks .task[data-job-name=copy]')
    if (step) markShopStep(step, true)
  } catch (e) {
    showShopMgrToast('링크: ' + url)
  }
}

function showShopMgrToast(msg) {
  let toast = document.getElementById('shop-mgr-toast')
  if (!toast) {
    toast = document.createElement('div')
    toast.id = 'shop-mgr-toast'
    toast.className = 'shop-mgr-toast'
    document.body.appendChild(toast)
  }
  toast.textContent = msg
  toast.classList.add('show')
  setTimeout(() => toast.classList.remove('show'), 2200)
}

// --- 거래 액션: 판매자 계정 전달 완료 / 구매자 수령 확인 / 매물 삭제 ---
// --- 자동 완료(거래중 7일 경과) 되돌리기 / 확인 ---
// 되돌리기는 DB 함수(revert_auto_completed_listing)가 본인 글인지 확인하고
// 거래 취소·글 판매중·tradeCount 복원까지 한 번에 처리한다.
async function mgrRevertAutoComplete(listingId) {
  if (!confirm('이 글을 다시 판매중으로 돌릴까요?\n자동으로 완료 처리된 거래는 취소로 바뀌어요.')) return
  try {
    const { error } = await db.rpc('revert_auto_completed_listing', { p_listing_id: listingId })
    if (error) throw error
    location.reload()
  } catch (e) {
    console.error(e)
    alert('되돌리지 못했어요: ' + (e.message || e))
  }
}

// '완료가 맞아요' — 안내만 치운다 (상태는 그대로 판매완료)
async function mgrAckAutoComplete(listingId) {
  try {
    const { error } = await db.from('Listing').update({ autoCompletedAt: null }).eq('id', listingId)
    if (error) throw error
    location.reload()
  } catch (e) {
    console.error(e)
    alert('처리하지 못했어요: ' + (e.message || e))
  }
}

async function mgrSellerConfirm(tradeId, listingId) {
  if (!confirm('계정을 구매자에게 전달하셨나요?\n확인을 누르면 구매자에게 수령 확인 요청이 돼요.')) return
  try {
    await checkedData(
      db
        .from('Trade')
        .update({ status: 'seller_confirmed' })
        .eq('id', tradeId)
        .eq('status', 'active')
        .select('id')
        .single(),
    )
    await checkedData(
      db.from('Listing').update({ status: 'seller_confirmed' }).eq('id', listingId).select('id').single(),
    )
    location.reload()
  } catch (e) {
    console.error(e)
    alert('오류가 발생했어요: ' + e.message)
  }
}

// --- 끌어올리기 (5분 쿨다운, DB 트리거로도 강제됨) ---
const BUMP_COOLDOWN_MS = 5 * 60 * 1000
let mgrBumpTimer = null

function mgrRefreshBumpBtn(id) {
  const btn = document.getElementById('bump-btn-' + id)
  if (!btn) return
  const last = mgrBumpedAt[id] ? parseTs(mgrBumpedAt[id]) : 0
  const left = last + BUMP_COOLDOWN_MS - Date.now()
  if (left > 0) {
    const m = Math.ceil(left / 60000)
    const sec = Math.ceil((left % 60000) / 1000)
    btn.disabled = true
    btn.textContent = left >= 60000 ? `⬆ ${m}분 후` : `⬆ ${sec}초 후`
    if (!mgrBumpTimer) mgrBumpTimer = setInterval(mgrRefreshAllBumpBtns, 1000)
  } else {
    btn.disabled = false
    btn.innerHTML = marketIcon('up') + '끌올'
  }
}

function mgrRefreshAllBumpBtns() {
  const btns = document.querySelectorAll('[id^="bump-btn-"]')
  if (btns.length === 0) {
    clearInterval(mgrBumpTimer)
    mgrBumpTimer = null
    return
  }
  let anyWaiting = false
  btns.forEach((b) => {
    const id = b.id.replace('bump-btn-', '')
    const last = mgrBumpedAt[id] ? parseTs(mgrBumpedAt[id]) : 0
    if (last + BUMP_COOLDOWN_MS - Date.now() > 0) anyWaiting = true
    mgrRefreshBumpBtn(id)
  })
  if (!anyWaiting) {
    clearInterval(mgrBumpTimer)
    mgrBumpTimer = null
  }
}

async function mgrBump(id) {
  const btn = document.getElementById('bump-btn-' + id)
  const last = mgrBumpedAt[id] ? parseTs(mgrBumpedAt[id]) : 0
  if (last + BUMP_COOLDOWN_MS > Date.now()) {
    mgrRefreshBumpBtn(id)
    return
  }
  if (btn) {
    btn.disabled = true
    btn.textContent = '⬆ 올리는 중...'
  }
  const now = new Date().toISOString()
  const { data, error } = await db
    .from('Listing')
    .update({ bumpedAt: now })
    .eq('id', id)
    .select('id, bumpedAt')
  if (error) {
    alert(
      error.message.includes('5분')
        ? '끌어올리기는 5분에 한 번만 가능해요'
        : '끌어올리기 실패: ' + error.message,
    )
    mgrRefreshBumpBtn(id)
    return
  }
  if (!data || data.length === 0) {
    alert('끌어올리기에 실패했어요. 잠시 후 다시 시도해주세요.')
    mgrRefreshBumpBtn(id)
    return
  }
  mgrBumpedAt[id] = data[0].bumpedAt ?? now
  mgrRefreshBumpBtn(id)
  mgrToast('거래소 맨 위로 올렸어요 ⬆')
}

function mgrToast(msg) {
  let el = document.getElementById('mgr-toast')
  if (!el) {
    el = document.createElement('div')
    el.id = 'mgr-toast'
    el.style.cssText =
      'position:fixed;left:50%;bottom:28px;transform:translateX(-50%) translateY(10px);background:#111;color:#fff;font-size:13px;font-weight:700;padding:11px 18px;border-radius:999px;z-index:9999;opacity:0;transition:all .2s;pointer-events:none;'
    document.body.appendChild(el)
  }
  el.textContent = msg
  requestAnimationFrame(() => {
    el.style.opacity = '1'
    el.style.transform = 'translateX(-50%) translateY(0)'
  })
  clearTimeout(el._t)
  el._t = setTimeout(() => {
    el.style.opacity = '0'
    el.style.transform = 'translateX(-50%) translateY(10px)'
  }, 1800)
}

async function mgrDeleteListing(id) {
  if (!confirm('이 판매계정을 삭제할까요?')) return
  const { error } = await db.rpc('rl_remove', { p_listing: id })
  if (error) {
    alert('삭제 중 오류가 발생했어요: ' + error.message)
    return
  }
  location.reload()
}

async function mgrLogout() {
  await authSignOut()
}
