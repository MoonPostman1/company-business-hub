import {expense,ownDetail,readOwner,requireFact,submit,withdraw,summary} from './oa/oa-records.js'
import {ranges,tripRef,eligibility,readClaimRules,auditClaim,linked} from './claim-review.mjs'
import {hints,withinWeek,updateLines,labelFees,feeType} from './claim-input.mjs'
import {today} from './oa/expense.js'
import {nextDay} from './core.mjs'

const number=/EX-\d{8}-\d+/gi
const code=/TR-\d{8}-\d+/gi
const sameCity=(x,y)=>x?.replace(/市$/,'')===y?.replace(/市$/,'')
const key=r=>r.application_no
const original=r=>r.form_code==='TRIP'
const ref=r=>({no:key(r),title:r.title,amount:r.amount,status:r.status,trip_no:r.trip_no})
const clean=s=>String(s||'').replace(/[\p{Cc}\p{Cf}]/gu,' ').slice(0,240)
const indexOf=q=>{
  const n=q.match(/^(?:选|用|我要)?第?([一二三四五六七八九1-9])(?:个|张|笔|趟)?[。！!]?$/)?.[1]
  return n?(+n||'零一二三四五六七八九'.indexOf(n))-1:-1
}
const isQuery=q=>/我的(?:差旅)?报销(?:单|记录|申请)|报销单列表|报销进度|报销状态|查.{0,6}(?:差旅)?报销|查最新进度|谁批|到谁|审批意见|审批进度|撤回|报销到哪|报销过|报销了吗|报了没|现在到哪|最新状态/.test(q)
function record(d){
  const info=summary(d)
  return {...info,no:d.application_no,lines:d.data?.items?.map(({type,date,amount,nights,invoice_no,invoice_title})=>({type,date,amount,nights,invoice_no,invoice_title})),
    approval_flow:info.approval_flow.map((n,i)=>({...n,comment:clean(d.approval_flow[i].意见)})),withdraw_reason:clean(d.withdraw_reason)}
}
async function progress(thread,client,owner,q,no,answer){
  const withdrawing=/撤回/.test(q)&&!/查|已撤回/.test(q)||thread.phase==='withdrawReason'&&!isQuery(q)&&!no
  const status=q.match(/审批中|已通过|已驳回|已撤回/)?.[0]
  const rows=owner.rows.filter(r=>r.form_code===expense&&(!status||r.status===status)&&(!withdrawing||r.status==='审批中'))
  const idx=indexOf(q)
  if(thread.phase==='pick'&&idx>=0)no=thread.options?.[idx]
  if(!no&&thread.lastNo&&!/我的|列表|报销记录/.test(q))no=thread.lastNo
  if(!no){
    thread.options=rows.map(key)
    return answer('pick',rows.length?'找到 '+rows.length+' 张本人差旅报销单。':'没有符合条件的本人差旅报销单。',{items:rows.map(ref),withdraw:withdrawing})
  }
  const d=await ownDetail(client,owner.rows,no)
  requireFact(d.form_code===expense,'请核实报销单号。')
  thread.lastNo=no
  if(!withdrawing)return answer('detail','已查到本人报销单，本轮未提交新单。',{detail:record(d)})
  requireFact(d.status==='审批中','只有本人审批中的报销单可以撤回。当前状态为'+d.status+'。')
  const reason=(thread.phase==='withdrawReason'&&!/EX-/i.test(q)?q:q.split(number).at(-1).replace(/^.*?撤回(?:这张|这笔|该)?(?:差旅报销单|报销单|报销|单据)?/,''))
    .replace(/^[\s,，。:：、]*(?:撤回原因|原因|因为)?(?:是|为|[:：])?\s*/,'').trim()
  if(!reason||/^(?:这张|撤回|随便|无|确认|继续|提交|报销单|这张单|申请)$/.test(reason))
    return answer('withdrawReason','撤回将结束这张报销单的审批。请说明撤回原因。',{detail:record(d)})
  requireFact(reason.length<=200&&/[\p{L}\d]/u.test(reason),'请简要说明撤回原因。')
  const result=await thread.gate.prepareWithdrawal(client,owner,no,reason)
  requireFact(result.state==='withdraw_review',result.reason)
  return answer('withdrawReview','请核对报销单和撤回原因，尚未撤回。',{detail:record(d),reason})
}

function routeChoices(thread,owner,rules,rows,answer,message){
  const choices=rows.map(r=>({...tripRef(r),reason:eligibility(r,owner,rules.asOf,rules.days),count:thread.groups?.get(key(r))?.length}))
  thread.picks=choices.map(r=>r.no)
  return answer('choose',message,{trips:choices})
}
function selectRows(rows,q,asOf){
  const hint=hints(q)
  const city=hint.city||rows.find(r=>r.destination&&q.includes(r.destination))?.destination
  const match=q.match(/(?:上|本|这)(?:个)?月/)
  const period=match?(match[0].startsWith('上')?nextDay(asOf.slice(0,8)+'01',-1):asOf).slice(0,7):null
  const when=q.match(/(?<![\d-])(?:(20\d\d)[年-])?(\d{1,2})[月-](\d{1,2})[日号]?(?:到|至|的|去|那趟|出差)/)
  return {city,week:hint.week,period,when,matches:rows.filter(r=>{
    const [a,b]=ranges(r)
    if(!a||!b||city&&!sameCity(city,r.destination))return false
    if(when){
      const date=(when[1]||a.slice(0,4))+'-'+when[2].padStart(2,'0')+'-'+when[3].padStart(2,'0')
      if(date<a||date>b)return false
    }
    return withinWeek(a,b,asOf,hint.week)&&(!period||a.slice(0,7)<=period&&b.slice(0,7)>=period)
  })}
}
function merge(rows,entry){
  const {trip,...item}=entry
  const byInvoice=rows.find(r=>r.invoice_no&&r.invoice_no===item.invoice_no&&!r.source)
  const candidates=rows.filter(r=>!r.source&&!r.invoice_no&&item.type===r.type&&item.amount===r.amount&&(!r.date||!item.date||item.date===r.date))
  const old=byInvoice||(candidates.length===1?candidates[0]:null)
  if(!old||item.excluded)return rows.push(item)
  // Text and image of the same payment are one row, not two expenses.
  const conflicts=[]
  for(const k of ['date','amount','type','invoice_title','nights']){
    if(old[k]!=null&&item[k]!=null&&old[k]!==item[k])conflicts.push(k)
  }
  Object.assign(old,Object.fromEntries(Object.entries(item).filter(([,v])=>v!=null)))
  for(const k of conflicts)delete old[k]
  if(conflicts.length)old.warnings.push('票面与原话不一致，请确认冲突字段')
}
function evidence(rows){
  const seen=new Set()
  for(const r of rows){
    if(r.source){
      requireFact(!seen.has(r.source.digest),'同一份票据已添加，这次没有重复计入。请核对原明细。')
      seen.add(r.source.digest)
    }
  }
}
const useful=q=>/票号|行程单号|发票号码|抬头|税号|日期依次|日期分别|\d+\s*(?:晚|元|块)|第.{1,3}(?:笔|项|行|张)|付款|实付|花了|已核实|已核对|核实无误|确认无误|改为|改成|再加|删掉|看着填|随便填|帮我编|按预算/.test(q)||!!feeType(q)
const inDates=(r,date)=>{const [a,b]=ranges(r);return date&&a<=date&&b>=date}
function deferred(q,files){
  return {q:useful(q)?q.replace(code,''):'' ,files}
}
function newRows(q,old,r,labels){
  const [start,end]=ranges(r)
  const edit=updateLines(old,q,start,end,labels)
  requireFact(edit.handled||!useful(q)||!/\d|抬头|票号/.test(q),'这条费用没有写入明细。请说明费用类型、实付金额或要修改的行号。')
  return edit.rows
}

export async function claimTurn(thread,q,model,files,answer){
  const {gate}=thread
  const refs=[...new Set(q.match(code)?.map(s=>s.toUpperCase()))]
  const ids=[...new Set(q.match(number)?.map(s=>s.toUpperCase()))]
  requireFact(ids.length<=1&&(!ids.length||!refs.length)&&(!/EX-/i.test(q)||ids.length)&&(!/TR-/i.test(q)||refs.length),'请核实单号，一次查询一张本人单据。')
  requireFact(!/(?:帮|给|替)(?:他|她|同事|别人|[\p{Script=Han}]{2,4})(?:的|做|提交|办理|申请)?(?:出差|差旅)?报销|以别人|编个票号|冒名/u.test(q.replace(/(?:帮我|给我|替我)/g,'')),'只能办理本人真实差旅费用，不能代办或编造票号。')
  const signal=AbortSignal.timeout(65000)
  const client=await thread.connect(signal)
  const owner=await readOwner(client)
  if(/^查询(?:提交|撤回)结果/.test(q)){
    const op=q.includes('撤回')?withdraw:submit
    const no=(op===submit?refs[0]:ids[0])||gate.unresolved?.no
    requireFact(no&&gate.ledger,'请提供要核实的本人单号。')
    return thread.afterWrite(await gate.reconcile(client,owner,op,no),op)
  }
  const idx=indexOf(q)
  if(ids.length||!files.length&&!refs.length&&(isQuery(q)||thread.phase==='withdrawReason'||thread.phase==='pick'&&idx>=0)){
    requireFact(!files.length,'查询报销单无需上传票据，请单独发送费用明细。')
    return progress(thread,client,owner,q,ids[0],answer)
  }
  const label=thread.config.label||labelFees
  const tag=model.key&&useful(q)&&!files.length&&!/已核实|票号|发票号码|^第.{1,2}笔/.test(q)
    ?label(q,model).then(v=>({mode:'model',labels:v}),()=>({mode:'fallback'})):null
  const rules=await readClaimRules(client,owner,thread.config.finance,signal,thread.config.asOf?.()||today())
  thread.mark('get_form_schema','核实报销表单和必填项')
  thread.mark('weknora_read_document','核实差旅、报销制度和截止日期')
  const trips=owner.rows.filter(original),approved=trips.filter(r=>r.status==='已通过')
  const groups=thread.groups??=new Map()
  const working=structuredClone(groups)
  const {mode,labels}=await tag||{}
  thread.mode=mode
  if(!files.length&&!refs.length&&/报销(?:期限|截止|需要什么|需要哪些|要什么|要哪些|多久|流程|审批链|怎么报)|报销.{0,5}多久到账|发票丢了/.test(q)){
    return answer('policy','按《费用报销管理办法》第二至十二条，行程结束后 '+rules.days+' 日内提交，需关联本人已通过的出差单。'+
      '\n城市间交通备机票行程单或火车票，住宿备发票和入住水单，市内交通备发票或行程单。丢失发票请先联系财务核实补办材料。'+
      '\n5,000 元及以下由直属主管、财务审核，超过 5,000 元增加部门负责人。审批通过后财务在 5 个工作日内审核，审核通过后随工资发放。'+
      (rules.notice?'\n'+rules.notice:''),{options:['准备报销']})
  }
  const hint=selectRows(trips,q,rules.asOf)
  let no=refs[0]||(idx>=0&&thread.phase==='choose'?thread.picks?.[idx]:undefined)
  const explicit=hint.city||hint.week||hint.period||hint.when
  const byNo=n=>trips.find(r=>key(r)===n)
  if(no){
    requireFact(byNo(no),'未在本人出差单中找到这个编号，不能办理。')
    if(explicit)requireFact(hint.matches.some(r=>key(r)===no),'原单与本次城市或日期不符，请核对出差单号。')
  }
  if(!no&&!explicit&&!/新建|换一趟|另一趟|重新选|选行程/.test(q))no=thread.selected
  if(!no&&explicit){
    if(hint.matches.length===1)no=key(hint.matches[0])
    else{
      const list=hint.matches.length?hint.matches:approved
      if(hint.matches.length)thread.waiting=deferred(q,files)
      else thread.waiting=null
      thread.selected=null
      return routeChoices(thread,owner,rules,list,answer,hint.matches.length?'有多张匹配的原单，请先选行程。':'未匹配到符合所述城市和日期的行程。本轮没有关联或添加费用，请核对原单后再补充。')
    }
  }
  if(thread.phase==='choose'&&no&&thread.waiting){
    files=[...thread.waiting.files,...files]
    if(thread.waiting.q)q=thread.waiting.q+'。'+q
  }
  if(files.length)thread.mark('invoice','本机识别 '+files.length+' 笔凭证')
  const addTo=(id,line)=>{
    requireFact(byNo(id),'清单中有找不到的本人出差单，未导入本批。')
    if(!working.has(id))working.set(id,[])
    const group=working.get(id)
    merge(group,line)
    requireFact(group.length<=30,'每趟行程最多核对 30 笔。')
  }
  // Explicitly numbered lists and multi-trip batches are isolated by TR code.
  const grouped=new Set()
  if(refs.length>1){
    const pieces=q.split(/(?=TR-\d{8}-\d+)/i)
    for(const part of pieces){
      const id=part.match(code)?.[0].toUpperCase()
      if(!id){requireFact(!useful(part),'请把每趟费用放在对应出差单号之后。');continue}
      const row=byNo(id)
      requireFact(row&&selectRows([row],part,rules.asOf).matches.length,'清单中的原单与目的地或日期不一致，请逐趟核对。')
      working.set(id,newRows(part,working.get(id)||[],row,labels))
      grouped.add(id)
    }
    q=''
  }
  for(const line of files){
    const candidates=approved.filter(r=>inDates(r,line.date))
    const id=line.trip||no||(candidates.length===1?key(candidates[0]):null)
    if(!id){
      thread.waiting=deferred(q,files)
      return routeChoices(thread,owner,rules,approved,answer,'票据无法唯一匹配行程，请选择对应出差单。')
    }
    if(line.trip&&no&&refs.length<=1&&explicit)requireFact(line.trip===no,'清单内的出差单与本次指定的行程不一致，未导入本批。')
    addTo(id,line);grouped.add(id)
  }
  if(!grouped.size&&!no){
    thread.waiting=deferred(q,files)
    return routeChoices(thread,owner,rules,approved,answer,approved.length?'请选择这趟出差，或告诉我城市和时间。也可以直接发票据，我会按费用日期匹配。':'没有找到本人已通过的出差单，暂不能报销。')
  }
  if(grouped.size&&!grouped.has(no))no=[...grouped][0]
  const row=byNo(no)
  requireFact(row,'未核实本人原单。')
  if(!working.has(no))working.set(no,[])
  const stop=eligibility(row,owner,rules.asOf,rules.days)
  thread.mark('duplicate','核对关联报销及行程期限',stop?'已拦截':'已完成')
  const bare=working.get(no).length&&/^(?:[\da-z_-]{1,64}|(?:20\d\d[年/-])?\d{1,2}[月/-]\d{1,2}[日号]?|\d{1,2}[日号]|[\d.]+元?|[一二两三四五六七八九十]晚|[\p{L}0-9()·]{2,60}公司)$/iu.test(q)&&!refs.length&&idx<0
  if(!stop&&(useful(q)||bare)){
    requireFact(grouped.size<=1,'多趟附件请先分组核对，再逐单补充文字。')
    working.set(no,newRows(q,working.get(no),row,labels))
  }
  evidence([...working.values()].flat())
  thread.waiting=null
  thread.groups=working
  thread.selected=no
  thread.lastNo=null
  const others=[...working].filter(([id])=>id!==no&&byNo(id)).map(([id,items])=>({...tripRef(byNo(id)),count:items.length,reason:eligibility(byNo(id),owner,rules.asOf,rules.days)}))
  if(stop){
    const previous=linked(owner,no)
    const detail=previous.length===1?record(await ownDetail(client,owner.rows,key(previous[0]))):undefined
    if(detail)thread.lastNo=detail.no
    const body={detail,reference:tripRef(row),trips:others,items:previous.length>1?previous.map(ref):undefined,blocked:working.get(no)}
    return answer('stopped',stop,body)
  }
  const lines=working.get(no)
  const review=await auditClaim(client,owner,rules,no,lines,++thread.version)
  thread.mark('calculate','逐笔核对实付、票号和同日交通')
  for(const [id,rows] of working){
    if(id===no)continue
    for(const line of lines)if(line.invoice_no&&rows.some(other=>other.invoice_no?.toUpperCase()===line.invoice_no.toUpperCase())){
      review.violations.push({rule:'跨行程查重',detail:'有票号也出现在 '+id+'，请核对后保留一笔。'})
      review.state='blocked';break
    }
  }
  const ready=review.state==='ready'
  if(ready){
    gate.review(owner.me.工号,review.draft,review)
    requireFact(gate.plan,'本次未能生成一致的清单，请重新核对。')
  }
  const view=review.view
  const msg=ready?'已核对 '+lines.length+' 笔，合计 '+view.total+' 元。请检查票据和关联行程，尚未提交。':
    !lines.length?'已找到'+row.destination+'出差单。把发票、车票一起发来，或直接说每笔实付，我会整理明细。':
    '已整理 '+lines.length+' 笔，暂计 '+view.total+' 元。'+(review.violations.length?'以下问题需要核实，未提交。':'请补充下方缺项，可一次说完或直接上传票据。')
  const result=answer(ready?'review':'input',msg,{claim:view,version:thread.version,trips:others})
  result.missing_slots=review.missing
  return result
}
