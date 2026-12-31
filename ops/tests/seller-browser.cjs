// Local PostgreSQL Unix socket only. All test data is rolled back.
// Run with a local static server on 127.0.0.1:3000. Requires pg and playwright-core.
const {chromium}=require('playwright-core'), {Client}=require('pg'),assert=require('node:assert/strict'),{execFileSync}=require('child_process')
assert(process.env.PGHOST?.startsWith('/'),'Provide a local PostgreSQL socket directory')
const c=new Client({host:process.env.PGHOST,user:'postgres',database:'postgres'})
let browser
;(async()=>{
 await c.connect()
 const sql=execFileSync('node',['ops/tests/test-sql.mjs'],{encoding:'utf8'}).split('rollback;')[0]
 await c.query(sql.split('create function fixture.act')[0])
 await c.query(`insert into fixture."Game" values ('game','명조'); insert into fixture."Server" values ('server','game','아시아');`)
 const base='http://127.0.0.1:3000'
 let key
 browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true})
 const pages=[],errors=[]
 const shop=await import('../../functions/shop/[username].js')
 const catalog=async()=> (await c.query('select * from fixture."Listing" where "gameId"=$1 order by price',['game'])).rows
 async function renderShop(){
   const ads=await catalog()
   const fetch=global.fetch
   try{
    global.fetch=async url=>Response.json(url.includes('User?')?[{id:'s',username:'seller',nickname:'판매자'}]:ads.filter(l=>l.status!=='paused').map(l=>({...l,game:{nameKo:'명조',slug:'wuwa'}})))
    return await (await shop.onRequest({params:{username:'seller'}})).text()
   }finally{global.fetch=fetch}
 }
 for(const id of ['s','x','y']){
  const p=await browser.newPage({viewport:{width:360,height:740}})
  pages.push(p);p.setDefaultTimeout(9000)
  p.on('pageerror',e=>{errors.push(e.message);console.log(e.message)})
  await p.route('**/*',r=>r.request().url().startsWith(base)&&!r.request().url().includes('/api/')?r.continue():r.abort())
  await p.route('**/shop/seller',async r=>r.fulfill({contentType:'text/html',body:await renderShop()}))
  await p.exposeFunction('catalog',catalog)
  await p.exposeFunction('callDb',async (method,params)=>{
    const functions=['rl_confirm_payment','rl_sales','rl_inventory','rl_manage','rl_publish','rl_act','rl_open','rl_inbox','rl_read','rl_log']
    assert(functions.includes(method))
    assert(Object.keys(params).every(k=>/^p_[a-z_]+$/.test(k)))
    const args=Object.keys(params).map((k,i)=>k+'=> $'+(i+1)).join(',')
    try{
     const q=await c.query('select fixture.'+method+'('+args+') as result from (select set_config(\'rltest.actor\',$'+(Object.keys(params).length+1)+',true) as actor) p where actor is not null',[...Object.values(params).map(v=>method==='rl_publish'?JSON.stringify(v):v),id])
     if(method==='rl_publish')key=q.rows[0].result[0]
     return {data:['rl_inbox','rl_log'].includes(method)?q.rows.map(r=>r.result):q.rows[0]?.result}
    }catch(e){console.log(method,e.message);throw e}
  })
  p.on('dialog',async d=>{console.log(d.message());await d.accept(d.type()==='prompt'?'공급처 7':undefined)})
  await p.exposeFunction('readAd',async()=> (await c.query('select * from fixture."Listing" where id=$1',[key])).rows[0])
  await p.addInitScript(id=>{
    const user={id,email:id+'@example.invalid',nickname:id,username:id==='s'?'seller':id}
    const game={id:'game',nameKo:'명조',slug:'wuwa'},server={id:'server',nameKo:'아시아'}
    const character={id:'hero',nameKo:'카르테시아',tier:'S'},currency={id:'coin',nameKo:'별의 소리'}
    const db={rpc:(m,args)=>callDb(m,args||{}),auth:{getSession:async()=>({data:{session:{user}}}),getUser:async()=>({data:{user}})},from(table){
      const data={User:[user],Game:[game,...Array.from({length:14},(_,i)=>({...game,slug:'test'+i,id:i+'',nameKo:'게임'+i}))],Server:[server],Currency:[currency],Character:[character]}[table]||[]
      return new Proxy({async then(res){res({data:table==='Listing'?(await catalog()).map(l=>({...l,game,server,characters:[{character}]})):data})},async single(){return {data:table==='Listing'?{...await readAd(),game,server,user:{nickname:'판매자',username:'s'},createdAt:new Date().toISOString(),characters:[{character,count:1}],currencies:[{currency,amount:3000}]}:data[0]}},maybeSingle(){return {data:data[0]}}},{get:(t,k,r)=>t[k]||(()=>r)})
    },channel(){return this},on(){return this},subscribe(){}}
    window.supabase={createClient:()=>db}
  },id)
 }
 const [s,a,b]=pages
 const shot=async n=>{
   assert.equal(await s.evaluate(()=>current().stage),n)
   assert(await s.evaluate(()=>document.body.scrollWidth<=innerWidth))
 }
 const sync=async p=>{await p.evaluate(()=>sync());await p.waitForFunction(()=>!syncing)}
 const act=async(p,name,values=[])=>{
  await sync(p);await p.click('[data-action='+name+']')
  if(p===s)console.log(name,await p.innerText('#dialogForm'))
  for(let i=0;i<values.length;i++)await p.locator('#fields input').nth(i).fill(values[i])
  await p.click('#go');await p.waitForFunction(()=>!busy&&!syncing)
 }
 await s.goto(base+'/')
 await s.click('.guild-buttons a:first-child')
 await s.click('#gcard-game')
 await s.click('#contents summary')
 await s.fill('#char-search','카르')
 await s.click('#char-hero')
 await s.fill('#currency-input-coin','3000')
 await s.fill('#price-input','25000')
 await s.fill('#desc-input','미연동 테스트 계정')
 console.log('form height',await s.evaluate(()=>document.body.scrollHeight))
 await s.reload()
 await s.waitForSelector('#gcard-game')
 await s.waitForFunction(()=>document.getElementById('price-input').value==='25,000')
 assert.equal(await s.inputValue('#desc-input'),'미연동 테스트 계정')
 await s.click('.seller-tools button.primary')
 assert((await s.innerText('#sale-preview')).includes('카르테시아'))
 await s.click('#sale-preview button')
 await s.click('#submit-btn')
 await s.waitForSelector('a[href*="sales="]')
 console.log('published',await s.innerText('.trade-panel'))
 const url=s.url()
 await s.click('a[href*="sales="]')
 for(const p of [a,b]){
  await p.goto(url)
  await p.click('.trade-dock a')
  await p.waitForSelector('#text')
  await p.fill('#text','지금 거래 가능한가요?')
  await p.click('#send button')
  await p.waitForFunction(()=>!busy&&!syncing)
  await act(p,'offer',[p===a?'22000':'23000'])
 }
 const room=await a.evaluate(()=>active)
 await sync(s);console.log('inbox',await s.innerText('#chats'))
 await s.click('[data-id="'+room+'"]')
 await shot('offer')
 await s.selectOption('#quick','0')
 assert.match(await s.inputValue('#text'),/거래 가능/)
 await s.fill('#text','')
 await act(s,'accept',['은행','123456','테스트'])
 await shot('reserved')
 await sync(b);console.log('other buyer',await b.innerText('#deal'))
 await act(a,'reveal')
 await sync(s);await shot('waiting')
 await act(a,'sent')
 await sync(s);await shot('sent')
 await s.fill('#text','테스트 계정 인계 완료')
 await s.click('#send button')
 await s.waitForFunction(()=>!busy&&!syncing)
 await act(s,'payment'); await act(s,'deliver')
 await shot('delivered')
 await act(a,'receive')
 await sync(s);await shot('done')
 const state=await c.query('select l.status,l.stock,l.price,t."dealPrice",t.status as trade from fixture."Listing" l join fixture."Trade" t on l.id=t."listingId" where l.id=$1',[key])
 console.log(state.rows)
 assert.equal(state.rows[0].status,'sold')
 await s.goto(url); await s.waitForSelector('.detail-wrap')
 assert.match(await s.innerText('.detail-wrap'),/내 거래 내역 · 22,000원/)
 await s.click('a[href*="register/?copy="]')
 await s.waitForFunction(()=>document.getElementById('price-input').value==='25,000')
 assert.equal(await s.inputValue('#stock-input'),'1')
 await s.click('#clear-draft')
 await s.waitForFunction(()=>document.getElementById('price-input').value==='')

 await sync(b)
 assert.match(await b.innerText('#deal'),/제안 종료/)
 await s.goto(base+'/chat/?filter=sell'); await s.waitForSelector('#chats button'); console.log('after inbox',await s.innerText('#chats'))
 await s.goto(base+'/trade/wuwa/')
 await s.click('.content-header a')
 await s.waitForSelector('#gcard-game')
 await s.waitForSelector('#gcard-game.selected')
 await s.goto(base+'/trade/bulk/')
 await s.click('#gcard-game')
 await s.waitForSelector('[oninput^="handleBulkCurrencyInput"]')
 const price=s.locator('.row-inputs input'), coin=s.locator('[oninput^="handleBulkCurrencyInput"]')
 await price.first().fill('24000'); await coin.first().fill('3000');await s.fill('.account-row textarea','아시아 미연동')
 await s.click('.account-row-header button:first-of-type')
 assert.equal(await price.nth(1).inputValue(),'24,000')
 assert.equal(await coin.nth(1).inputValue(),'3,000')
 await s.click('.seller-box summary')
 await s.fill('#common-price','23000')
 await s.click('[onclick="applyCommon()"]')
 assert.equal(await price.nth(1).inputValue(),'23,000')
 await s.reload()
 await s.waitForFunction(()=>document.querySelectorAll('.account-row').length===2)
 await s.click('.seller-box summary')
 const {zipSync,strToU8}=require('../../js/vendor/fflate-0.8.2.js')
 const buffer=Buffer.from(zipSync({
   'xl/workbook.xml':strToU8('<workbook xmlns:r="urn:r"><sheet r:id="r1"/></workbook>'),
   'xl/_rels/workbook.xml.rels':strToU8('<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>'),
   'xl/worksheets/sheet1.xml':strToU8('<worksheet><sheetData>'+[['가격','설명','캐릭터','재화'],['24800','테스트','카르테시아:2','별의 소리:200']].map((row,i)=>'<row>'+row.map((v,j)=>'<c r="'+'ABCD'[j]+(i+1)+'"><is><t>'+v+'</t></is></c>').join('')+'</row>').join('')+'</sheetData></worksheet>')
 }))
 await s.setInputFiles('#import-file',{name:'sample.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer})
 await s.waitForFunction(()=>document.getElementById('import-result').textContent.length)
 console.log('xlsx',await s.innerText('#import-result'))
 assert.equal(await price.first().inputValue(),'24,800')
 await s.setInputFiles('#import-file',{name:'sample.csv',mimeType:'text/csv',buffer:Buffer.from('가격,설명,캐릭터,재화\n24000,"테스트, 1",카르테시아:1,별의 소리:3000\n26000,테스트2,,별의 소리:5000')})
 await s.waitForFunction(()=>document.querySelectorAll('.account-row').length===2)

 console.log('new row', await price.nth(1).inputValue(),await coin.nth(1).inputValue())
 await s.click('#submit-btn')
 await s.waitForURL('**/mypage/',{waitUntil:'commit'})
 console.log('published bulk',(await c.query('select price,status from fixture."Listing" where "gameId"=$1',['game'])).rows)
 const shopUrl=base+'/shop/seller'
 await s.goto(shopUrl)
 // Cancelled purchases with missing background artwork.
 await s.route('**/missing-*',r=>r.fulfill({status:404,body:''}))
 await s.evaluate(()=>{
   const make=(imageUrl,artImageUrl,status='cancelled')=>({
     status,createdAt:new Date().toISOString(),
     listing:{id:'cookie',price:79800,game:{nameKo:'쿠키런킹덤',emoji:'🍪',imageUrl,artImageUrl}}
   })
   mgrRenderPurchases([{listing:null,status:'cancelled'},make('/favicon.svg','/missing-art'),
     make('/missing-icon','/img/guild/sky.webp','completed'),make('/missing-icon','/missing-art'),make(null,null)])
 })
 await s.waitForFunction(()=>document.querySelectorAll('#shop-purchases-list img').length===2)
 const thumbs=s.locator('#shop-purchases-list img')
 assert.deepEqual(await thumbs.evaluateAll(imgs=>imgs.map(i=>[i.getAttribute('src'),i.naturalWidth>0])),[['/favicon.svg',true],['/img/guild/sky.webp',true]])
 assert.deepEqual(await s.locator('.my-listing-thumb-placeholder').allTextContents(),['🍪','🍪'])
 await s.click('#inventory-panel summary')
 assert.match(await s.innerText('.seller-totals'),/22,000원/)
 await s.fill('#inventory-search','카르테시아')
 await s.click('[data-edit="0"]')
 await s.waitForSelector('text=공급처 7')
 await s.selectOption('#inventory-filter','active')
 await s.check('#inventory-all')
 assert.equal(await s.innerText('#inventory-count'),'2개 선택')
 await Promise.all([s.waitForEvent('load'),s.click('[data-job=pause]')])
 assert.equal((await catalog()).filter(l=>l.status==='paused').length,2)
 await s.click('#inventory-panel summary')
 await s.selectOption('#inventory-filter','paused')
 await s.check('#inventory-all')
 await Promise.all([s.waitForEvent('load'),s.click('[data-job=resume]')])
 assert.equal((await catalog()).filter(l=>l.status==='active').length,2)
 await s.click('#seller-tools details:first-of-type summary')
 const [dl]=await Promise.all([s.waitForEvent('download'),s.click('#sales-download')])
 const text=require('fs').readFileSync(await dl.path(),'utf8')
 assert(text.includes('22000')&&!text.includes('공급처'))
 await a.goto(shopUrl)
 assert(await a.isHidden('#seller-tools'))
 assert(!(await a.content()).includes('공급처 7'))
 assert.deepEqual(errors,[])
 console.log('Seller journey passed')
})().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{await browser?.close();await c.query('rollback');await c.end()})
