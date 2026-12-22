import {randomUUID} from 'node:crypto'
import {tripInput} from './trip-input.js'
import {tripKey,tripPlan,tripReview,tripSignature} from './trip.js'
import {digest} from './oa-ledger.js'
import {readOwner,ownDetail,requireFact} from './oa-records.js'

export async function prepareTrip(gate,s,signal){
  const old=gate.tripDraft
  const change=tripInput(s,old?.input)
  if(!change)return
  if(change.fresh)gate.tripDraft=null
  const client=await gate.connect(signal),owner=await readOwner(client)
  const employee=owner.me.工号
  requireFact(change.fresh||old.employee===employee,'当前身份已变化，请新建出差申请。')
  const draft={task:change.fresh?randomUUID():old.task,employee,input:change.input,version:(gate.tripVersion??0)+1}
  const result=await tripReview(client,owner,draft.input,gate.tripReader,signal)
  requireFact(!signal?.aborted,'已取消核对。')
  gate.tripDraft=draft
  gate.tripVersion=draft.version
  const review={...result.review,version:draft.version}
  if(review.state==='trip_ready'){
    gate.plan=tripPlan(gate.session,draft,result)
    gate.log(gate.plan,'reviewed')
    review.next='确认提交出差申请 v'+draft.version
  }
  return review
}
export async function validateTrip(gate,client,owner,plan,signal){
  if(plan.retryAttempt){
    const previous=gate.ledger.get(plan.scope)
    requireFact(previous?.attempt===plan.retryAttempt&&previous.signature===plan.signature&&
      canRecheckTrip(previous,owner.rows,plan.no),'上次操作或本人出差单已变化，请重新查询提交结果，未发出新申请。')
  }
  const result=await tripReview(client,owner,plan.draft.input,gate.tripReader,signal)
  const fresh=tripPlan(gate.session,plan.draft,result)
  requireFact(plan.digest===fresh.digest&&fresh.scope===plan.scope&&plan.signature===fresh.signature&&
    digest(plan.payload)===digest(fresh.payload)&&digest(plan.review)===digest(fresh.review),
    '表单、制度、身份或预算已变化，请发送“重新核对”。')
  return {payload:fresh.payload,baseline:owner.rows.filter(r=>r.form_code==='TRIP').map(r=>digest(r.application_no))}
}
// No reference, no outstanding dispatch and no missing or changed list entries.
// This is only eligibility for a NEW review, never permission to send.
export function canRecheckTrip(claim,rows,no){
  const created=Date.parse(claim.created.replace(' ','T')+'Z')
  if(claim.reference||!(Date.now()-created>=120000))return false
  const trips=rows.filter(r=>r.form_code==='TRIP')
  return trips.length===claim.baseline.length&&trips.every(row=>{
    if(!claim.baseline.includes(digest(row.application_no)))return false
    const [start_date,end_date]=row.dates?.match(/\d{4}-\d\d-\d\d/g)||[]
    return ['已撤回','已驳回'].includes(row.status)||row.destination&&start_date&&end_date&&
      tripKey({destination:row.destination.replace(/市$/,''),start_date,end_date})!==no
  })
}
export async function findTrip(client,rows,claim){
  const candidates=rows.filter(r=>r.form_code==='TRIP'&&!claim.baseline.includes(digest(r.application_no))&&
    (!claim.reference||claim.reference===r.application_no))
  const matches=[]
  for(const row of candidates){
    const detail=await ownDetail(client,rows,row.application_no)
    if(tripSignature(detail.data,detail.amount)===claim.signature)matches.push(detail)
  }
  return matches.length===1?matches[0]:null
}
