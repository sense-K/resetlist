const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict')
const file=p=>fs.readFileSync(p,'utf8')
const config=file('js/config.js')
const pages=['index.html','trade/register/index.html','trade/bulk/index.html','listing/index.html','review/index.html','chat/reports.html','chat/index.html','privacy/index.html']
for(const path of pages){
 const page=file(path)
 const scripts=[...page.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)]
 const src=scripts.filter(m=>!m[1].includes('application/ld+json')).map(m=>m[2]).join('\n;\n')
 new vm.Script(config+'\n;\n'+src,{filename:path})
}
const chat=file('chat/chat.js')
new vm.Script(config+'\n;\n'+chat)
const nodes={},html=file('chat/index.html')
for(const [,id] of html.matchAll(/ id="([\w-]+)"/g)) nodes[id]={}
const ctx=vm.createContext({URL,location:{href:'https://example.test/chat/'},document:{getElementById:id=>nodes[id]},renderNavbar:()=>'',requireAuth:async()=>null})
vm.runInContext(chat,ctx)
const render=(user,stage,other={})=>vm.runInContext("me='"+user+"';deal("+JSON.stringify({stage,buyer:'b',seller:'s',stock:1,price:10000,bank:'PRIVATE',title:'<script>',...other})+")",ctx)
const action=(a)=>'data-action="'+a+'"'
for(const [stage,role,a] of [['chat','b','offer'],['offer','s','accept'],['reserved','b','reveal'],['waiting','b','sent'],['sent','s','payment'],['delivered','b','receive']]){
 const page=render(role,stage)
 assert(page.includes(action(a)),stage)
 assert(!render(role==='b'?'s':'b',stage).includes(action(a)))
 assert(!page.includes('<script>'))
 assert.equal(page.includes('PRIVATE'),stage==='waiting')
}
assert(!render('s','offer',{stock:0}).includes(action('accept')))
assert(!render('b','chat',{stock:0}).includes(action('offer')))
assert(render('b','hold',{cancel_by:'s'}).includes(action('sent')))
assert(!render('s','hold',{sent_at:'now'}).includes(action('unpaid')))
assert(render('b','hold',{sent_at:'now',returned:true,refunded:true}).includes(action('refunded')))
assert(!render('s','hold',{sent_at:'now',returned:true,refunded:true}).includes(action('refunded')))
assert(render('b','done',{trade_id:'trade'}).includes('/review/?tradeId=trade'))
assert(!render('s','done').includes('/review/'))
console.log('Page scripts parsed, buyer/seller controls, privacy, refund and review checks passed')
assert(render('b','waiting').includes('>송금했어요</button>'))
for(const user of ['b','s'])assert(render(user,'sent').includes('>구매자 송금 신고</span>'))
assert(render('s','sent').includes('은행 앱에서 입금 내역과 금액을 직접 확인'))
assert(!render('s','sent').includes('입금 확인 완료'))

assert(render('s','sent',{checked_at:'now'}).includes(action('deliver')))
assert(!render('s','sent').includes(action('deliver')))
assert(!render('b','offer',{number:23,note:'SECRET'}).includes('SECRET'))
assert(render('s','offer',{number:23,note:'SECRET',amount:8000}).includes('20.0%'))
