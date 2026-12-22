import {B,H,S,allowed,day,visible} from './core.mjs'

// A leave cover narrows a shared role queue. It grants no new role, project,
// inbox, login, customer record or authority to sign a personal receipt.
export const ongoing=(a,today)=>!a.revoked&&a.from<=today&&today<=a.to
export function cover(s,user,now,role){
  if(!s?.delegations?.length)return
  const today=day(now)
  return s.delegations.find(a=>a.principal===user&&ongoing(a,today)&&(!role||a.roles.includes(role))&&
    s.users.some(v=>v.id===a.agent&&!v.disabled&&(!role||allowed(v,role))))
}
export function mayReview(r,u,s,now){
  if(u.disabled||r.status!=='审批中'||r.by===u.id)return false
  if(r.next?.startsWith('@'))return r.next==='@'+u.id
  if(!allowed(u,r.next))return false
  const other=cover(s,u.id,now,r.next)
  // If the substitute is the applicant, the substitute must never approve.
  // Another independent reviewer is needed or the delegation must be ended.
  return !other
}
export function reviewingFor(s,u,r,now){
  if(!mayReview(r,u,s,now)||r.next.startsWith('@'))return
  const job=s.delegations?.find(a=>a.agent===u.id&&a.principal!==r.by&&a.roles.includes(r.next)&&ongoing(a,day(now)))
  return job&&{on_behalf_of:job.principal,delegation_id:job.id}
}
export function taskCover(s,u,t,now){
  if(['已完成','已取消'].includes(t.status)||u.id===t.issuer||u.id===t.assignee)return
  const job=cover(s,t.assignee,now)
  if(!job||job.agent!==u.id||!job.roles.some(r=>allowed(u,r)))return
  if(t.project_id&&!s.projects.some(p=>p.id===t.project_id&&visible(p,u)))return
  if(['回款到账','催收跟进'].includes(t.criterion)&&!allowed(u,B,H)&&
    !s.projects.some(p=>p.id===t.project_id&&p.owner===u.id&&allowed(u,S)))return
  return {on_behalf_of:job.principal,delegation_id:job.id}
}
export const coverUpdates=['接收','开始','反馈','阻塞','提交核验']

// Histories for old roles and temporary delegated work remain private and
// cannot be replayed under a less privileged identity. No client chooses this key.
export function historyOwner(s,u,now){
  const assigned=(s.delegations||[]).filter(a=>a.agent===u.id&&ongoing(a,day(now))).map(a=>a.id).sort()
  return u.id+(u.accessRevision?'#'+u.accessRevision:'')+(assigned.length?'#proxy#'+assigned.join('#'):'')
}
