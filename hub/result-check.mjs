import {unzipSync,strFromU8} from 'fflate'
import {internal,Problem,yuan} from './core.mjs'
import {outstanding} from './projects.mjs'
import {managementCells,reportData,renderReport} from './work-reports.mjs'

const clean=s=>String(s).replace(/\s+/gu,'')
const text=xml=>clean(xml.replace(/<[^>]*>/g,'').replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&quot;','"')
  .replaceAll('&apos;',"'").replaceAll('&#39;',"'").replaceAll('&amp;','&'))
const item=(label,ok,detail)=>({label,ok:!!ok,...detail?{detail}:{}})
const names=['实施进度','设备占用','回款风险']
const labels={pptx:'PPT',docx:'Word',xlsx:'Excel'}

// Only inspect archives we have just built on the server. Ignore speaker
// notes, comments, unreferenced shared strings and other non-visible text.
function content(bytes,format){
  const files=unzipSync(bytes,{filter:({name})=>/^(?:\[Content_Types\].xml|ppt\/presentation.xml|ppt\/slides\/slide\d+\.xml|word\/document.xml|xl\/(?:workbook|sharedStrings|worksheets\/sheet1).xml)$/.test(name)})
  const xml=name=>files[name]?strFromU8(files[name]):''
  if(!xml('[Content_Types].xml').includes('Types'))return ''
  if(format==='pptx'){
    const decks=Object.keys(files).filter(s=>s.startsWith('ppt/slides/'))
    const total=xml('ppt/presentation.xml').match(/<p:sldId\b/g)?.length
    if(!total||total!==decks.length)return ''
    return decks.sort((a,b)=>a.localeCompare(b,'en',{numeric:true})).map(name=>text(xml(name))).join('\n')
  }
  if(format==='docx')return text(xml('word/document.xml'))
  if(!xml('xl/workbook.xml').includes('<sheet '))return ''
  const values=Array.from(xml('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g),m=>text(m[1]))
  const cells=xml('xl/worksheets/sheet1.xml').matchAll(/<c ([^>]*?)><v>([^<]+)<\/v><\/c>/g)
  return Array.from(cells,([,attrs,v])=>attrs.includes('t="s"')?values[Number(v)]||'':v).join('\n')
}
const same=(left,right)=>{
  const expected=right.toSorted()
  return left.length===right.length&&left.toSorted().every((x,i)=>x===expected[i])
}
const number=(v,unit)=>clean(unit==='万元'?(v/1000000).toLocaleString('zh-CN',{maximumFractionDigits:6})+' 万元':yuan(v))
const balances=p=>p.stage>=6?[]:p.plan.filter(b=>outstanding(b)>0&&(b.due||b.tail))
const selected=(d,scope)=>scope.projects.filter(p=>d.project_id?p.id===d.project_id:d.project_ids?.split(',').includes(p.id))
export function queryChecks({observed,download},scope){
  if(download.topic!=='项目综合')return []
  const targets=selected(download,scope)
  const check=fn=>targets.length>0&&Array.isArray(observed)&&targets.length===observed.length&&targets.every(p=>{
    const record=observed.find(v=>v?.project_id===p.id)
    return record&&fn(p,record)
  })
  return [
    item('查询实施进度',check((p,x)=>x.progress===p.progress)),
    item('查询设备占用',check((p,x)=>Array.isArray(x.assets)&&same(x.assets,scope.assets.filter(a=>a.project_id===p.id).map(a=>a.sn)))),
    item('查询回款风险',check((p,x)=>Array.isArray(x.balances)&&same(x.balances.map(b=>[b?.id,b?.value].join('/')),balances(p).map(b=>[b.id,outstanding(b)].join('/')))))
  ]
}
function fileChecks({download:d,table},scope,body){
  const label=labels[d.format],flat=clean(body),has=v=>flat.includes(clean(v))
  const checks=[]
  if(d.topic==='项目综合'){
    const projects=selected(d,scope)
    const fragments=[
      p=>[p.progress+'%'],
      p=>scope.assets.filter(a=>a.project_id===p.id).flatMap(a=>[a.sn,a.name]),
      p=>internal(p)?['内部项目']:p.stage===7?['项目已终止']:!p.plan.length?['尚未建立收款计划']:['待收合计']
    ]
    for(const [i,name] of names.entries()){
      const section=d.format==='pptx'&&table.sections?.find(s=>s.name===name)
      // On a deck, require the detail on its own topic slide. In tables,
      // verify whole rows so swapping two projects' devices cannot pass.
      const pages=section?body.split('\n').slice(1).filter(v=>v.includes(name)):[]
      const intact=section?
        has(name+section.metric+section.summary)&&pages.some(v=>v.includes(clean(section.headline+section.detail)))&&
          section.rows.every(row=>pages.some(v=>v.includes(clean(row.join(''))))):
        table.rows.filter(row=>row.at(-3)===name).every(row=>has(row.join('')))&&
          table.lines.filter(line=>line.startsWith(name)||line.includes(' · '+name)).every(has)
      checks.push(item(label+' 包含'+name,has(name)&&intact&&projects.every(p=>fragments[i](p).every(has))))
    }
    const money=projects.every(p=>{
      if(internal(p)||p.stage===7||!p.plan.length)return true
      const bills=balances(p),received=p.plan.reduce((n,b)=>n+b.received,0)
      // A correct total on the cover cannot stand in for a corrupted detail.
      // Match the project, field label and amount together in each visible row.
      const prefix=d.project_ids?p.name+'回款风险':d.format==='pptx'?'':'回款风险'
      const expected=[['合同金额',p.contract],['累计实收',received],['待收合计',bills.reduce((n,b)=>n+outstanding(b),0)],
        ...bills.map(b=>[b.name,outstanding(b)])]
      return expected.every(([key,n])=>Number.isSafeInteger(n)&&has(prefix+key+number(n,d.unit)))
    })
    checks.push(item('金额与授权账本一致',money&&checks.at(-1).ok&&!!body))
  }else{
    const workbook=d.format==='xlsx'&&table.management
    checks.push(item('汇报摘要与明细',table.lines.every(has)&&table.headers.every(has)&&
      table.rows.every(row=>has((workbook?managementCells(row):row).join('')))))
    if(table.management&&d.format==='pptx')checks.push(item('首页管理指标',table.management.every(([k,v])=>has(k+v))))
  }
  checks.push(item('文件已生成并回读',body.length>0&&has(table.title),label))
  return checks
}

// A single bounded re-render is safe because this path cannot write ledger
// records. No model turn or business command is replayed on a rendering error.
export async function checkedFile(data,ctx,render=renderReport){
  const reads=queryChecks(data,ctx.scope)
  let checks
  for(let attempt=1;attempt<=2;attempt++){
    ctx.cancel?.throwIfAborted()
    let bytes,body=''
    if(reads.every(v=>v.ok)){
      try{
        bytes=await render(structuredClone(data.table),data.download.format)
        body=content(bytes,data.download.format)
      }catch(err){
        if(err instanceof Problem||err.name==='AbortError')throw err
        // Never echo renderer exceptions (file paths, input text) to chat.
      }
    }
    ctx.cancel?.throwIfAborted()
    checks=[...reads,...fileChecks(data,ctx.scope,body)]
    if(checks.every(v=>v.ok))return {bytes,execution:{title:'交付核验',checks,attempts:attempt}}
    if(reads.some(v=>!v.ok))break
  }
  return {execution:{title:'交付核验',checks,attempts:reads.some(v=>!v.ok)?0:2}}
}

export async function verifyDelivery(answer,ctx){
  const spec=answer.download
  if(!answer.permission_passed||spec?.kind!=='report')return answer
  const data=reportData(spec,ctx)
  const sameRevision=data.download.rev===spec.rev
  const {execution,bytes}=sameRevision?await checkedFile(data,ctx,ctx.renderFile):
    {execution:{title:'交付核验',checks:[item('当前数据版本',false)]}}
  const original=answer.execution
  answer.execution=original?{...execution,checks:[...original.checks,...execution.checks]}:execution
  const step=answer.trace.find(v=>['createReport','reportBuilder','goalPlan','managementBrief'].includes(v.tool))
  if(step&&!bytes)step.status='需重试'
  if(bytes){
    if(!ctx.temporary)ctx.keepFile?.(spec.rev,data.table.asOf,bytes)
    return answer
  }
  const failures=execution.checks.filter(c=>!c.ok).map(c=>c.label)
  delete answer.download
  const summary=sameRevision&&queryChecks(data,ctx.scope).every(c=>c.ok)?[data.table.title,...data.table.lines]:[]
  answer.reply_to_user=[...summary,'文件未通过核验（'+failures.join('、')+'），已暂停下载。可重新核对最新记录后再生成。'].join('\n')
  if(!ctx.temporary&&!answer.card&&!answer.form){
    answer.retryable=true
    // The retry is restricted to this approved read-only specification.
    const {rev,kind,...fields}=spec
    if(fields.project_ids)fields.project_ids=fields.project_ids.split(',')
    answer.retryReport=fields
  }
  return answer
}
