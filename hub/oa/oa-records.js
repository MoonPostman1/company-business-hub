import {digest} from './oa-ledger.js'
import {prepare,today} from './expense.js'
import {snapshot} from './snapshot.js'

export const expense='TRAVEL_EXPENSE'
export const submit='submit_application', withdraw='withdraw_application'
export const isTrip=no=>/^TR-\d{8}-\d+$/.test(no)
export const isExpense=no=>/^EX-\d{8}-\d+$/.test(no)
export const finalStatus=s=>s==='已撤回'||s==='已驳回'
export const scopeOf=(employee,op,no)=>digest([employee,op,no])
const money=n=>typeof n==='number' && Number.isFinite(n)?Math.round(n*100):null
const validRow=r=>(isTrip(r?.application_no)&&r.form_code==='TRIP')||
  (isExpense(r?.application_no)&&r.form_code===expense)
export class SafetyStop extends Error {}
export function requireFact(ok,reason){if(!ok)throw new SafetyStop(reason)}

export async function readOwner(client){
  const me=await client.identity()
  requireFact(me?.工号 && me.职级 && !me.error && me.ok!==false,'身份未核实，已停止。')
  const list=await client.list()
  requireFact(list?.ok!==false && !list?.error && Array.isArray(list?.applications) &&
    list.count===list.applications.length && !list.has_more && !list.truncated,'未取得完整的本人列表。')
  const rows=list.applications.filter(validRow)
  requireFact(!list.applications.some(r=>[expense,'TRIP'].includes(r?.form_code) && !validRow(r)),
    '本人列表存在无法识别的差旅单号，请重新核对。')
  requireFact(new Set(rows.map(r=>r.application_no)).size===rows.length,'本人单号不唯一，需重新核对。')
  return {me,rows}
}
export async function ownDetail(client,rows,no){
  const row=rows.find(r=>r.application_no===no)
  requireFact(row && validRow(row),'未在本人差旅单据中匹配到该单号。')
  const d=await client.detail(no)
  requireFact(validRow(d) && d.ok!==false && !d.error && d.application_no===no && d.form_code===row.form_code && d.status===row.status &&
    money(d.amount)>0 &&
    ['已通过','已撤回','已驳回','审批中'].includes(d.status) && money(d.amount)===money(row.amount) &&
    (d.form_code!==expense || d.trip_no===row.trip_no),'单据状态或金额已变化，请刷新后重查。')
  return d
}
export function summary(d){
  const no=d.application_no
  const nodes=Array.isArray(d.approval_flow)?d.approval_flow:[]
  const active=nodes.filter(n=>n.状态==='审批中')
  const current=active.length===1 && active[0].审批人
    ? active[0].审批人+(active[0].节点?'（'+active[0].节点+'）':'') : null
  const rejected=nodes.find(n=>n.状态==='已驳回'||n.状态==='驳回')
  return {application_no:no,form_code:d.form_code,title:d.title,status:d.status,
    amount:d.amount,trip_no:d.trip_no,submitted_at:d.submitted_at,
    approval_flow:nodes.map(n=>({node:n.节点,approver:n.审批人,status:n.状态,time:n.时间})),
    current_approver:d.status==='审批中'?(d.current_approver||current):null,
    ...(d.status==='已驳回'?{reject_reason:d.reject_reason||rejected?.意见||null,
      rejected_by:rejected?.审批人,rejected_at:rejected?.时间}:{})}
}
export function signature(trip,amount,items){
  if(!isTrip(trip)||!Array.isArray(items)||!items.length||!money(amount))return
  return digest([trip,money(amount),items.map(i=>JSON.stringify([
    i.type,i.date,money(i.amount),i.type==='住宿'?i.nights:null,i.invoice_no,i.invoice_title
  ])).sort()])
}
export const detailSignature=d=>signature(d.trip_no,d.amount,d.data?.items)
export const withdrawalSignature=d=>digest([d.application_no,d.form_code,d.amount,d.title,d.submitted_at,d.trip_no,
  d.current_approver,d.approval_flow,d.data])

export async function checkExpense(client,owner,session,plan){
  const {me,rows}=owner, {draft,review,task}=plan
  const no=draft.trip_no
  requireFact(isTrip(no) && plan.day===today() && review.result.policy.grade===me.职级,'原单或适用制度已变，请重新核对。')
  const trip=await ownDetail(client,rows,no)
  const schema=await client.schema()
  // Re-use the exact on-screen draft. No inferred fields, auto-corrections or
  // new expense lines may enter a confirmed request.
  const check=prepare({message:no,turn:task,employee:me,rows,details:new Map([[no,trip]]),
    policy:review.result.policy,schema,asOf:today()},{trip_no:no,items:[]},draft)
  requireFact(check.state==='ready',check.violations?.[0]?.detail || check.error || '草稿不完整，请重新核对。')
  const live=snapshot(session,task,me.工号,draft,check,submit)
  requireFact(live?.digest===plan.digest && check.result.purpose===review.result.purpose &&
    digest(check.result.dates)===digest(review.result.dates),'草稿或行程已变化，请重新核对。')
  const linked=rows.filter(r=>r.form_code===expense && r.trip_no===no)
  requireFact(linked.every(r=>finalStatus(r.status)),'原单已有报销或状态不明确。')
  return {payload:live.payload,baseline:linked.map(r=>digest(r.application_no))}
}
