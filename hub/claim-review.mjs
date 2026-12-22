import {auditExpense,compatible,today} from './oa/expense.js'
import {ownDetail,requireFact,expense,submit,isTrip,finalStatus} from './oa/oa-records.js'
import {snapshot} from './oa/snapshot.js'
import {digest} from './oa/oa-ledger.js'
import {policyFor} from './oa/trip.js'
import {companyName,documentIssuer,ruleIssuer} from './oa/issuer.js'
import {nextDay} from './core.mjs'

const active=r=>!finalStatus(r.status)
const original=r=>r.form_code==='TRIP'
export const ranges=row=>String(row.dates||'').match(/20\d\d-\d\d-\d\d/g)||[]
export const tripRef=r=>({no:r.application_no,destination:r.destination,dates:r.dates,status:r.status,reimbursed:r.reimbursed})
export const linked=(owner,no)=>owner.rows.filter(r=>r.form_code===expense&&r.trip_no===no&&active(r))
const money=n=>Math.round(Number(n)*100)

function expensePolicy(docs,asOf,issuer){
  const text=docs.expense.text.replace(/\s/g,'')
  const effective=text.match(/生效日期：(20\d\d-\d\d-\d\d)/)?.[1]
  const days=Number(text.match(/出差结束后(\d+)日内在OA提交差旅报销/)?.[1])
  requireFact(issuer&&documentIssuer(text,21,docs.expense.source?.number)===issuer&&
    documentIssuer(docs.travel.text,20,docs.travel.source?.number)===issuer&&text.includes('状态：现行')&&effective<=asOf&&days===30&&
    text.includes('发票抬头必须为“'+companyName(issuer)+'”')&&text.includes('91310115MA1YF2025X')&&
    text.includes('市内交通费每人每日上限150元')&&text.includes('不得超过50000元')&&
    text.includes('5000元及以下：直属主管→财务审核')&&text.includes('超过5000元：直属主管→部门负责人→财务审核')&&
    text.includes('5个工作日内完成审核'),'费用报销制度缺失、已更新或与 OA 规则不符，请联系财务核实。')
  const cutoff=docs.cutoff?.text||''
  const line=cutoff.match(/请在[^。]{1,110}前在 OA 提交报销申请[^。]*。/)?.[0]
  const notice=cutoff.includes('状态：现行')&&line?'《'+docs.cutoff.source.title+'》'+line:''
  return {days,notice}
}
export function eligibility(row,owner,asOf,days){
  const [,end]=ranges(row)
  if(row.status!=='已通过')return 'R-TRV-01 · 出差单'+row.status+'，只可报销本人已通过的行程。'
  const ref=linked(owner,row.application_no)
  if(ref.length||row.reimbursed===true)return 'R-TRV-06 · '+(ref.length?'已有报销单 '+ref.map(r=>r.application_no+'（'+r.status+'）').join('、'):'原单已报销')+'，不能重复报销。'
  if(!end||!Number.isFinite(Date.parse(end)))return '原单日期不完整，请核对。'
  if(end>asOf)return 'R-TRV-04 · 行程尚未结束，请在 '+end+' 行程结束后按实付报销。'
  if(nextDay(end,days)<asOf)return 'R-TRV-04 · 已超期。行程 '+end+' 结束，报销截止日为 '+nextDay(end,days)+'，请联系财务（8100）。'
}
export async function readClaimRules(client,owner,read,signal,asOf=today()){
  requireFact(owner.rows.filter(r=>r.form_code===expense).every(r=>isTrip(r.trip_no)&&['审批中','已通过','已撤回','已驳回'].includes(r.status)),'有报销单的关联或状态不明，已暂停。')
  const [schema,docs]=await Promise.all([client.schema(),read(signal)])
  requireFact(compatible(schema)&&!schema.error&&schema.ok!==false,'未能核实 OA 最新差旅报销表单，已暂停。')
  return {schema,docs,asOf,...expensePolicy(docs,asOf,ruleIssuer(schema))}
}
export async function auditClaim(client,owner,rules,no,lines,version){
  const {schema,docs,asOf,days,notice}=rules
  const {me,rows}=owner
  const row=rows.find(r=>original(r)&&r.application_no===no)
  requireFact(row,'没有匹配的本人出差单。')
  const stop=eligibility(row,owner,asOf,days)
  requireFact(!stop,stop)
  const trip=await ownDetail(client,rows,no)
  const data=trip.data,[start,end]=ranges(row)
  requireFact(data?.destination&&data.destination===row.destination&&start===data.start_date&&end===data.end_date&&
    start<=end&&nextDay(start,0)===start&&nextDay(end,0)===end,'出差单行程与列表不一致，请重新核对。')
  requireFact(trip.reimbursed!==true&&(row.reimbursed===false||trip.reimbursed===false),'R-TRV-06 · 出差单的报销状态无法确定，已暂停。')
  const rate=policyFor(docs.travel,me.职级,me.常驻城市,data.destination.replace(/市$/,''),data.transport_mode,start)
  const policy={grade:me.职级,rate:rate.limit,effective:rate.source.effective,source:rate.source}
  const items=lines.map(({type,date,amount,invoice_no,invoice_title,nights})=>({type,date,amount,invoice_no,invoice_title,...(type==='住宿'?{nights}:{})}))
  const review=auditExpense({employee:me,schema,policy,trip_no:no,data,items,version,turn:String(version)})
  const {result,violations,missing}=review
  const daily={},used=new Set()
  if(items.some(i=>i.invoice_no)){
    await Promise.all(rows.filter(r=>r.form_code===expense&&active(r)).map(async r=>{
      const d=await ownDetail(client,rows,r.application_no)
      requireFact(d.data?.items?.length&&d.data.items.every(x=>x.invoice_no),'有历史报销单未能核实票号，暂时无法查重。')
      for(const item of d.data.items)used.add(String(item.invoice_no).trim().toUpperCase())
    }))
  }
  let nights=0
  for(const [i,line] of lines.entries()){
    if(line.type==='住宿'&&line.nights)nights+=line.nights
    if(line.type==='市内交通'&&line.date&&line.amount)daily[line.date]=(daily[line.date]||0)+money(line.amount)
    if(line.invoice_no&&used.has(line.invoice_no.toUpperCase()))violations.push({rule:'票号查重',detail:'第'+(i+1)+'笔票号已用于本人在审或已通过的报销，不能重复使用。'})
    if(line.tax&&line.tax!=='91310115MA1YF2025X')violations.push({rule:'R-TRV-05',detail:'第'+(i+1)+'笔购方税号不符，请联系商家核实或重开。'})
    if(line.excluded)violations.push({rule:'凭证核对',detail:'第'+(i+1)+'笔不能使用，请检查原件，明确移除该笔并补充有效凭证。'})
    else if(line.warnings?.length)missing.push('第'+(i+1)+'笔请对照原票，确认后说“第'+(i+1)+'笔已核实”')
  }
  if(nights>(Date.parse(end)-Date.parse(start))/86400000)violations.push({rule:'行程核对',detail:'住宿总晚数超过本次行程间夜数，请核实。'})
  if(result.over_standard_approval_no){
    const ceiling=data.over_standard_reason?.match(/(?:每晚|单价)\s*[¥￥]?(\d+(?:\.\d+)?)\s*元/)?.[1]
    if(ceiling&&items.some(i=>i.type==='住宿'&&money(i.amount)>money(ceiling)*i.nights))
      violations.push({rule:'R-TRV-02',detail:'住宿单价高于事前超标说明中的单价，请核实原单。'})
  }
  const display=(v,k)=>v?String(v.姓名||v.name||(typeof v==='string'?v:''))+'（'+k+'）':k
  const expected=[display(me.直属主管,'直属主管'),...(result.total>5000?[display(me.部门负责人,'部门负责人')]:[]),'财务审核']
  const deadline=nextDay(end,days)
  review.state=violations.length||review.error?'blocked':missing.length?'needs_input':'ready'
  review.facts=digest([asOf,me.职级,me.常驻城市,expected,data,docs.travel.text,docs.expense.text,notice,schema.rules,deadline])
  review.view={...tripRef(row),purpose:data.purpose,rate:policy.rate,deadline,notice,expected,
    total:result.total,summary:result.summary,daily:Object.entries(daily).map(([date,sum])=>({date,amount:sum/100})),
    over:result.over_standard_approval_no,lines:structuredClone(lines),missing,violations}
  return review
}

// The confirmation uses the reviewed rows, never a re-parse of chat text.
// Run before and after the independent OA prompt, even for a one-line claim.
export async function recheckClaim(thread,client,owner,plan,signal){
  const rules=await readClaimRules(client,owner,thread.config.finance,signal,thread.config.asOf?.()||today())
  const review=await auditClaim(client,owner,rules,plan.no,plan.review.view.lines,plan.version)
  const live=snapshot(thread.thread,plan.task,owner.me.工号,review.draft,review,submit)
  requireFact(live&&plan.digest===live.digest&&review.facts===plan.review.facts,'单据、票据或适用制度有变化，请重新核对，未提交。')
  const baseline=owner.rows.filter(r=>r.form_code===expense&&r.trip_no===plan.no).map(r=>digest(r.application_no))
  return {payload:live.payload,baseline}
}
