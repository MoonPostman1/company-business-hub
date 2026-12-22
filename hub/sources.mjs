import {B,H,S,allowed,day,dayMS,cn,permit,yuan,check,internal} from './core.mjs'
import {outstanding} from './projects.mjs'

const sources={
  flow:['财务流水','项目收款计划'],paymentStatus:['项目合同','应收计划','财务回款'],receivables:['应收计划','开票与催收记录'],
  projectInfo:['项目台账','现场进度','在途设备'],risks:['项目台账','关联单据','物资与应收'],goalPlan:['结项条件','项目台账','协作任务'],
  impactPreview:['现行规则','审批与项目台账'],changeSummary:['个人对比基准','当前可见项目'],
  managementBrief:['已入账流水','应收计划','审批与设备'],dataSource:['原始业务记录'],
  taskQuery:['协作任务与核验记录'],personal:['本人申请与流转记录'],requestQuery:['申请单','审批记录'],todo:['当前审批节点'],
  inventory:['设备台账','库存与余料'],customers:['客户档案','可见跟进记录'],staff:['考勤记录','已审批假单','工作日历'],
  myClock:['本人打卡记录'],balance:['请假及加班记录','当前工作日历'],employeeWorkload:['人员排期','已批请假'],
  conflictCheck:['人员排期','已批请假'],projectTimeline:['项目台账','项目变更记录'],billingReconcile:['合同收款计划','开票与核销记录'],
  businessHealth:['项目台账','财务流水'],comparePeriods:['分期收支流水'],inventoryAlert:['设备与库存台账'],
  createReport:['汇报范围内的授权台账'],reportBuilder:['汇报范围内的授权台账'],riskScan:['项目、应收与物资台账']
}
const metrics={flow:'项目毛利 = 合同额 − 已批减免 − 已发生成本。净现金流 = 实际回款 − 已付报销。',
  paymentStatus:'待收 = 各期应收 − 已收 − 已批减免。待激活尾款不计算逾期。',
  receivables:'按应收节点计算未结余额。到期日早于今天且仍有余额才计为逾期。',
  managementBrief:'期间金额按入账日期计算，待收、审批和设备为查询时状态。'}
const projectOf=r=>r.project_id||r.project?.id||r.fields?.project_id||r.download?.project_id
const visibleBill=(p,u)=>p?.plan&&!internal(p)&&(allowed(u,B,H)||allowed(u,S)&&p.owner===u.id)
export function basisFor(r,{scope,u,now}){
  if(!r.permission_passed||r.error||r.form||r.card||r.missing_slots?.length||!Object.hasOwn(sources,r.action))return
  const p=scope.projects.find(v=>v.id===projectOf(r)),fields=r.fields||{}
  const approved=new Set(scope.projects.map(v=>v.id))
  const projects=([r.projects,r.flow?.projects,r.goalPlan?.projects,r.receivables].find(Array.isArray)||[]).map(v=>v.project_id||v.id).filter(id=>approved.has(id))
  if(r.management||fields.subject==='管理')projects.push(...scope.projects.filter(v=>v.stage<6).map(v=>v.id))
  if(r.changes?.rows)projects.push(...r.changes.rows.map(x=>x.project_id).filter(id=>approved.has(id)))
  if(p)projects.unshift(p.id)
  const uniqueProjects=new Set(projects)
  const project_ids=[...uniqueProjects].slice(0,30)
  const requests=r.source?.request_ids?.slice()||(Array.isArray(r.requests)?r.requests:[]).map(x=>x.id)
  if(fields.apply_id)requests.unshift(fields.apply_id)
  const apply_ids=[...new Set(requests)].filter(id=>scope.requests.some(v=>v.id===id)).slice(0,20)
  const range=fields.month||fields.year||[fields.from,fields.to].filter(Boolean).join(' 至 ')
  const where=p?.name||r.changes?.scope||fields.scope==='mine'&&'本人申请'||fields.scope==='todo'&&'待我处理'||
    (r.management||fields.subject==='管理')&&'全公司'||uniqueProjects.size+' 个可见项目'
  return {at:cn(now),scope:[!p&&!r.changes&&!r.management&&!project_ids.length&&where.startsWith('0 ')?'本账号可见记录':where,range].filter(Boolean).join(' · '),
    records:sources[r.action],formula:metrics[r.action],project_ids,apply_ids,
    ...p?{project_id:p.id,financial:!!visibleBill(p,u),
      contract_id:visibleBill(p,u)?scope.requests.find(r=>r.kind==='合同'&&r.status==='已通过'&&r.data.project_id===p.id)?.id:undefined,
      ledger:allowed(u,B,H),remind:allowed(u,B,H)&&p.plan?.some(b=>b.due&&b.due<day(now)&&outstanding(b)>0)}:{},...r.action==='impactPreview'?{simulated:true}:{}}
}

// Reopen references on the live projection. A source button is not a grant
// to read a different project or a copy of an earlier user's raw records.
export function sourceDetail(d,{scope,u,now}){
  const who=id=>scope.users.find(v=>v.id===id)?.name||'未分配'
  if(d.apply_id){
    const r=scope.requests.find(v=>v.id===d.apply_id)
    permit(r)
    const trail=r.history.map(v=>[cn(v.at),who(v.by),v.on_behalf_of&&'代理'+who(v.on_behalf_of),v.result].filter(Boolean).join(' · '))
    return {reply_to_user:[r.kind+' · '+r.id+' · '+r.status,cn(r.at)+' · '+who(r.by)+' 发起',...trail].join('\n'),
      items:[{name:r.kind,text:r.id,id:r.id}],itemAction:'request',link:'approval'}
  }
  if(!d.project_id)return {choices:scope.projects.map(({id,name})=>({id,name})),choiceSlot:'project_id',missing_slots:['project_id'],
    reply_to_user:'请选择要追溯的项目，或说明单据编号。'}
  const p=scope.projects.find(v=>v.id===d.project_id)
  permit(p)
  const admin=allowed(u,B,H)
  if(['成本','流水'].includes(d.subject))permit(admin)
  if(['应收','催收'].includes(d.subject))permit(visibleBill(p,u))
  const rows=[],today=day(now)
  const add=(label,note,id,action='')=>rows.push({label,note,id,action})
  const project=p.name+' · '+p.id
  add('项目台账',p.status+' · '+p.progress+'% · 项目经理 '+who(p.manager),p.id,'project')
  const financial=visibleBill(p,u)
  const receipts={}
  if(financial&&!['进度','设备'].includes(d.subject)){
    const received=p.plan.reduce((n,b)=>n+b.received,0),waived=p.plan.reduce((n,b)=>n+(b.waived||0),0)
    const due=p.plan.reduce((n,b)=>n+outstanding(b),0)
    const contract=scope.requests.find(r=>r.kind==='合同'&&r.status==='已通过'&&r.data.project_id===p.id)
    if(p.contract){
      add('项目合同',yuan(p.contract)+' · 负责销售 '+who(p.owner),contract?.id||p.id,contract?'request':'project')
      add('收款计划','累计到账 '+yuan(received)+' · 已减免 '+yuan(waived)+' · 待收 '+yuan(due),p.id,'project')
    }else add('项目合同','尚未签约，未生成正式应收。',p.id,'project')
    Object.assign(receipts,{contract:p.contract,received,waived,outstanding:due})
    for(const b of p.plan){
      const open=outstanding(b)
      const status=!open?'已结清':!b.due?'待验收激活':b.due<today?'逾期 '+(Date.parse(today)-Date.parse(b.due))/dayMS+' 天':'未逾期'
      add(b.name+' · '+b.id,'应收 '+yuan(b.amount)+' − 已收 '+yuan(b.received)+' − 减免 '+yuan(b.waived||0)+' = '+yuan(open)+' · '+status+(b.due?' · '+b.due+' 到期':''),b.id)
      for(const f of (b.followups||[]).slice(-5))add('催收记录',cn(f.at)+' · '+who(f.by)+' · '+f.note,b.id)
    }
  }
  if(d.subject==='催收'&&!rows.some(r=>r.label==='催收记录'))add('催收记录','暂无登记的催收记录。',p.id)
  if(admin&&p.flow&&!['进度','设备','应收','催收'].includes(d.subject)){
    if(p.flow.gross!=null&&p.contract)add('预计毛利',yuan(p.contract)+' − '+yuan(p.flow.waived)+' − '+yuan(p.flow.cost)+' = '+yuan(p.flow.gross),p.id)
    const entries=p.flow.entries||[]
    if(!entries.length&&d.subject==='流水')add('流水','暂无入账流水。',p.id)
    for(const e of entries.toSorted((a,b)=>b.at-a.at).slice(0,20)){
      const request=scope.requests.find(r=>r.id===e.ref&&r.data.project_id===p.id)
      add(e.type+' · '+e.id,cn(e.at)+' · '+yuan(e.amount)+' · '+who(e.by),request?.id||e.id,request?'request':'')
    }
    if(entries.length>20)add('流水范围','已列出最近 20 条，完整记录可从财务管理查看。',p.id)
  }
  if(!d.subject||d.subject==='进度')for(const r of scope.progress.filter(x=>x.project_id===p.id).sort((a,b)=>b.at-a.at).slice(0,5))
    add('现场汇报',cn(r.at)+' · '+who(r.by)+' · '+r.percent+'% · '+r.note,r.id)
  if(!d.subject||d.subject==='设备')for(const a of scope.assets.filter(a=>a.project_id===p.id))add(a.sn,a.name+' · '+a.status+' · '+who(a.holder),a.sn)
  check(rows.length,'当前权限范围内没有可追溯的记录。')
  const source={project_id:p.id,at:cn(now),name:project,rows,...financial?{receipts}:{}}
  return {source,reply_to_user:[project+' · 核对时间 '+cn(now).replace('T',' '),...rows.map(r=>r.label+' · '+r.note)].join('\n'),link:'projects'}
}
