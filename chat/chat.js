'use strict'
const $ = id => document.getElementById(id)
$('navbar').innerHTML=renderNavbar()
const url = new URL(location.href)
const stages={chat:'문의',offer:'제안 검토',reserved:'예약중',waiting:'입금 대기',sent:'구매자 송금 신고',delivered:'인수 대기',hold:'거래 보류',done:'거래 완료',cancelled:'거래 취소'}
const esc = v => String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const clock = t=>new Date(t).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})
const money = n=>Number(n).toLocaleString('ko-KR')+'원'
let me, rooms=[], active=url.searchParams.get('id'), filter='all', busy=false, popupAction, toastTimer, syncing=false, again=false, log=[], showing='',pendingMsg=null
let sales=url.searchParams.get('sales')
if(!sales && ['sell','buy','unread'].includes(url.searchParams.get('filter')))filter=url.searchParams.get('filter')
function updateChatUrl(){
 const target=new URL('/chat/', location.href)
 if(active)target.searchParams.set('id',active)
 if(sales)target.searchParams.set('sales',sales)
 else if(filter!=='all')target.searchParams.set('filter',filter)
 history.replaceState(null,'',target)
}
const current=()=>rooms.find(r=>r.id===active)
const fail=e=>{const m=String(e?.message||e); notice(/[가-힣]/.test(m)?m:'처리하지 못했어요. 연결을 확인하고 다시 시도해 주세요.')}
function notice(message){
 $('notice').textContent=message; $('notice').hidden=false
 clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('notice').hidden=true,4500)
}
async function rpc(method,params={}){
 const {data,error}=await db.rpc('rl_'+method,params)
 if(error)throw error
 return data
}
function stageLabel(r){
 if(r.stage==='cancelled'&&!r.amount&&r.status==='sold')return '품절 · 제안 종료'
 if(r.stage==='sent'&&r.checked_at)return '계정 인계 대기'
 return stages[r.stage]
}
function itemCode(r){
 return r.seller===me&&r.number?'#'+esc(r.number)+' · ':''
}
function countdown(until){
 const seconds=Math.max(0,Math.ceil((Date.parse(until)-Date.now())/1000))
 return seconds?'남은 시간 '+Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0'):'기한 경과'
}
function showList(){
 for(const button of $('filters').children)button.classList.toggle('selected',button.dataset.mode===filter)
 $('listTitle').textContent=sales?'이 글의 채팅':'채팅'
 const filtered=rooms.filter(r=>!sales||(r.listing===sales&&r.seller===me)).filter(r=>filter==='all'||(filter==='buy'&&r.buyer===me)||(filter==='sell'&&r.seller===me)||(filter==='unread'&&r.unread))
 $('chats').innerHTML=filtered.map(r=>`<button class="${r.id===active?'selected':''}" data-id="${r.id}">
 <div class="pair"><b class="grow">${esc(r.nickname||'상대방')}</b><time>${clock(r.stamp)}</time></div>
 <p>${esc(r.preview||'첫 메시지를 보내 보세요')}</p><div class="line"><span class="tag">${stageLabel(r)}</span>
 <span class="grow">${itemCode(r)}${esc(r.title)} · ${money(r.amount||r.price)}</span>${r.unread?'<span class="count">'+r.unread+'</span>':''}</div></button>`).join('')||'<p style="padding:18px">표시할 대화가 없어요.</p>'
}
function selectRoom(id){
 $('deal').replaceChildren(); $('quick').value=''; active=id; log=[]; showing=''; $('text').value=''; $('stream').replaceChildren(); $('popup').close()
 updateChatUrl()
 layout(); sync()
}
function layout(){
 const r=current()
 document.body.classList.toggle('inside',!!r)
 $('room').hidden=!r; $('empty').hidden=!!r; showList()
 if(!r)return
 $('nickname').textContent=r.nickname||'상대방'
 $('block').textContent=r.blocked?'차단 해제':'차단'
 $('send').hidden=r.blocked
 const opened=$('deal').querySelector('.private-note')?.open
 $('deal').innerHTML=deal(r)
 if(opened&&$('deal').querySelector('.private-note'))$('deal').querySelector('.private-note').open=true
 $('responses').hidden=r.seller!==me||r.blocked
}
function deal(r){
 const buyer=r.buyer===me, amount=r.amount||r.price
 let tip='',buttons=''
 function add(action,label,primary=false){buttons+='<button data-action="'+action+'" class="'+(primary?'primary':'')+'">'+label+'</button>'}
 switch(r.stage){
 case 'chat':
  tip=r.stock?(buyer?'수수료 0원 직거래 · 금액을 제안해도 예약되지는 않아요.':'구매자가 금액을 제안하면 수락할 수 있어요.'):'지금은 판매 가능한 재고가 없어요.'
  if(buyer&&r.stock&&!r.blocked)add('offer','거래 제안하기',true)
  break
 case 'offer':
  tip=buyer?'판매자가 제안을 검토 중이에요. 수락 전에는 송금하지 마세요.':'수락하면 재고 1개를 예약해요. 입금 정보는 이 구매자에게만 공개돼요.'
  if(!r.stock)tip='남은 재고가 없어요. 이 제안으로 송금하지 마세요.'
  if(!buyer&&r.stock&&!r.blocked)add('accept','제안 수락',true)
  add('cancel',buyer?'제안 철회':'거절');break
 case 'reserved':
  tip=buyer?'계좌를 열기 전까지 취소할 수 있어요. 리세리스트는 대금을 보관하지 않아요.':'구매자가 계좌를 확인하기 전까지 재고를 확보해요.'
  if(buyer)add('reveal','입금 정보 확인',true)
  add('cancel','예약 취소');break
 case 'waiting':
  tip=buyer?'송금 전 예금주와 금액을 확인하세요. 직접 이체 후 송금했어요를 누르세요. 입금·환불은 보장되지 않아요.':'구매자의 송금 신고를 기다리고 있어요. 계정은 실제 입금 내역 확인 후 전달하세요.'
  if(buyer)add('sent','송금했어요',true)
  add('hold','취소 요청');break
 case 'sent':
  tip=buyer?'송금 신고를 보냈어요. 판매자가 입금 내역을 확인할 때까지 추가 송금하지 마세요.':'구매자가 송금했다고 신고했어요. 은행 앱에서 입금 내역과 금액을 직접 확인한 뒤 계정을 전달하세요.'
  if(r.checked_at){
    tip=buyer?'판매자가 입금을 확인했어요. 계정 인계를 기다려 주세요.':'입금 내역 확인을 기록했어요. 계정을 이전한 뒤 전달 완료를 눌러 주세요.'
    if(!buyer)add('deliver','계정 전달 완료',true)
  }else if(!buyer)add('payment','입금 내역 확인',true)
  add('hold','문제 발생 · 취소');break
 case 'delivered':
  tip=buyer?'로그인, 캐릭터·재화, 연동 및 관리 권한을 모두 확인하세요.':'구매자가 계정을 확인하고 있어요.'
  if(buyer)add('receive','인수 확인',true)
  add('hold','문제 발생 · 취소');break
 case 'hold':
  tip='거래를 보류했어요. 양측이 확인하기 전까지 재판매되지 않아요.'
  if(!r.sent_at){
    if(buyer)add('sent','송금했어요',true)
    if(r.cancel_by!==me)add('unpaid',buyer?'미송금 확인 · 취소':'미입금 확인 · 취소')
    else tip='미입금 취소에 대한 상대방의 확인을 기다려요.'
  }else if(!r.returned){
    if(!buyer)add('return','계정 보유·반환 확인',true)
    else tip='구매자 송금 신고가 기록됐어요. 환불 및 계정 반환 방법을 협의하세요.'
  }else if(!r.refunded){
    if(!buyer)add('refund','환불 송금 완료',true)
    tip='계정 보유 확인 완료 · 판매자가 직접 환불할 차례예요.'
  }else{
    tip='환불 송금 알림 · 구매자는 실제 환불 내역을 확인하세요.'
    if(buyer)add('refunded','환불 수령 확인',true)
  }
  if(r.resume_by===me)tip+=' 상대방의 재개 동의를 기다려요.'
  if(!r.returned&&r.resume_by!==me)add('resume',r.resume_by?'재개 동의':'거래 재개 요청')
  break
 case 'done':
  tip='구매자가 계정 인수를 확인했어요.'
  if(!buyer)buttons='<a href="/trade/register/?copy='+encodeURIComponent(r.listing)+'">같은 조건으로 새 글 등록 →</a>'
  if(buyer)buttons='<a href="/review/?tradeId='+encodeURIComponent(r.trade_id)+'">거래 후기 작성 →</a>'
  break
 case 'cancelled': tip=!r.amount&&r.status==='sold'?'다른 구매자에게 판매가 완료됐어요. 송금하지 마세요.':'취소 절차가 완료됐어요.';break
 }
 const bank=r.stage==='waiting'&&buyer?'<div class="bank">'+esc(r.bank||'입금 정보를 다시 불러오세요.')+'</div>':''
 const note=!buyer&&r.note?'<details class="private-note"><summary>판매자 메모</summary>'+esc(r.note)+'</details>':''
 const comparison=r.stage==='offer'&&r.price>0?'<small>등록가 '+money(r.price)+' · '+(r.amount===r.price?'동일 금액':(Math.abs(r.amount-r.price)*100/r.price).toFixed(1)+'% '+(r.amount<r.price?'낮음':'높음'))+'</small>':''
 const deadline=['offer','reserved'].includes(r.stage)&&r.until_at?'<small id="countdown">'+countdown(r.until_at)+'</small>':r.until_at&&r.stage!=='hold'?'<small>'+(r.stage==='waiting'?'입금 예정 · 자동 취소 없음':'만료 예정')+' '+clock(r.until_at)+'</small>':''
 return `<div class="pair"><a class="ellipsis" href="/listing/?id=${encodeURIComponent(r.listing)}">${itemCode(r)}${esc(r.title)} ↗</a><span class="tag">${stageLabel(r)}</span></div>
 <div class="pair"><strong>${money(amount)}</strong>${!buyer&&r.slot?'<small>재고 #'+r.slot+'</small>':''}${deadline}</div>
 ${comparison}${note}${bank}<p>${tip}</p>${buttons?'<div class="actions">'+buttons+'</div>':''}`
}
const prompts={
 payment:['입금 내역 확인','은행 앱에서 이 거래의 금액이 실제로 입금된 것을 직접 확인했나요? 송금 신고나 캡처만으로 확인하지 마세요. 확인을 기록해도 계정은 자동 전달되지 않아요.'],
 offer:['거래 제안','계정 1개에 지불할 최종 금액을 적어 주세요. 제안은 10분 동안 유효해요.','금액(원)'],
 accept:['거래 제안 수락','이 구매자에게 송금용 계좌 정보를 제공하고 재고 1개를 예약해요. 계좌 공개 후에는 일방 취소할 수 없어요. 입력한 계좌 정보는 예약 만료·취소·완료 시 삭제돼요.','은행','계좌번호','예금주'],
 reveal:['입금 정보 확인','판매자에게 직접 송금하는 거래예요. 리세리스트는 입금과 환불을 보장하지 않아요. 계좌를 열면 양측 확인 후에만 취소할 수 있어요.'],
 cancel:['제안·예약 취소','아직 입금 정보가 공개되지 않았어요. 취소할까요?'],
 sent:['송금했어요','실제로 이체를 마쳤나요? 구매자 송금 신고 시각과 거래 금액이 기록돼요. 판매자가 은행 앱에서 직접 입금을 확인해야 해요.'],
 deliver:['계정 전달 완료','은행 앱에서 실제 입금을 확인하고 계정 이전을 마쳤나요? 구매자의 송금 신고나 이체 캡처만 보고 전달하지 마세요.'],
 receive:['거래 완료','로그인, 계정 구성, 연동과 관리 권한 이전이 모두 정상인가요? 완료 후에는 신고를 통해 문제를 접수할 수 있어요.'],
 hold:['거래 보류','거래를 보류하고 취소나 문제 해결을 협의할까요? 자동으로 환불되지는 않아요.'],
 unpaid:['미입금 거래 취소','돈이 오가지 않았음을 확인했나요? 두 사람 모두 확인하면 재고가 판매 상태로 돌아가요.'],
 resume:['거래 재개','문제가 해결됐나요? 양쪽이 동의하면 보류 전 단계로 돌아가요.'],
 return:['계정 반환 확인','상대와 취소에 합의하고 계정 관리 권한을 돌려받았거나 아직 전달하지 않았나요? 이후 환불을 진행해 주세요.'],
 refund:['환불 송금 완료','구매자에게 실제로 환불 송금을 마쳤나요?'],
 refunded:['환불 수령 확인','은행 내역에서 실제 환불액을 확인했나요? 확인하면 거래가 취소되고 재판매가 가능해져요.'],
 report:['신고하기','운영자에게 신고 사유와 거래번호가 전달돼요. 입금 정보 공개 후 진행 중인 거래는 보류됩니다.','신고 내용'],
 block:['차단','이 사용자와 새 메시지와 제안을 주고받을 수 없어요.'],
 unblock:['차단 해제','다시 대화할 수 있어요.']
}
function ask(action){
 const r=current();if(!r||busy)return
 const [title,desc,...labels]=prompts[action]
 popupAction={action,id:r.id,rev:r.rev}
 $('promptTitle').textContent=title
 $('promptDesc').textContent=(r.amount?money(r.amount)+' · ':'')+desc
 $('fields').innerHTML=labels.map((t,i)=>'<label>'+t+'<input autocomplete="off" required maxlength="'+(action==='report'?500:30)+'" '+(action==='offer'?'type="number" min="1" max="999999999" value="'+r.price+'" inputmode="numeric"':action==='accept'&&i===1?'inputmode="numeric" pattern="[0-9\\- ]{5,30}"':'')+'></label>').join('')
 $('go').textContent=title
 $('popup').showModal()
}
async function act(data,value='',nonce=crypto.randomUUID()){
 if(busy||active!==data.id)return false
 busy=true;$('go').disabled=true
 try{
   if(data.action==='payment')await rpc('confirm_payment',{p_room:data.id,p_rev:data.rev})
   else await rpc('act',{p_room:data.id,p_action:data.action,p_rev:data.rev,p_value:value,p_nonce:nonce})
   if(data.action==='report')notice('신고가 접수됐어요.')
   return true
 }catch(e){fail(e);return false}
 finally{busy=false;$('go').disabled=false;sync()}
}
$('dialogForm').onsubmit=async e=>{
 e.preventDefault()
 if(popupAction.action==='prefs')return savePreferences()
 const v=[...$('fields').querySelectorAll('input')].map(i=>i.value.trim()).join(' ')
 const p=popupAction
 if(p.action==='accept'&&[...$('fields').querySelectorAll('input')].some(i=>!i.value.trim()))return
 $('fields').replaceChildren()
 $('popup').close()
 await act(p,v)
}
$('popup').onclose=()=>{if(!$('popup').open)$('fields').replaceChildren()}
$('dismiss').onclick=()=>$('popup').close()
$('deal').onclick=e=>{if(e.target.dataset.action)ask(e.target.dataset.action)}
$('report').onclick=()=>ask('report')
$('block').onclick=()=>ask(current().blocked?'unblock':'block')
$('filters').onclick=e=>{
 if(!e.target.dataset.mode)return
 sales=null
 filter=e.target.dataset.mode
 updateChatUrl()
 showList()
}
$('back').onclick=()=>selectRoom(null)
$('chats').onclick=e=>{const b=e.target.closest('button[data-id]');if(b)selectRoom(b.dataset.id)}
$('send').onsubmit=async e=>{
 e.preventDefault()
 const r=current(),v=$('text').value.trim()
 if(!v||!r||busy)return
 if(!pendingMsg||pendingMsg.id!==r.id||pendingMsg.v!==v)pendingMsg={id:r.id,v,n:crypto.randomUUID()}
 if(await act({id:r.id,rev:r.rev,action:'message'},v,pendingMsg.n)){
   if(active===r.id&&$('text').value.trim()===v)$('text').value=''
   pendingMsg=null
 }
}
$('photo').onchange=async e=>{
 const f=e.target.files[0],r=current();e.target.value=''
 if(!f||!r||busy)return
 if(!['image/jpeg','image/png','image/webp'].includes(f.type)||f.size>5242880)return notice('JPG, PNG, WebP 5MB 이하만 가능해요.')
 if(!confirm('사진에 인증번호나 개인정보가 없는지 확인했나요?'))return
 try{
  const path=r.id+'/'+me+'/'+crypto.randomUUID()+'.'+f.type.split('/')[1]
  const {error}=await db.storage.from('rl-images').upload(path,f,{contentType:f.type})
  if(error)throw error
  await act({id:r.id,rev:r.rev,action:'photo'},path)
 }catch(err){fail(err)}
}
async function paint(r,older=false){
 const stream=$('stream'), height=stream.scrollHeight, pos=stream.scrollTop
 const bottom=showing!==r.id||height-pos-stream.clientHeight<100||log.at(-1)?.author===me
 showing=r.id
 stream.innerHTML=(log.length&&log.length%80===0?'<button id="earlier">이전 대화</button>':'')+
 '<div class="event">수수료 0원 · 직거래<br>대금 예치 서비스가 없어요. 비밀번호·인증번호를 채팅에 남기지 마세요. <a href="/privacy/" target="_blank" rel="noopener">개인정보 안내</a></div>'+
 log.map(m=>{
   if(m.kind==='event')return '<div class="event">'+esc(m.body)+' · '+clock(m.stamp)+'</div>'
   const mine=m.author===me
   return '<div class="bubble '+(mine?'mine':'')+'"><div>'+(m.kind==='photo'?'<img alt="대화 사진" data-photo="'+esc(m.body)+'">':esc(m.body))+'</div><time>'+(mine&&m.seq<=r.seen?'읽음\n':'')+clock(m.stamp)+'</time></div>'
 }).join('')
 if(older)stream.scrollTop=pos+stream.scrollHeight-height
 else stream.scrollTop=bottom?stream.scrollHeight:pos
 const earlier=$('earlier')
 if(earlier)earlier.onclick=async()=>{
   try{
    earlier.disabled=true
    const before=log[0].seq
    const more=await rpc('log',{p_room:r.id,p_before:before})
    if(r.id!==active||log[0]?.seq!==before)return
    if(!more.length){earlier.remove();return}
    log=more.reverse().concat(log);paint(r,true)
   }catch(e){earlier.disabled=false;fail(e)}
 }
 for(const img of stream.querySelectorAll('img[data-photo]')){
   db.storage.from('rl-images').createSignedUrl(img.dataset.photo,300).then(({data})=>{
     if(!data||!img.isConnected)return
     img.onload=()=>{if(bottom&&!older)stream.scrollTop=stream.scrollHeight}
     img.src=data.signedUrl
     img.onclick=async()=>{
       const tab=window.open('about:blank','_blank')
       if(tab)tab.opener=null
       try{
         const {data,error}=await db.storage.from('rl-images').createSignedUrl(img.dataset.photo,60)
         if(error||!data||!tab)throw error||Error()
         tab.location.replace(data.signedUrl)
       }catch(e){tab?.close();fail(e)}
     }
   })
 }
}
async function sync(){
 if(!me||document.hidden)return
 if(syncing){again=true;return}
 syncing=true
 try{
   const prev=current()
   const inbox=await rpc('inbox')
   const selected=inbox.find(item=>item.id===active)
   if(selected?.stage==='waiting'&&selected.buyer===me){
     const [details]=await rpc('inbox',{p_room:selected.id})
     if(details&&active===selected.id)Object.assign(selected,details)
   }
   rooms=inbox
   layout()
   const r=current()
   if(!r)return
   if(showing!==r.id||prev?.stamp!==r.stamp||r.unread||!log.length){
     const newest=await rpc('log',{p_room:r.id})
     if(active!==r.id)return
     const seq=newest[0]?.seq
     if(seq&&log.length&&prev?.id===r.id&&log.some(m=>m.seq===newest.at(-1)?.seq))
        log=log.filter(m=>m.seq<newest.at(-1).seq).concat(newest.reverse())
     else log=newest.reverse()
     paint(r)
     if(seq&&r.unread&&!document.hidden&&document.hasFocus())await rpc('read',{p_room:r.id,p_seq:seq})
   }else if(prev?.seen!==r.seen)paint(r)
 }catch(e){fail(e)}
 finally{syncing=false;if(again){again=false;sync()}}
}
function initReplies(){
 const key='rl.replies.'+me
 let replies=['지금 거래 가능해요. 금액을 제안해 주세요.','입금 내역을 확인한 뒤 계정을 전달할게요.']
 try{const items=JSON.parse(localStorage.getItem(key));if(Array.isArray(items))replies=items}catch{}
 function draw(){
   $('quick').replaceChildren(new Option('자주 쓰는 답변',''),...replies.map((r,i)=>new Option(r,String(i))))
 }
 function save(){
   try{localStorage.setItem(key,JSON.stringify(replies))}catch{notice('이 기기에 저장하지 못했어요.')}
   draw()
 }
 draw()
 $('quick').onchange=()=>{
   if($('quick').value==='')return
   if(!$('text').value||confirm('작성 중인 메시지를 바꿀까요?'))$('text').value=replies[Number($('quick').value)]
   $('text').focus()
 }
 $('save-reply').onclick=()=>{
   const reply=prompt('이 브라우저에 저장할 답변 (300자) · 개인정보나 계좌번호는 입력하지 마세요.')?.trim()
   if(!reply)return
   if(reply.length>300||replies.length>=20)return notice('답변은 300자 이내, 최대 20개까지 저장해요.')
   replies.push(reply);save()
 }
 $('drop-reply').onclick=()=>{
   if(!$('quick').value)return notice('삭제할 답변을 먼저 선택하세요.')
   if(confirm('선택한 답변을 삭제할까요?')){replies.splice(Number($('quick').value),1);save()}
 }
}
async function initChat(){
 const u=await requireAuth();if(!u)return
 me=u.id
 initReplies()
 setInterval(()=>{
   const timer=$('countdown'),r=current()
   if(timer&&r?.until_at){
     timer.textContent=countdown(r.until_at)
     if(Date.parse(r.until_at)<=Date.now()){
       const accept=$('deal').querySelector('[data-action="accept"],[data-action="reveal"]')
       if(accept)accept.disabled=true
     }
   }
 },1000)
 if(url.searchParams.has('listing')){
   try{active=await rpc('open',{p_listing:url.searchParams.get('listing')});history.replaceState(null,'','/chat/?id='+active)}
   catch(e){fail(e)}
 }
 await sync()
 db.channel('rl-chat').on('postgres_changes',{event:'*',schema:'public',table:'rl_pulse',filter:'owner_id=eq.'+me},sync).subscribe()
 setInterval(sync,12000)
 document.addEventListener('visibilitychange',sync)
 window.addEventListener('focus',sync)
}
initChat().catch(fail)

$('push').onclick=async()=>{
 try{
  const prefs=await rpc('preferences')
  const available=!!(prefs.key&&'PushManager' in window&&'Notification' in window&&'serviceWorker' in navigator)
  popupAction={action:'prefs',...prefs,available}
  $('promptTitle').textContent='채팅 알림 설정'
  $('promptDesc').textContent='알림에는 대화와 계좌 정보가 포함되지 않아요. 푸시는 마지막으로 설정한 기기 하나에서 받아요.'
  $('fields').innerHTML='<label><input type="checkbox" id="pushOpt" '+(prefs.push?'checked ':'')+(available||prefs.push?'':'disabled')+'> 새 대화 푸시 알림</label>'+
  (available?'':'<small>현재 브라우저에서 새 푸시를 등록할 수 없어요.</small>')+
  '<label><input type="checkbox" id="mailOpt" '+(prefs.email?'checked':'')+'> 5분 이상 안 읽은 대화 이메일 받기</label>'
  $('go').textContent='설정 저장'
  $('popup').showModal()
 }catch(e){fail(e)}
}
async function savePreferences(){
 const p=popupAction,enable=$('pushOpt').checked,email=$('mailOpt').checked
 $('go').disabled=true
 let sub=null,failed=false
 try{
  if(enable&&p.available){
   try{
    if(await Notification.requestPermission()!=='granted')throw Error()
    await navigator.serviceWorker.register('/chat/worker.js',{scope:'/chat/'})
    const reg=await navigator.serviceWorker.ready
    if(reg.scope!==location.origin+'/chat/')throw Error()
    const bytes=Uint8Array.from(atob(p.key.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))
    sub=(await reg.pushManager.getSubscription()||await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes})).toJSON()
   }catch{failed=true}
  }else if(!enable)sub={}
  await rpc('preferences',{p_email:email,p_sub:sub})
  $('popup').close()
  notice(failed?'이메일 설정만 저장했어요. 브라우저 알림 권한을 확인하세요.':'알림 설정을 저장했어요.')
 }catch(e){$('popup').close();fail(e)}
 finally{$('go').disabled=false}
}
