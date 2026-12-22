import {B,H,W,S,P,I,allowed,check,choice,required,lookup,permit,working,phone,mask,employee,owns,active,money,number,date,day,nextDay,notify,yuan,internal,eachUser} from './core.mjs'

export function customerSearch(s,u,query,exact=false){
  permit(allowed(u,B,S))
  const q=required(query,'客户姓名或电话').normalize('NFKC').replace(/[\s-]/g,'').replace(/^\+86/,'')
  const hits=s.customers.filter(c=>c.phone===q||c.name===q||(!exact&&[c.company,c.name,c.address,...(c.notes||[])].some(x=>x.includes(q))))
  return hits.map(c=>({id:c.id,customer_id:c.id,name:c.name,phone:mask(c.phone),company:c.company,address:c.address,owner:employee(s,c.owner).name}))
}
export const projectInitiators=[B,H,S,P]

// Only a scoped lookup for project creation, never a way to browse the CRM.
export function initCustomers(s,u,key){
  permit(allowed(u,...projectInitiators))
  const q=required(key,'客户姓名、公司或编号').normalize('NFKC').toLowerCase()
  const crm=allowed(u,B,S)
  const exact=s.customers.filter(c=>[c.id,c.name,c.company].some(v=>v?.normalize('NFKC').toLowerCase()===q)||crm&&c.phone===q)
  const hits=exact.length||q.length<2?exact:s.customers.filter(c=>c.company?.normalize('NFKC').toLowerCase().includes(q))
  return hits.slice(0,30).map(c=>({id:c.id,name:c.name,company:c.company,owner:employee(s,c.owner).name,
    ...(crm?{phone:mask(c.phone),address:c.address}:{})}))
}
export function credit(s,cid,today){
  const bills=s.projects.filter(p=>p.customer_id===cid&&p.accepted).flatMap(p=>p.plan.filter(v=>v.tail&&v.due))
  const late=bills.filter(v=>(v.cleared||today)>v.due).length
  return !bills.length?'暂无履约记录':late?'有逾期记录 · '+late+' / '+bills.length+' 期':bills.some(x=>x.waived)?'有减免记录':bills.every(x=>x.cleared)?'按期结清':'账期内'
}
export function addEvent(ctx,pid,type,amount,detail,ref=ctx.id){
  ctx.s.events.push({id:ctx.id,project_id:pid,type,amount,detail,at:ctx.now,by:ctx.u.id,ref})
}
export function outstanding(v){return v.amount-v.received-(v.waived||0)}
// Legacy single-invoice nodes lack a detailed invoice ledger.
export function billed(v){
  return v.invoices?.length?v.invoices.reduce((n,x)=>n+x.amount,0):v.invoice?v.amount:0
}
// Recognise cash only on a recorded receipt or a paid reimbursement.
// Stock movements and repair approvals affect cost, not the bank balance.
export function periodTotals(events){
  const expense_breakdown={expense:0,materials:0,repair:0}
  let received_amt=0,waived=0,public_expense=0,cost=0
  for(const e of events){
    if(e.type==='回款'){received_amt+=e.amount;continue}
    if(e.type==='减免'){waived+=e.amount;continue}
    const key=e.type==='报销'?'expense':e.type==='耗材'?'materials':e.type==='维修'?'repair':null
    if(!key)continue
    expense_breakdown[key]+=e.amount
    if(e.project_id)cost+=e.amount
    else public_expense+=e.amount
  }
  const total_expense=expense_breakdown.expense
  return {received_amt,expense_breakdown,total_expense,public_expense,cost,waived,net_cashflow:received_amt-total_expense}
}
export function flow(s,p){
  const entries=s.events.filter(e=>e.project_id===p.id).sort((a,b)=>a.at-b.at)
  const {received_amt,expense_breakdown,cost,waived,net_cashflow,total_expense}=periodTotals(entries)
  return {project_id:p.id,contract_amt:p.contract||0,received_amt,waived,outstanding:p.plan.reduce((n,v)=>n+outstanding(v),0),
    expense_breakdown,cost,total_expense,net_cashflow,gross:internal(p)?null:(p.contract||0)-waived-cost,entries}
}
export const unsettled=r=>r.status==='审批中'||r.kind==='报销'&&r.status==='已通过'&&!r.paid
// The same conditions drive the read-only assistant and automatic closure.
// Callers outside the ledger must project these rows through the user's view.
export function closureState(s,p){
  const assets=s.assets.filter(a=>a.project_id===p.id)
  const requests=s.requests.filter(r=>r.data.project_id===p.id&&unsettled(r))
  const open=p.plan.filter(b=>outstanding(b)>0)
  const missingPlan=!internal(p)&&!p.plan.length
  return {assets,requests,open,missingPlan,ready:p.stage===5&&!assets.length&&!requests.length&&!missingPlan&&!open.length}
}
export function closeProjects(s,now){
  for(const p of s.projects.filter(p=>p.stage===5)){
    if(!closureState(s,p).ready)continue
    p.stage=6;p.closed=day(now)
    notify(s,[B,H,p.manager,p.owner,p.sponsor||(!p.released?.includes(p.initiator)?p.initiator:null)],'结项',p.name+' 已结项',(internal(p)?'内部项目已验收':'应收已结清')+'，在途设备与待审项目单据均已清零。',now,p.id+'-closed')
  }
}
function customer(ctx){
  const {s,u,id,d,now}=ctx
  permit(allowed(u,S))
  const tel=phone(d.phone)
  const existing=s.customers.find(c=>c.phone===tel)
  if(existing)check(false,'手机号已建档。'+employee(s,existing.owner).name+' 于 '+day(existing.at)+' 录入，请联系原销售。',409)
  const c={id,name:required(d.name,'客户姓名',44),phone:tel,entity_type:choice(d.entity_type||'公司',['公司','个人'],'客户类型'),
    company:d.entity_type==='个人'?'个人':required(d.company_name,'公司名称'),address:required(d.address,'客户地址'),owner:u.id,at:now,notes:[]}
  if(d.attachment)c.attachment=ctx.file('customer')
  s.customers.push(c)
  return {title:'客户建档 · 免审同步',data:c,customer_id:id,kb_sync_status:'已同步'}
}
function init(ctx){
  const {s,d,u,id,now,submit}=ctx
  permit(allowed(u,...projectInitiators))
  const project_type=choice(d.project_type||'客户项目',['客户项目','内部项目'],'项目类型')
  const inside=internal({project_type})
  check(!inside||!d.customer_id&&!d.customer_name&&!d.company_name,'内部项目不能关联客户，请核对项目类型。')
  const c=inside?null:lookup(s.customers,d.customer_id,'客户')
  if(c){
    for(const key of [d.customer_name,d.company_name].filter(Boolean))
      check(initCustomers(s,u,key).some(x=>x.id===c.id),'所选客户与输入信息不符，请重新选择。')
    check(eachUser(s,S).includes(c.owner),'该客户没有在职销售负责人，请先更新客户归属。')
  }
  const name=required(d.project_name,'项目名称',60)
  const key=v=>v.normalize('NFKC').replace(/\s+/g,'').toLowerCase()
  check(!s.projects.some(p=>key(p.name)===key(name)&&(inside?internal(p):p.customer_id===c.id)&&p.stage!==7),
    inside?'已有同名内部项目。':'该客户名下已有同名项目。',409)
  const managers=eachUser(s,P)
  const managerId=d.manager||(managers.includes(u.id)?u.id:managers.length===1?managers[0]:null)
  check(managers.includes(managerId),'请选择一名在职项目经理。')
  check(eachUser(s,B).some(x=>x!==u.id),'立项不能自审，当前没有另一位在职老板审批。请由财务、销售或项目经理发起，或配置另一位老板。')
  const amount=inside?d.budget:d.estimated_amount??d.amount
  const estimate=amount!=null&&amount!==''?{[inside?'budget':'estimated_amount']:money(amount,inside?'项目预算':'拟合同金额')}:{}
  const p={id,name,project_type,initiator:u.id,customer_id:c?.id||null,owner:c?.owner||null,manager:managerId,
    ...estimate,members:[],at:now,stage:0,plan:[],progress:0}
  s.projects.push(p)
  const data={project_id:id,project_type,name,initiator:u.name,manager_id:managerId,manager:employee(s,managerId).name,
    ...estimate,remark:String(d.remark||'').slice(0,500)}
  if(c){
    Object.assign(data,{customer_id:c.id,customer_name:c.name,company:c.company,owner_id:c.owner,owner:employee(s,c.owner).name})
    if(allowed(u,B,S))Object.assign(data,{phone:mask(c.phone),address:c.address,credit:credit(s,c.id,day(now))})
  }
  return {...submit('立项',data,[B]),project_id:id,status:'待立项审批'}
}
// Keep the names and reasons of non-visible assignments/leave out of the result.
// This same predicate is used for availability, preview and in-transaction confirmation.
export function busyDays(s,uid,except,days){
  const assignments=s.projects.filter(p=>p.id!==except&&active(p)&&p.members.includes(uid)&&p.start&&p.end)
  const absent=new Set(s.requests.filter(r=>r.by===uid&&r.kind==='请假'&&r.status==='已通过')
    .flatMap(r=>r.data.segments?.map(x=>x.date)||[]))
  return days.filter(at=>absent.has(at)||assignments.some(p=>p.start<=at&&p.end>=at))
}
export function project(ctx){
  const {s,u,d,id,now,submit,file,action}=ctx
  if(action==='customer')return customer(ctx)
  if(action==='follow'){
    const c=lookup(s.customers,d.customer_id)
    permit(allowed(u,S)&&u.id===c.owner)
    const text=required(d.note,'跟进纪要',800)
    c.notes.push(day(now)+' '+text);c.changed=now
    const updates={}
    if(d.next_contact)updates.next_contact=date(d.next_contact,'下次跟进时间')
    if(c.next_contact&&c.next_contact<=day(now)){
      updates.last_contact_due=c.next_contact
      if(!d.next_contact)updates.next_contact=null
    }
    if(d.opportunity_stage)updates.opportunity_stage=choice(d.opportunity_stage,['初步接触','需求确认','报价','洽谈','成交','暂停'],'商机阶段')
    Object.assign(c,updates)
    return {title:'更新跟进纪要',data:{customer_id:c.id,name:c.name,company:c.company,note:text,...updates}}
  }
  if(action==='init')return init(ctx)
  if(action==='expense'){
    const center=choice(d.cost_center,['公司公共费用','指定项目'],'费用归属')
    const p=center==='指定项目'?lookup(s.projects,d.project_id,'项目'):null
    if(p)permit(owns(p,u)&&activeOrSettlement(p))
    else check(!d.project_id,'公共费用不能同时指定项目。')
    const invoice=required(d.invoice_no,'发票号码',40).toUpperCase(),code=String(d.invoice_code||'').trim().toUpperCase()
    check(/^[A-Z0-9-]{3,40}$/.test(invoice)&&/^[A-Z0-9-]{0,24}$/.test(code),'请核对发票代码与号码。')
    check(/^\d{20}$/.test(invoice)||code,'请补充发票代码，20 位数电票可不填。')
    const attachment=file('invoice')
    const key=(/^\d{20}$/.test(invoice)?'':code)+'/'+invoice
    check(!s.requests.some(r=>r.kind==='报销'&&!['已驳回','已撤回'].includes(r.status)&&(r.data.key===key||r.data.attachment.hash===attachment.hash)),'同一发票代码和号码或相同原件已报销或在审批中，禁止重复报销。',409)
    const when=date(d.date,'费用日期')
    check(when<=day(now),'费用日期不能晚于今天。')
    const type=choice(d.type,['差旅','办公','招待','其他'],'费用类别')
    const warning=type==='差旅'&&!s.clock.some(c=>c.date===when&&c.uid===u.id&&c.kind==='签到'&&c.project_id&&(!p||c.project_id===p.id))
    const data={project_id:p?.id||null,cost_center:center,key,invoice_no:invoice,invoice_code:code,invoice_title:required(d.invoice_title,'抬头'),
      tax_id:String(d.tax_id||'').slice(0,45),amount:money(d.amount),date:when,type,reason:required(d.reason,'报销事由'),attachment}
    const card=submit('报销',data,[H,B],warning?'费用当日没有匹配的本人外勤签到，请审批人核实。':'')
    return {...card,expense_id:id,ocr_data:{invoice_no:invoice,invoice_code:code,amount:data.amount/100,date:when},checkin_warning:warning}
  }
  if(action==='payout'){
    permit(allowed(u,H))
    const r=lookup(s.requests,d.apply_id)
    check(r.kind==='报销'&&r.status==='已通过'&&!r.paid,'报销尚未终审通过或已经打款。')
    const voucher=required(d.voucher,'付款凭证号')
    check(!s.requests.some(x=>x.kind==='报销'&&x.voucher===voucher),'付款凭证已登记。')
    r.paid=now;r.voucher=voucher
    addEvent(ctx,r.data.project_id,'报销',r.data.amount,r.data.reason,r.id)
    notify(s,[r.by],'财务','报销已核销',yuan(r.data.amount)+' · '+voucher,now,id)
    return {title:'登记已打款凭证',data:{apply_id:r.id,amount:r.data.amount,voucher,employee:employee(s,r.by).name}}
  }
  const p=lookup(s.projects,d.project_id,'项目')
  const pid=p.id,pm=allowed(u,P)&&p.manager===u.id,sales=allowed(u,S)&&p.owner===u.id
  const unique=k=>check(!s.requests.some(r=>r.kind===k&&r.data.project_id===pid&&r.status==='审批中'),'已有待审'+k+'。')
  const info={project_id:pid,name:p.name}
  if(action==='contract'){
    permit(sales&&!internal(p));check(p.stage===1,'立项通过后方可签约。');unique('合同')
    const amount=money(d.amount,'合同金额'),percent=number(d.tail_percent,'尾款比例',1,100),days=number(d.days,'账期天数',0,3650)
    const first=percent<100?date(d.first_due,'首款到期日'):null
    const tail=Math.round(amount*percent/100)
    check(tail>0&&(percent===100||tail<amount),'请核对合同分期金额。')
    return submit('合同',{...info,amount,percent,tail,days,first_due:first,attachment:file('contract')},[B])
  }
  if(action==='schedule'){
    permit(pm);check([2,3].includes(p.stage),internal(p)?'内部项目立项审批通过后方可安排实施。':'合同审批通过后方可安排实施。')
    const start=date(d.start),end=date(d.end)
    check(start<=end,'计划结束不能早于开始。')
    const members=[...new Set(Array.isArray(d.members)?d.members:[d.members].filter(Boolean))]
    check(members.length&&members.every(uid=>{const v=employee(s,uid);return allowed(v,I)&&!v.disabled}),'请分配实施人员。')
    const days=[]
    for(let at=start;at<=end;at=nextDay(at))if(working(at,s.config))days.push(at)
    check(days.length,'所选排期内没有工作日，请调整日期。')
    for(const uid of members){
      const conflicts=busyDays(s,uid,pid,days)
      check(!conflicts.length,employee(s,uid).name+' 在 '+conflicts[0]+' 存在时间冲突，请重新核对可用人员。',409)
    }
    check(!s.assets.some(a=>a.project_id===pid&&a.holder&&!members.includes(a.holder)&&p.members.includes(a.holder)),'请先交接被移出成员持有的项目设备。')
    Object.assign(p,{start,end,members,stage:3})
    notify(s,members,'排期',p.name+' · 实施排期',start+' 至 '+end,now,id)
    return {title:'安排项目实施',data:{...info,start,end,members:members.map(x=>employee(s,x).name)}}
  }
  if(action==='progress'){
    permit(pm||allowed(u,I)&&p.members.includes(u.id))
    check(p.stage===3,'请在实施阶段提交进度。')
    p.progress=number(d.percent,'进度',p.progress,100)
    const item={id,project_id:pid,at:now,by:u.id,percent:p.progress,note:required(d.note,'进度说明',1000)}
    if(d.attachment)item.attachment=file('photo')
    s.progress.push(item)
    return {title:'提交现场进度',data:item}
  }
  if(action==='accept'){
    permit(pm);unique('验收');check(p.stage===3,'仅实施中项目可提交验收。')
    const when=date(d.date,'验收日期')
    check(when<=day(now)&&when>=p.start,'验收日期须在实施开始和今天之间。')
    p.stage=4
    return submit('验收',{...info,date:when,attachment:file('accept')},[B])
  }
  if(action==='terminate'){
    permit(allowed(u,B))
    check([1,2,3,4].includes(p.stage)&&!s.assets.some(a=>a.project_id===pid)&&!p.plan.some(outstanding)&&
      !s.requests.some(r=>r.data.project_id===pid&&unsettled(r)),'请先结清应收、归库并处理在审单据，或检查项目阶段。')
    p.stage=7;p.reason=required(d.reason,'终止原因')
    return {title:'终止项目',data:{...info,reason:p.reason}}
  }
  check(action==='finance','无法识别的业务操作。')
  permit(allowed(u,H)||sales&&d.action==='催收')
  check(!internal(p),'内部项目不生成应收计划。')
  check(![6,7].includes(p.stage)||p.stage===6&&d.action==='开票','该项目已经关闭。')
  const bill=lookup(p.plan,d.bill_id,'应收节点')
  check(bill.due,'尾款节点待验收后激活。')
  const data={...info,bill_id:bill.id,period:bill.name,due:bill.due}
  if(d.action==='开票'){
    check(!bill.invoice,'该期已开票。')
    const invoice_no=required(d.invoice_no,'开票号码')
    check(!s.projects.some(x=>x.plan.some(b=>b.invoice===invoice_no||b.invoices?.some(v=>v.no===invoice_no))),'开票号码重复。')
    const issued=billed(bill)
    const available=bill.amount-(bill.waived||0)-issued
    const amount=d.invoice_amount!=null&&d.invoice_amount!==''?money(d.invoice_amount,'本次开票金额'):available
    check(amount>0&&amount<=available,'开票金额超过当前可开余额 '+yuan(available)+'。')
    ;(bill.invoices??=[]).push({no:invoice_no,amount,at:now,by:u.id})
    if(available===amount)bill.invoice=invoice_no
    return {title:'登记开票',data:{...data,invoice_no,amount,remaining:available-amount}}
  }
  check(outstanding(bill)>0,'该期已结清。')
  if(d.action==='催收'){
    const note=required(d.note,'催收记录',500)
    ;(bill.followups??=[]).push({by:u.id,note,at:now})
    notify(s,[p.owner,H],'催收',p.name+' · '+bill.name,note,now,id)
    return {title:'登记催收进度',data:{...data,note}}
  }
  const amount=money(d.received_amount)
  check(amount<=outstanding(bill),'超出本期待收金额 '+yuan(outstanding(bill))+'。')
  check(!s.requests.some(r=>r.kind==='坏账减免'&&r.data.bill_id===bill.id&&r.status==='审批中'),'已有减免审核，请待审核结束后再核销。')
  if(d.action==='减免')return submit('坏账减免',{...data,amount,reason:required(d.reason,'减免说明')},[H,B])
  check(d.action==='核销','请指定核销、开票、减免或催收。')
  const voucher=required(d.voucher,'收款流水号')
  check(!s.events.some(e=>e.type==='回款'&&e.detail===voucher),'收款流水已登记。')
  bill.received+=amount
  if(!outstanding(bill))bill.cleared=day(now)
  addEvent(ctx,pid,'回款',amount,voucher,bill.id)
  return {title:'登记实际回款',data:{...data,amount,voucher,remaining:outstanding(bill)}}
}
const activeOrSettlement=p=>active(p)||p.stage===5
export function approveProject(ctx,r,reject){
  const {s,now}=ctx,d=r.data
  if(r.kind==='报销'){
    if(!reject)notify(s,[H],'财务','待打款 · '+employee(s,r.by).name,yuan(d.amount)+' · '+d.reason,now,r.id+'-pay')
    return
  }
  const p=lookup(s.projects,d.project_id)
  if(r.kind==='立项'){
    p.stage=reject?7:internal(p)?2:1
    if(!reject)notify(s,[p.owner,p.manager],'立项',p.name+' · 立项通过',internal(p)?'请安排实施排期。':'请由归属销售跟进签约，拟合同金额不计入应收。',now,r.id+'-init')
    return
  }
  if(r.kind==='验收'&&reject)p.stage=3
  if(reject)return
  if(r.kind==='合同'){
    check(p.stage===1,'项目阶段已变更。')
    Object.assign(p,{stage:2,contract:d.amount,days:d.days,contractFile:d.attachment})
    const bill=(name,amount,due,tail)=>({id:p.id+(tail?'-T':'-A'),name,amount,received:0,waived:0,due,tail})
    if(d.percent<100)p.plan.push(bill('首款',d.amount-d.tail,d.first_due,false))
    p.plan.push(bill('尾款',d.tail,null,true))
    notify(s,[p.manager,H],'合同',p.name+' 已签约','已生成应收计划，请安排实施。',now,r.id+'-plan')
  }
  if(r.kind==='验收'){
    check(p.stage===4,'项目阶段已变更。')
    Object.assign(p,{stage:5,progress:100,accepted:d.date,acceptFile:d.attachment})
    if(!internal(p)){
      const tail=p.plan.find(v=>v.tail)
      tail.due=nextDay(d.date,p.days)
      notify(s,[H,p.owner],'开票催收',p.name+' · 尾款开票与催收',yuan(tail.amount)+' · '+tail.due+' 到期',now,r.id+'-bill')
    }
    const owners=s.assets.filter(a=>a.project_id===p.id).map(a=>a.holder)
    notify(s,[W,p.manager,...p.members,...owners],'归库',p.name+' · 设备与余料清点','已验收，请清点 '+owners.length+' 件在途设备及项目余料。',now,r.id+'-stock')
  }
  if(r.kind==='坏账减免'){
    const bill=lookup(p.plan,d.bill_id)
    check(d.amount<=outstanding(bill),'未结金额有变化，请重新申请。')
    bill.waived+=d.amount
    if(!outstanding(bill))bill.cleared=day(now)
    addEvent(ctx,p.id,'减免',d.amount,d.reason,r.id)
  }
}
