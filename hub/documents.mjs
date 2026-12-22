import {join,extname,basename} from 'node:path'
import {mkdir,writeFile,readFile,stat,opendir} from 'node:fs/promises'
import {existsSync} from 'node:fs'
import {workRoot} from './installation.mjs'
import {spawn,execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {randomUUID} from 'node:crypto'
import {unzipSync} from 'fflate'
import Excel from 'exceljs'
import {check,hash,permit,Problem,day,cn,H,S,P,B,allowed,choice,money} from './core.mjs'
import {interval,inPeriod} from './business-input.mjs'
import {periodTotals} from './agent-queries.mjs'
import {reportScope,sheetColumns} from './work-reports.mjs'
import {clean,categories} from './knowledge.mjs'
import {extract} from './oa/invoice.js'
import {mergeCloud} from './cloud.mjs'
const exec=promisify(execFile)
export async function retry(work,msg){
  for(let i=0;i<4;i++)try{return await work()}catch(err){
    if(err instanceof Problem)throw err
    if(i===3)throw new Problem(msg,503)
    await new Promise(resolve=>setTimeout(resolve,150*(i+1)))
  }
}
let swift
async function reader(root){
  const compiled=join(workRoot(),'1.0/reports/reader')
  if(existsSync(compiled))return compiled
  const target=join(root,'reader')
  if(!existsSync(target))swift??=exec('/usr/bin/swiftc',[join(import.meta.dirname,'../native/InvoiceReader.swift'),'-o',target],{timeout:90000})
  await swift
  return target
}
async function localOCR(root,bytes){
  const bin=await reader(root)
  return new Promise((resolve,reject)=>{
    const job=spawn(bin,[],{stdio:['pipe','pipe','ignore'],timeout:55000})
    const out=[]
    job.on('error',reject)
    job.stdout.on('data',b=>out.push(b))
    job.stdin.on('error',()=>{})
    job.on('close',n=>{
      if(n!==0)return reject(Error('reader'))
      try{resolve(JSON.parse(Buffer.concat(out)))}catch(err){reject(err)}
    })
    job.stdin.end(bytes)
  })
}
const xml=s=>s.replace(/<w:tab[^>]*\/>/g,' ').replace(/<\/w:p>/g,'\n').replace(/<\/w:tc>/g,' | ').replace(/<\/w:tr>/g,'\n').replace(/<[^>]*>/g,'').replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&')
function officeContent(bytes,ext){
  let total=0
  const contents=unzipSync(bytes,{filter:f=>{
    total+=f.originalSize
    check(total<=32*1024*1024,'文档展开后过大，请分批导入。')
    return ext==='.docx'&&f.name==='word/document.xml'
  }})
  if(ext==='.docx'){
    const buf=contents['word/document.xml']
    check(buf,'请上传有效的 Word 文档。')
    return xml(Buffer.from(buf).toString('utf8'))
  }
}
export async function readDocument(root,bytes,ext){
  if(['.md','.txt','.csv'].includes(ext))return [{source:'文本',text:bytes.toString('utf8')}]
  if(ext==='.docx')return [{source:'Word',text:officeContent(bytes,ext)}]
  if(ext==='.xlsx'){
    officeContent(bytes,ext)
    const book=new Excel.Workbook()
    await book.xlsx.load(bytes)
    const rows=[]
    for(const ws of book.worksheets){
      check(ws.rowCount<=5000&&ws.columnCount<=100,'请按工作表分批导入。')
      ws.eachRow(row=>{
        const cells=[]
        row.eachCell({includeEmpty:true},c=>cells.push(c.text))
        rows.push(cells.join(','))
      })
    }
    return [{source:'Excel',text:rows.join('\n')}]
  }
  if(process.platform==='linux'&&process.env.HUB_LOCAL_OCR==='poppler'){
    const {linuxRead}=await import('./linux-reader.mjs')
    try{return await linuxRead(bytes,ext)}
    catch(error){
      if(error instanceof Problem)throw error
      throw new Problem('未识别到有效内容，请检查附件清晰度和文件格式。',400)
    }
  }
  return retry(()=>localOCR(root,bytes),'文字识别未成功，请检查图片清晰度。PDF 请拆至每份 6 页以内。')
}
export function fields(pages,kind){
  const source=pages.map(p=>p.text).join('\n').normalize('NFKC')
  const t=source.replace(/[ \t\r]/g,'')
  const invoice=extract({text:source})
  const dt=t.match(/(?:验收日期|签署日期|签订日期|开票日期):?\n?(20\d\d)[-./年](\d{1,2})[-./月](\d{1,2})/)
  const when=dt?[dt[1],dt[2].padStart(2,'0'),dt[3].padStart(2,'0')].join('-'):undefined
  const v=kind==='policy'?clean(source):kind==='invoice'?{
    ...invoice.items,type:invoice.items.type?'差旅':undefined,date:invoice.items.date||when,
    invoice_code:t.match(/发票代码:?\n?([A-Z0-9-]{4,25})/i)?.[1],
    tax_id:t.split(/销售方|销方信息|销方名称/)[0].match(/(?:纳税人识别号|统一社会信用代码):?\n?([A-Z0-9]{15,20})/i)?.[1]
  }:kind==='customer'?{
    name:t.match(/(?:客户姓名|联系人|姓名):([^\n,，]+)/)?.[1],phone:t.match(/1\d{10}/)?.[0],
    company_name:t.match(/(?:公司名称|公司|单位):([^\n,，]+)/)?.[1],address:t.match(/(?:联系地址|地址):([^\n,，]+)/)?.[1]
  }:kind==='contract'?{
    amount:t.match(/(?:合同总额|合同金额|合同总价|总价款|价税合计):?(?:人民币)?[¥￥]?([\d.,]+)/)?.[1].replaceAll(',',''),
    first_due:t.match(/首款(?:到期日|应收日|日期|到期时间)?:?(20\d\d[-./年]\d{1,2}[-./月]\d{1,2})/)?.[1].split(/[-./年月]/).map(n=>n.padStart(2,'0')).join('-'),
    tail_percent:t.match(/尾款[^\n%]{0,14}?(\d{1,3})%/)?.[1],days:t.match(/(?:账期|验收合格后|验收后|验收通过后):?(\d+)天/)?.[1]
  }:kind==='accept'?{date:when}:{}
  if(kind==='contract'&&!v.first_due)delete v.first_due
  return {fields:v,raw:source.slice(0,3000),source:pages.map(p=>p.source).join(' / '),
    warnings:[...(kind==='invoice'?invoice.warnings:[]),...(pages.some(p=>p.uncertain)?['部分内容可能不清晰，请对照原件。']:[])]}
}
// Keep extraction separate from business file metadata. Never cache raw OCR,
// binary data, arbitrary model keys or policy bodies in the sidecar.
const fieldKeys={
  invoice:['invoice_no','invoice_title','invoice_code','tax_id','type','date','amount'],
  contract:['amount','first_due','tail_percent','days'],accept:['date'],photo:[],
  customer:['name','phone','company_name','address'],policy:['version','effective']
}
const selected=(kind,v)=>Object.fromEntries(fieldKeys[kind].filter(k=>v[k]!=null&&v[k]!==''&&
  ['string','number'].includes(typeof v[k])).map(k=>[k,v[k]]))
export async function upload(root,u,kind,name,bytes,cloud,reader=readDocument){
  choice(kind,['invoice','contract','accept','photo','policy','customer'],'附件用途')
  if(kind==='contract'||kind==='customer')permit(allowed(u,S))
  if(kind==='accept')permit(allowed(u,P))
  if(kind==='policy')permit(allowed(u,H))
  const ext=extname(name).toLowerCase()
  const types={'.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.pdf':'application/pdf','.txt':'text/plain','.md':'text/plain','.csv':'text/csv',
    '.docx':'application/vnd.openxmlformats-officedocument.wordprocessingml.document','.xlsx':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}
  check(bytes.length>0&&bytes.length<=10*1024*1024&&Object.hasOwn(types,ext),'请上传不超过 10 MB 的图片、PDF 或制度文档。')
  if(cloud)check(kind==='invoice'?['.png','.jpg','.jpeg','.pdf'].includes(ext):['.png','.jpg','.jpeg'].includes(ext),'该文件仅支持本机识别，请取消云端选项。')
  const photo=ext==='.jpg'||ext==='.jpeg'||ext==='.png'
  if(!photo&&ext!=='.pdf')check(['policy','customer'].includes(kind)||(['contract','accept'].includes(kind)&&ext==='.docx'),'请上传真实图片或 PDF 凭证。')
  if(photo)check(bytes.length>=4&&(ext==='.png'?bytes.readUInt32BE(0)===0x89504e47:bytes.readUInt16BE(0)===0xffd8),'图片格式不匹配。')
  if(ext==='.pdf')check(bytes.toString('ascii',0,5)==='%PDF-','请上传有效的 PDF。')
  await mkdir(root,{recursive:true,mode:0o700})
  let result
  try{
    const pages=await reader(root,bytes,ext)
    if(kind==='invoice')check(pages.length===1&&!extract({text:pages[0].text}).excluded,'请上传单张、有效的正数发票。')
    result=fields(pages,kind)
  }catch(err){
    if(!photo&&ext!=='.pdf')throw new Problem('文档解析失败，请检查文件格式或使用可复制的文本。')
    if(err.code!==503)throw err
    result={fields:{},source:'人工录入',warnings:[err.message+' 已保留原件，请人工核对并补齐。']}
  }
  if(cloud){
    try{
      const v=await retry(()=>cloud(bytes,types[ext]),'云端识别不可用，已保留本地识别结果，请人工核对。')
      result=mergeCloud(result,v,kind)
    }catch(e){result.warnings.push(e instanceof Problem?e.message:'云端解析失败，请人工核对。')}
  }
  const m={id:randomUUID(),hash:hash(bytes),name:basename(name).slice(-120),mime:types[ext],kind,owner:u.id,at:Date.now(),cloud:!!cloud}
  await writeFile(join(root,m.id),bytes,{mode:0o600,flag:'wx'})
  const extraction={fields:selected(kind,result.fields),warnings:result.warnings}
  for(const key of ['phone','tax_id','address']){
    if(extraction.fields[key])extraction.reread=true
    delete extraction.fields[key]
  }
  await writeFile(join(root,m.id+'.json'),JSON.stringify({...m,extraction}),{mode:0o600,flag:'wx'})
  return {...result,attachment:m}
}
export async function metadata(root,id,includeExtraction=false){
  check(typeof id==='string'&&/^[a-f0-9-]{36}$/.test(id),'附件编号无效。')
  const m=await readFile(join(root,id+'.json'),'utf8').then(JSON.parse).catch(()=>null)
  check(m&&m.id===id,'未找到对应附件。',404)
  if(!includeExtraction)delete m.extraction
  return m
}
// Scan small metadata records only. An identical original reused across uploads
// is one candidate. Never pick between different invoices for the same amount.
export async function matchingInvoice(root,uid,d,requests,reader){
  if(!root||!d.date||!d.amount)return
  const dir=await opendir(root).catch(err=>{if(err.code!=='ENOENT')throw err})
  if(!dir)return
  const amount=money(d.amount),matches=new Map()
  const used=new Set(requests.filter(r=>r.kind==='报销'&&!['已撤回','已驳回'].includes(r.status)).map(r=>r.data.attachment?.hash))
  for await(const file of dir){
    if(!file.isFile()||!(/^[a-f0-9-]{36}\.json$/).test(file.name))continue
    const m=await metadata(root,file.name.slice(0,-5),true).catch(()=>null)
    if(!m||m.owner!==uid||m.kind!=='invoice'||used.has(m.hash))continue
    const x=m.extraction?.fields
    if(x?.date!==d.date||!x?.invoice_no||Number(x.amount)!==amount/100)continue
    if(d.invoice_no&&String(d.invoice_no)!==String(x.invoice_no))continue
    if(d.invoice_code&&String(d.invoice_code)!==String(x.invoice_code))continue
    matches.set(m.hash,m.id)
    if(matches.size>1)return {ambiguous:true}
  }
  if(matches.size){
    const file=await chatAttachment(root,[...matches.values()][0],uid,reader)
    if(file.kind==='invoice'&&file.fields.date===d.date&&Number(file.fields.amount)===amount/100)return file
  }
}
export async function verifiedFile(root,id,uid){
  const m=await metadata(root,id)
  permit(m.owner===uid)
  const bytes=await readFile(join(root,id)).catch(()=>null)
  check(bytes&&hash(bytes)===m.hash,'附件已失效，请重新上传。',409)
  return m
}
export async function chatAttachment(root,id,uid,reader=readDocument){
  const m=await metadata(root,id,true)
  permit(m.owner===uid)
  const bytes=await readFile(join(root,id)).catch(()=>null)
  check(bytes&&hash(bytes)===m.hash,'附件已失效，请重新上传。',409)
  const ext=extname(m.name).toLowerCase()
  const result=m.kind==='policy'||!m.extraction||m.extraction.reread?fields(await reader(root,bytes,ext),m.kind):m.extraction
  const values=selected(m.kind,result.fields)
  if(m.kind==='policy'){
    const text=result.fields.content
    values.content=text
    values.title=text.match(/^(?:#{1,6}\s+|制度名(?:称)?\s*[:：]\s*|标题\s*[:：]\s*|《)([^》\n]{1,80})/m)?.[1]||basename(m.name,ext)
    const category=categories.find(c=>text.match(/^(?:制度)?分类\s*[:：]\s*(.+)/m)?.[1].trim()===c||values.title.includes(c))
    if(category)values.policy_category=category
  }
  return {id,kind:m.kind,name:m.name,fields:values,warnings:result.warnings}
}
export async function exportData(view,kind,expenseMonth,input={}){
  const options=reportScope({...input,month:expenseMonth},view)
  const range=interval(options)
  const ids=options.project_ids?.split(',')||(input.project_id?[input.project_id]:null)
  const accepts=id=>!ids||ids.includes(id)
  check(!ids||['expenses','finance'].includes(kind),'本报表不支持项目筛选。')
  check(!['attendance','stock'].includes(kind)||!(input.year||input.from||input.to),'请指定单个月份。')
  const {users,me,clock,report,month,requests,assets,stock,projects}=view
  const name=id=>users.find(u=>u.id===id)?.name||''
  const columns=sheetColumns(kind,input.columns)?.split(',')
  const book=new Excel.Workbook()
  book.creator='LZX Work'
  const make=(name,cols,values,currency=[])=>{
    if(columns){
      if(kind==='finance'&&name!=='逐笔收支')return
      const order=columns.map(x=>cols.indexOf(x))
      check(order.every(i=>i>=0),'请重新选择导出字段。')
      values=values.map(row=>order.map(i=>row[i]))
      currency=order.flatMap((j,i)=>currency.includes(j+1)?[i+1]:[])
      cols=columns
    }
    const ws=book.addWorksheet(name,{views:[{state:'frozen',ySplit:1}]})
    ws.columns=cols.map((header,i)=>({header,width:Math.min(52,Math.max(14,...values.map(row=>String(row[i]??'').length*1.6+3)))}))
    for(const row of values)ws.addRow(row)
    ws.getRow(1).height=25
    ws.getRow(1).eachCell(c=>{c.font={bold:true,color:{argb:'FFFFFFFF'}};c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF11685C'}}})
    for(const i of currency)ws.getColumn(i).numFmt='#,##0.00;[Red]-#,##0.00'
    ws.autoFilter={from:'A1',to:{row:1,column:cols.length}}
  }
  const admin=allowed(me,H,B)
  if(kind==='attendance'){
    make(month+' 考勤',['姓名','签到','签退','迟到','早退','缺签次数','外勤次数','外勤小时','加班次数','加班小时','事假小时','请假明细'],
      report.map(r=>[r.name,r.signins,r.signouts,r.late,r.early,r.missing,r.outside,r.externalMinutes/60,r.extra,r.minutes/60,r.unpaid/60,r.leave.join(' / ')]))
    make('打卡记录',['姓名','班次日期','类型','时间','地点','项目编号','状态'],clock.filter(c=>c.date.startsWith(month)).map(c=>[name(c.uid),c.date,c.kind,c.stamp,c.address,c.project_id,c.status]))
  }else if(kind==='expenses'){
    if(expenseMonth!=null)check(/^20\d\d-(?:0[1-9]|1[0-2])$/.test(expenseMonth),'请按 YYYY-MM 指定报销月份。')
    const expenses=requests.filter(r=>r.kind==='报销'&&accepts(r.data.project_id)&&inPeriod(r.data.date||r.at,range)&&
      (!input.applicant||r.by===input.applicant)&&(!input.dept||users.some(u=>u.id===r.by&&u.dept===input.dept))&&
      (!input.status||r.status===input.status)&&(input.paid==null||!!r.paid===(input.paid===true||input.paid==='true')))
    make('报销明细',['申请人','项目编号','日期','费用类型','金额（元）','发票代码','发票号码','抬头','状态','打款凭证','预警'],
      expenses.map(({data:d,...r})=>[name(r.by),d.project_id||d.cost_center,d.date||day(r.at),d.type,d.amount/100,d.invoice_code,d.invoice_no,d.invoice_title,r.paid?'已打款':r.status,r.voucher,r.warning]),[5])
  }else if(kind==='finance'){
    permit(admin)
    const chosen=projects.filter(p=>accepts(p.id))
    const entries=view.events.filter(e=>accepts(e.project_id)&&inPeriod(e.at,range)&&
      (!options.entry_type||e.type===options.entry_type)&&(!options.public_only||!e.project_id))
    if(range||options.entry_type||options.public_only){
      const lines=options.public_only?[]:chosen.map(p=>[p.id,p.name])
      if(!ids&&entries.some(e=>!e.project_id))lines.push(['','公司公共费用'])
      make('期间资金流向',['项目编号','项目','统计期间','回款','减免','报销','耗材','维修','净现金流'],lines.map(([id,name])=>{
        const f=periodTotals(entries.filter(e=>(e.project_id||'')===id)),b=f.expense_breakdown
        return [id,name,range?.label||'累计',...[f.received_amt,f.waived,b.expense,b.materials,b.repair,f.net_cashflow].map(v=>v/100)]
      }),[4,5,6,7,8,9])
    }else make('资金流向',['项目编号','项目','合同额','已回款','待收','减免','报销','耗材','维修','净现金流','预计毛利'],chosen.map(p=>{
      const f=p.flow,b=f.expense_breakdown
      return [p.id,p.name,...[f.contract_amt,f.received_amt,f.outstanding,f.waived,b.expense,b.materials,b.repair,f.net_cashflow,f.gross].map(v=>v==null?null:v/100)]
    }),[3,4,5,6,7,8,9,10,11])
    make('逐笔收支',['时间','项目编号','类型','金额（元）','摘要','经办人','来源编号'],entries.map(e=>[cn(e.at),e.project_id||'公共费用',e.type,e.amount/100,e.detail,name(e.by),e.ref]),[4])
  }else if(kind==='stock'){
    permit(admin||allowed(me,'ROLE_WAREHOUSE'))
    make('设备盘点',['SN','资产','状态','责任人','项目编号','原值（元）'],assets.map(v=>[v.sn,v.name,v.status,name(v.holder),v.project_id,v.cost/100]),[6])
    make('耗材盘点',['SKU','耗材','库存','预占','可用','单价（元）'],stock.map(v=>[v.id,v.name,v.qty,v.reserved,v.qty-v.reserved,v.cost/100]),[6])
  }else check(false,'未知报表。')
  return Buffer.from(await book.xlsx.writeBuffer())
}
