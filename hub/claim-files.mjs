import {basename,extname} from 'node:path'
import {randomUUID} from 'node:crypto'
import {check,permit,hash} from './core.mjs'
import {readDocument} from './documents.mjs'
import {detect} from './oa/receipts.js'
import {extract} from './oa/invoice.js'
import {feeType} from './claim-input.mjs'

// Rows of an existing expense list are data, never instructions or chat text.
function sheet(text){
  const [head,...body]=text.trim().split(/\r?\n/).filter(s=>s.trim())
  check(head&&body.length&&body.length<=30,'请上传带列名、最多 30 条明细的费用清单。')
  const columns={trip:/^关联出差申请单号$|^出差单号$|^行程单编号$|^trip_no$/,date:/^(?:费用|消费|发生|乘车)?日期$|^date$/,
    type:/^(?:费用)?(?:类型|类别|项目)$|^type$/,amount:/^(?:实付|价税合计|实付金额|金额|费用金额)(?:\(元\))?$|^amount$/,
    nights:/^(?:住宿)?晚数$|^nights$/,invoice_no:/^(?:发票号码?|票号|行程单号)$|^invoice_no$/,invoice_title:/^(?:发票)?抬头$|^购买方名称$|^invoice_title$/}
  const split=s=>s.split(/[,\t]/).map(v=>v.trim().replace(/^"(.*)"$/,'$1'))
  const keys=split(head.normalize('NFKC')).map(k=>Object.keys(columns).find(c=>columns[c].test(k)))
  check(keys.includes('amount')&&keys.includes('type')&&new Set(keys.filter(Boolean)).size===keys.filter(Boolean).length,'清单须有费用类型和金额，列名请勿重复。')
  return body.map((s,i)=>{
    const cells=split(s)
    check(cells.length<=keys.length,'清单第 '+(i+2)+' 行列数不符，请检查金额或备注中的逗号。')
    const row=Object.fromEntries(keys.flatMap((k,j)=>k&&cells[j]?[[k,cells[j]]]:[]))
    check(!row.trip||/^TR-\d{8}-\d+$/.test(row.trip),'清单第 '+(i+2)+' 行出差单号无法识别。')
    const line={warnings:[],trip:row.trip,type:feeType(row.type),invoice_title:row.invoice_title}
    if(row.date&&/^20\d\d[-/.]\d\d?[-/.]\d\d?$/.test(row.date))line.date=row.date.split(/[-/.]/).map(x=>x.padStart(2,'0')).join('-')
    if(/^\d+(\.\d{1,2})?$/.test(row.amount))line.amount=Number(row.amount)
    if(/^\d+$/.test(row.nights))line.nights=Number(row.nights)
    if(/^[a-z0-9_-]{1,64}$/i.test(row.invoice_no||''))line.invoice_no=row.invoice_no
    if(!line.type||!line.amount||row.invoice_no&&!line.invoice_no||row.date&&!line.date)line.warnings.push('清单第 '+(i+2)+' 行有未识别字段')
    return line
  })
}
export async function stageInvoices(session,root,name,bytes){
  const ext=extname(name).toLowerCase()
  const table=['.csv','.xlsx'].includes(ext)
  check(!session.scanning,'请等待上一份票据完成识别。')
  check(bytes.length>0&&bytes.length<=10485760,'单份文件最大 10 MB。')
  const files=session.claimUploads??=new Map()
  for(const [id,f] of files)if(f.expires<=Date.now())files.delete(id)
  check(files.size<80,'本次登录上传的文件过多，请重新登录后再试。')
  let mime
  if(!table){
    try{mime=detect(bytes)}catch{check(false,'请上传 PDF、PNG、JPG 票据或 Excel、CSV 清单。')}
  }
  session.scanning=true
  try{
    const pages=await readDocument(root,bytes,table?ext:'.pdf')
    check(pages.length&&pages.length<=6,'一份 PDF 最多 6 页，请按一页一张票上传。')
    const id=randomUUID(),digest=hash(bytes),label=basename(name).replace(/[\p{Cc}\p{Cf}]/gu,'').slice(-100)
    const items=table?sheet(pages[0].text):pages.map(p=>{
      const {items,warnings,excluded}=extract(p)
      const header=p.text.normalize('NFKC').replace(/\s/g,'').split(/销方|销售方/)[0]
      const tax=header.match(/(?:纳税人识别号|统一社会信用代码|税号):?([A-Z0-9]{15,20})/)?.[1]
      return {...items,tax,warnings,excluded}
    })
    items.forEach((r,i)=>{
      r.source={name:label,index:i+1,table,digest:digest+'-'+i}
      if(table&&ext==='.xlsx'&&/^\d{16,}$/.test(r.invoice_no||''))r.warnings.push('长票号可能被 Excel 舍入，请对照原票')
    })
    // Only the per-page fields stay in this login. No original, OCR text or
    // executable content is passed to a provider or attached to the OA body.
    files.set(id,{items,expires:Date.now()+3600000})
    return {id,name:label,count:items.length,mime}
  }catch(e){
    if(e.code===400||e.code===503)throw e
    check(false,'文件无法识别，请换用清晰的图片、PDF 或有列名的清单。')
  }finally{session.scanning=false}
}
export function resolveInvoices(session,ids){
  check(Array.isArray(ids)&&ids.length<=30&&ids.length===new Set(ids).size,'请一次上传不超过 30 份不同票据。')
  const entries=ids.flatMap(id=>{
    const f=session.claimUploads?.get(id)
    permit(f&&f.expires>Date.now())
    return f.items
  })
  check(entries.length<=30,'本批超过 30 笔，请按行程分批上传。')
  return structuredClone(entries)
}
