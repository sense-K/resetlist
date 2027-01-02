function duplicateRow(id) {
  if(rows.length>=100)return alert('한 번에 최대 100개까지 등록할 수 있어요.')
  const i=rows.findIndex(row=>row.id===id)
  if(i<0)return
  const copy=structuredClone(rows[i])
  delete copy.request
  copy.id=++rowIdSeq
  rows.splice(i+1,0,copy)
  renderAllRows()
  document.getElementById('row-'+copy.id).scrollIntoView({block:'center'})
}
function applyCommon() {
  const price=document.getElementById('common-price').value
  const desc=document.getElementById('common-desc').value.trim()
  if(price && !/^[1-9]\d{0,8}$/.test(price))return alert('가격은 1~999,999,999원 정수로 입력하세요.')
  if((price||desc) && confirm(rows.length+'개 계정에 입력한 공통값을 적용할까요?')){
    for(const row of rows){
      if(price)row.price=price
      if(desc)row.desc=desc
    }
    renderAllRows()
  }
}
const saleHeaders=['가격','설명','캐릭터','재화']
function downloadTemplate(){
  const sample=['25000','예시 행을 지우고 등록하세요',allChars[0]?.nameKo+':1',allCurrencies[0]?.nameKo+':3000']
  if(!allChars.length)sample[2]=''
  if(!allCurrencies.length)sample[3]=''
  const csv=[saleHeaders,sample].map(row=>row.map(s=>'"'+s.replaceAll('"','""')+'"').join(',')).join('\r\n')
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'}))
  a.download='판매계정-양식.csv';a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
function salesCSV(text){
  const table=[]
  let row=[],cell='',quoted=false
  for(let i=0;i<text.length;i++){
    const ch=text[i]
    if(ch==='"'){
      if(quoted && text[i+1]==='"'){cell+='"';i++}
      else quoted=!quoted
    }else if(!quoted && [',','\r','\n'].includes(ch)){
      row.push(cell);cell=''
      if(ch!==','){
        table.push(row);row=[]
        if(ch==='\r'&&text[i+1]==='\n')i++
      }
    }else cell+=ch
  }
  if(quoted)throw Error('CSV 따옴표가 닫히지 않았어요.')
  table.push([...row,cell])
  return table
}
function salesXLSX(bytes){
  // Only text/value cells. Disallow formulas, external sheet references and oversized documents.
  let budget=4_000_000
  const zip=fflate.unzipSync(bytes,{filter:f=>{
    if(!/^xl\/(sharedStrings\.xml|workbook\.xml|_rels\/workbook\.xml\.rels|worksheets\/sheet\d+\.xml)$/.test(f.name))return false
    if((budget-=f.originalSize)<0)throw Error('엑셀 파일이 너무 커요.')
    return true
  }})
  const xml=path=>{
    if(!zip[path])throw Error('시트를 읽지 못했어요. CSV로 다시 저장해 주세요.')
    const text=new TextDecoder().decode(zip[path])
    if(/<!DOCTYPE/i.test(text))throw Error('지원하지 않는 문서예요.')
    const doc=new DOMParser().parseFromString(text,'application/xml')
    if(doc.querySelector('parsererror'))throw Error('손상된 문서예요.')
    return doc
  }
  const shared=zip['xl/sharedStrings.xml']?[...xml('xl/sharedStrings.xml').querySelectorAll('si')].map(e=>e.textContent):[]
  const id=xml('xl/workbook.xml').querySelector('sheet')?.getAttribute('r:id')
  const target=[...xml('xl/_rels/workbook.xml.rels').querySelectorAll('Relationship')].find(e=>e.getAttribute('Id')===id)?.getAttribute('Target')
  if(!target || !/^(\/xl\/)?worksheets\/sheet\d+\.xml$/.test(target))throw Error('첫 시트를 확인하세요.')
  const sheet=xml(target.startsWith('/')?target.slice(1):'xl/'+target)
  if(sheet.querySelector('f'))throw Error('수식은 값으로 붙여넣은 후 가져오세요.')
  return [...sheet.querySelectorAll('sheetData row')].map(row=>{
    const cells=['','','','']
    for(const c of row.querySelectorAll('c')){
      const column=c.getAttribute('r')?.replace(/\d+$/,'')
      const value=c.querySelector('v')?.textContent||c.querySelector('is')?.textContent||''
      if(!value)continue
      if(!/^[A-D]$/.test(column))throw Error('양식의 네 열만 사용하세요.')
      cells[column.charCodeAt(0)-65]=c.getAttribute('t')==='s'?shared[Number(value)]:value
    }
    return cells
  })
}
function parseSales(table){
  const header=table.shift()?.map(x=>x.trim())
  if(!header || header.join('|')!==saleHeaders.join('|'))throw Error('첫 행은 가격, 설명, 캐릭터, 재화 순서여야 해요.')
  const result=[]
  table.forEach((values,i)=>{
    if(!values.some(x=>x.trim()))return
    const [price,desc='',chars='',funds='']=values.map(x=>x.trim())
    const fail=msg=>{throw Error((i+2)+'행 · '+msg)}
    if(values.length>4||!/^[1-9]\d{0,8}$/.test(price))fail('열 개수와 가격을 확인하세요. 가격은 쉼표 없이 입력하세요.')
    if(desc.includes('예시 행을 지우고'))fail('예시 행을 삭제하세요.')
    function resolve(text,list,kind){
      const items={}
      if(!text)return items
      for(const pair of text.split('|')){
        const [name,quantity='1',extra]=pair.split(':').map(x=>x.trim())
        let matches=list.filter(x=>x.nameKo===name)
        if(kind==='char'&&!matches.length)matches=list.filter(x=>characterSearchKey(x.nameKo)===characterSearchKey(name))
        if(matches.length!==1||extra!==undefined||!/^[1-9]\d{0,8}$/.test(quantity) || (kind==='currency'&&!pair.includes(':')))fail(pair+' 이름과 수량을 확인하세요.')
        const item=matches[0]
        if(items[item.id])fail(name+' 중복')
        items[item.id]=kind==='char'?{char:item,count:Number(quantity)}:{currency:item,amount:Number(quantity)}
      }
      return items
    }
    result.push({price,desc,chars:resolve(chars,allChars,'char'),currencies:resolve(funds,allCurrencies,'currency')})
  })
  if(!result.length || result.length>100)throw Error('1~100개 계정을 가져올 수 있어요.')
  return result
}
async function importSales(input){
  const file=input.files[0], game=selectedGameId, server=selectedServerId
  const message=document.getElementById('import-result')
  if(!file)return
  try{
    if(!game||!server)throw Error('게임과 서버를 먼저 선택하세요.')
    if(file.size>1024*1024)throw Error('1MB 이하 파일을 선택하세요.')
    const table=/\.xlsx$/i.test(file.name)?salesXLSX(new Uint8Array(await file.arrayBuffer())):salesCSV(await file.text())
    if(selectedGameId!==game||selectedServerId!==server)throw Error('게임 또는 서버가 바뀌었어요.')
    const parsed=parseSales(table)
    if(!confirm(parsed.length+'개 계정으로 현재 목록을 교체할까요? 내용을 검토한 후 전체 등록을 눌러야 공개돼요.'))return
    rows=parsed.map(r=>({...r,id:++rowIdSeq}))
    renderAllRows()
    message.textContent=parsed.length+'개 불러옴 · 미리보기에서 확인해 주세요.'
  }catch(e){message.textContent=e.message||'파일 내용을 확인해 주세요.'}
  finally{input.value=''}
}
