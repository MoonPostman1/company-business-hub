import {attentionFor,reminderSettings,sendAttention,updateSubscription} from './attention.mjs'
import {organization,handoverCheck,orgDirectory} from './organization.mjs'
import {mayReview,reviewingFor} from './delegation.mjs'
export {mayReview} from './delegation.mjs'
import {taskView,taskAction} from './tasks.mjs'
import {prepareReminder} from './insights.mjs'
import {B,H,W,S,P,I,permit,allowed,check,roles,lookup,employee,eachUser,day,cn,nextDay,working,dayMS,notify,required,choice,money,yuan,visible,projectStatus,internal,mask,owns} from './core.mjs'
import {balance,attendance,approveAttendance,report,punchSummary} from './attendance.mjs'
import {project,approveProject,closeProjects,flow,credit,projectInitiators,periodTotals} from './projects.mjs'
import {warehouse,reviewWarehouse,rollbackTransfers} from './warehouse.mjs'
import {publish} from './knowledge.mjs'

export const roleMatrix={
  organization:[B,H],
  subscription:[],taskCreate:[B,P],taskUpdate:[],taskVerify:[B,P],
  customer:[S],follow:[S],init:projectInitiators,contract:[S],schedule:[P],progress:[P,I],accept:[P],terminate:[B],
  payout:[H],finance:[H,S],calendar:[H],departure:[H],policy:[H],warehouse:[P,I,H,W],
  checkin:[],attendance:[],leave:[],expense:[],review:[],withdraw:[],correct:[H]
}
export const actor=(s,id)=>{
  const user=employee(s,id)
  permit(!user.disabled)
  return user
}
export const canAct=(u,a)=>Object.hasOwn(roleMatrix,a)&&(!roleMatrix[a].length||allowed(u,...roleMatrix[a]))
const roleLabel=(s,x)=>x?.startsWith('@')?employee(s,x.slice(1)).name:roles[x]
function submit(ctx,kind,data,chain,warning='',by=ctx.u.id){
  const {s,now,id}=ctx
  check(chain.every(next=>s.users.some(v=>mayReview({next,by,status:'审批中'},v,s,now))),'没有可独立审批此单的人员，请配置对应角色。')
  const r={id,at:now,kind,by,data,chain,next:chain[0],step:0,status:'审批中',history:[],warning}
  s.requests.push(r)
  return {title:kind+'申请',data,route:chain.map(x=>roleLabel(s,x)),warning,status:r.status,approval_status:r.status,apply_id:id}
}
export function decision(ctx){
  const {s,u,d,now,id}=ctx
  const r=lookup(s.requests,d.apply_id,'审批单')
  check(r.status==='审批中','该单已处理，请刷新后再试。',409)
  permit(mayReview(r,u,s,now))
  const proxy=reviewingFor(s,u,r,now)
  const reject=choice(d.decision,['同意','驳回'],'审批结果')==='驳回'
  const step=r.step,stage=r.next
  const note=reject?required(d.note,'驳回原因'):String(d.note||'').slice(0,300)
  if(!reject&&r.kind==='资产损耗赔偿'&&stage===H)r.data.amount=money(d.amount,'赔偿核价')
  if(!reject&&r.kind==='维修'&&stage===H){
    r.data.share=r.data.cause==='正常损耗'?0:money(d.share,'个人承担金额',true)
    check(r.data.share<=r.data.amount,'个人承担额不得高于维修费。')
  }
  r.history.push({at:now,by:u.id,role:stage,result:d.decision,note,...proxy})
  r.step++
  r.next=reject?null:r.chain[r.step]||null
  let follow
  if(!r.next){
    r.status=reject?'已驳回':'已通过'
    if(['补签','加班','请假'].includes(r.kind)){
      if(!reject)approveAttendance(ctx,r)
    }else if(['立项','合同','验收','报销','坏账减免'].includes(r.kind))approveProject(ctx,r,reject)
    else follow=reviewWarehouse(ctx,r,reject)
  }
  notify(s,[r.by],'审批',r.kind+' · '+r.status,employee(s,u.id).name+' 已'+d.decision+'。'+(note||'')+(r.next?'待'+roleLabel(s,r.next)+'审批。':''),now,id+'-result')
  return {title:d.decision+' · '+r.kind,data:{...r.data,apply_id:r.id,applicant:employee(s,r.by).name,step,decision:d.decision,note,
    ...proxy,...proxy?{principal_name:employee(s,proxy.on_behalf_of).name}:{},quality:r.quality,next:roleLabel(s,r.next)||r.status,follow:follow?.data},status:r.status,warning:r.warning,route:follow?.route}
}
function withdraw(ctx){
  const {s,u,d,now,id}=ctx
  const r=lookup(s.requests,d.apply_id,'单据')
  permit(u.id===r.by)
  check(r.status==='审批中'&&['请假','补签','加班','报销'].includes(r.kind),'仅本人在审的请假、补签、加班或报销单可以撤回。',409)
  const step=r.step
  const waiting=roleLabel(s,r.next)
  notify(s,[r.next],'撤回',u.name+' 已撤回'+r.kind,'该申请已结束，无需继续审核。',now,id)
  r.history.push({at:now,by:u.id,result:'申请人撤回'})
  r.next=null;r.status='已撤回'
  return {title:'撤回'+r.kind,data:{...r.data,apply_id:r.id,step,waiting},status:r.status}
}
function correct(ctx){
  const {s,u,d,now}=ctx
  const r=lookup(s.requests,d.apply_id)
  permit(mayReview(r,u,s,ctx.now)&&r.kind==='报销'&&r.next===H)
  const before={...r.data},original=r.by
  // Financial review reuses the submitter and source file. Re-run the same duplicate and field checks.
  const isolated=structuredClone(s)
  isolated.requests=isolated.requests.filter(x=>x.id!==r.id)
  const plan=project({...ctx,s:isolated,u:employee(s,original),action:'expense',file:()=>before.attachment,
    d:{...before,amount:before.amount/100,...d,cost_center:before.cost_center,project_id:before.project_id,type:before.type},
    submit:(kind,data,chain,warning)=>({data,warning})})
  const proxy=reviewingFor(s,u,r,now)
  r.history.push({at:now,by:u.id,...proxy,result:'财务校正',note:required(d.note,'修改说明'),before})
  r.data=plan.data;r.warning=plan.warning
  notify(s,[r.by],'审批','财务已校正票据字段',d.note+' · '+yuan(before.amount)+' → '+yuan(r.data.amount),now,ctx.id)
  return {title:'财务校正 · 仍待初审',data:{...r.data,...proxy,previous:before.amount,note:d.note},warning:r.warning}
}
// Every command runs on a private snapshot during preview. Only confirm() in the
// store can commit the recomputed state, after checking the card and identity.
export function apply(s,uid,action,d,now,id,files={}){
  const u=actor(s,uid)
  if(action==='reminder')return prepareReminder(s,u,view(s,uid,now),d,now,id)
  permit(canAct(u,action)&&(!d.user_id||d.user_id===u.id))
  const ctx={s,u,d,action,now,id,file:kind=>{
    const token=d.attachment||d.invoice_img||d.file||d.photo_url
    const m=Object.hasOwn(files,token)&&files[token]
    check(m&&m.owner===uid&&m.kind===kind,'请先上传并核对对应原件。')
    return kind==='photo'&&d.description?{...m,description:required(d.description,'照片描述',300)}:m
  }}
  ctx.submit=(...a)=>submit(ctx,...a)
  let card
  if(action==='organization')return {...organization(ctx),action,request_id:id,operator:u.name}
  if(action==='subscription')return {...updateSubscription(ctx,mayReview),action,request_id:id,operator:u.name}
  if(['taskCreate','taskUpdate','taskVerify'].includes(action))return {...taskAction(ctx),action,request_id:id,operator:u.name}
  if(action==='review')card=decision(ctx)
  else if(action==='withdraw')card=withdraw(ctx)
  else if(action==='correct')card=correct(ctx)
  else if(action==='warehouse')card=warehouse(ctx)
  else if(action==='policy')card=publish(ctx)
  else if(['attendance','leave','checkin','calendar','departure'].includes(action))card=attendance(ctx)
  else card=project(ctx)
  if(action==='departure'){
    const {handover:w}=handoverCheck(s,u,now,d.target_user_id)
    card.data.handover_summary='客户 '+w.counts.customers+' · 项目 '+w.items.length+' · 未结应收 '+w.counts.bills+' · 协作任务 '+w.counts.work+' · 持有设备 '+w.counts.assets+' · 耗材 '+w.counts.alloc
    card.warning='本次只清点并提醒。完整离职请在组织管理中指定接手人并核对停用。'
  }
  closeProjects(s,now)
  const asset=s.assets.find(a=>a.sn===card.data.asset_sn)
  const p=s.projects.find(x=>x.id===card.data.project_id)
  if(p)card.project=p.name+' · '+projectStatus(p)
  if(asset)card.new_asset_status=asset.status
  if(action==='warehouse')card.order_id=id
  if(action==='attendance'||action==='leave')card.balance=balance(s,uid,day(now))
  return {...card,action,request_id:id,operator:u.name}
}
export function scheduled(s,now){
  const today=day(now),first=today.slice(0,7)+'-01',prev=nextDay(first,-1).slice(0,7)
  rollbackTransfers(s,now)
  closeProjects(s,now)
  sendAttention(s,now,mayReview)
  if(cn(now).slice(11)<'09:00'||s.runs.includes(today))return
  s.runs.push(today)
  const daily=report(s,today,now)
  const misses=daily.filter(x=>x.missingIn).map(x=>x.name)
  notify(s,[B,H],'考勤日报',today+' 签到日报',daily.filter(x=>x.signins).length+' 人签到，'+daily.filter(x=>x.late).length+' 人迟到。缺签 '+(misses.join('、')||'无'),now,'daily-'+today,{rows:daily})
  const done=s.messages.some(x=>x.id==='monthly-'+prev)
  if(!done&&working(today,s.config)){
    const rows=report(s,prev,now)
    notify(s,[B,H],'考勤月报',prev+' 考勤月报',rows.length+' 名员工 · 缺签、加班与请假统计',now,'monthly-'+prev,{rows})
    const moneyRows=s.events.filter(x=>day(x.at).startsWith(prev)&&['回款','报销'].includes(x.type))
    const sum=periodTotals(moneyRows).net_cashflow
    notify(s,[B,H],'资金月报',prev+' 现金流月报','收支 '+moneyRows.length+' 笔，净额 '+yuan(sum),now,'cash-'+prev,{moneyRows})
  }
  for(const p of s.projects.filter(p=>![6,7].includes(p.stage))){
    if(new Date(today).getUTCDay()===5&&activeOrPending(p)){
      const notes=s.progress.filter(x=>x.project_id===p.id&&x.at>now-7*dayMS)
      notify(s,[B,p.manager,p.owner,...p.members],'项目周报',p.name+' · '+p.progress+'%',notes.map(x=>employee(s,x.by).name+' · '+x.note).join('\n')||'本周暂无进展记录。',now,'weekly-'+p.id+today)
    }
  }
}
const activeOrPending=p=>p.stage>=2&&p.stage<=5
export const visibleAsset=(s,u,a)=>allowed(u,B,H,W)||a.holder===u.id||allowed(u,P,I)&&a.status==='在库'||
  s.projects.some(p=>p.id===a.project_id&&p.manager===u.id)
// Projection is applied to the response only. The authoritative ledger and
// confirmation fingerprint always retain the actual quantity and value.
export function visibleData(data,u){
  if(!data||!data.sku||allowed(u,B,H,W))return data
  const {cost,amount,...publicData}=data
  return publicData
}
export function visibleCard(card,u){
  return card?.data?{...card,data:visibleData(card.data,u)}:card
}
const currentAudience=(m,u)=>(m.audience?.[u.id]||0)===(u.accessRevision||0)
export function inboxFor(s,u,type){
  return s.messages.filter(m=>{
    if(!m.to.includes(u.id)||type&&m.type!==type)return false
    if(['资金月报','考勤日报','考勤月报'].includes(m.type)&&!allowed(u,B,H))return false
    // Personal approval outcomes and reimbursements belong to the applicant.
    return currentAudience(m,u)||m.type==='审批'||m.type==='财务'&&m.title==='报销已核销'
  }).map(({audience,reminder,...message})=>message)
}

export function view(s,uid,now,month=day(now).slice(0,7)){
  const u=actor(s,uid),admin=allowed(u,B,H),staff=allowed(u,W)
  const byCustomer=new Map(s.customers.map(c=>[c.id,c]))
  const projects=s.projects.filter(p=>visible(p,u)).map(p=>{
    const f=flow(s,p)
    const info={id:p.id,name:p.name,stage:p.stage,status:projectStatus(p),project_type:p.project_type||'客户项目',initiator:p.initiator||p.owner,progress:p.progress,owner:p.owner,manager:p.manager,
      members:p.members,start:p.start,end:p.end,accepted:p.accepted,closed:p.closed,customer_id:p.customer_id}
    const customer=byCustomer.get(p.customer_id)
    if(customer&&(admin||p.manager===uid&&allowed(u,P)||p.owner===uid&&allowed(u,S)||p.initiator===uid&&!p.released?.includes(uid)&&allowed(u,S,P))){
      info.customer={id:customer.id,name:customer.name,company:customer.company}
    }
    if(admin||u.id===p.owner&&allowed(u,S)){
      Object.assign(info,{contract:p.contract,plan:p.plan,acceptFile:p.acceptFile})
      if(!internal(p))Object.assign(info,{credit:credit(s,p.customer_id,day(now)),contractFile:p.contractFile,estimated_amount:p.estimated_amount})
    }
    if(internal(p)&&(admin||p.manager===uid&&allowed(u,P)||(p.sponsor||p.initiator)===uid&&allowed(u,S,P)))info.budget=p.budget
    if(admin)info.flow=f
    if(allowed(u,P)&&u.id===p.manager)info.costs=f.expense_breakdown
    return info
  })
  const customers=s.customers.filter(c=>allowed(u,B,S)).map(c=>({...c,phone:u.id===c.owner||allowed(u,B)?c.phone:mask(c.phone),
    notes:u.id===c.owner||allowed(u,B)?c.notes:[],next_contact:u.id===c.owner||allowed(u,B)?c.next_contact:undefined,
    last_contact_due:u.id===c.owner||allowed(u,B)?c.last_contact_due:undefined,
    opportunity_stage:u.id===c.owner||allowed(u,B)?c.opportunity_stage:undefined,attachment:u.id===c.owner||allowed(u,B)?c.attachment:null,credit:credit(s,c.id,day(now))}))
  const signed=new Set(projects.filter(p=>p.stage>=2&&p.stage<=6).map(p=>p.id))
  const requests=s.requests.filter(r=>allowed(u,B)||
    allowed(u,H)&&['合同','验收'].includes(r.kind)&&signed.has(r.data.project_id)||
    r.by===uid||r.chain.includes('@'+uid)||
    r.chain.slice(0,r.step+1).some(k=>allowed(u,k))).map(r=>({...r,
      data:visibleData(r.data,u),canReview:mayReview(r,u,s,now),...reviewingFor(s,u,r,now),route:r.chain.map(k=>roleLabel(s,k)),waiting:roleLabel(s,r.next)}))
  const assignments=taskView(s,u,now)
  return {me:u,organization:orgDirectory(s,u,now),now:cn(now),users:s.users.map(({id,name,dept,roles,disabled})=>({id,name,dept,roles,...(disabled?{disabled:true}:{})})),projects,customers,requests,
    progress:s.progress.filter(x=>projects.some(p=>p.id===x.project_id)&&(allowed(u,B)||owns(lookup(s.projects,x.project_id),u))),
    assignments,attention:attentionFor(s,u,now,mayReview,assignments),reminderSettings:reminderSettings(s,u),
    messages:inboxFor(s,u).slice(-100).reverse(),
    sentReminders:s.messages.filter(m=>m.reminder?.sender===uid&&currentAudience(m,u)).map(m=>({...m.reminder,at:m.at,to:m.to[0]})).reverse(),
    config:s.config,balance:balance(s,uid,day(now)),clock:s.clock.filter(v=>v.uid===uid||admin),punches:punchSummary(s,uid,now),
    report:report(s,month,now).filter(r=>admin||r.uid===uid),month,
    assets:s.assets.filter(a=>visibleAsset(s,u,a))
      .map(a=>({...a,cost:admin||staff?a.cost:undefined})),
    stock:s.stock.map(x=>({...x,cost:admin||staff?x.cost:undefined})),alloc:s.alloc.filter(a=>admin||staff||a.holder===uid),
    policies:s.policies.filter(d=>d.active||admin).map(({vectors,parts,...v})=>({...v,count:parts.length})),
    events:admin?s.events:[],abilities:Object.keys(roleMatrix).filter(k=>canAct(u,k))}
}
