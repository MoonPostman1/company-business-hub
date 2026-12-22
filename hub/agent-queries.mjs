import {taskQuery} from './tasks.mjs'
import {B,H,W,S,P,I,allowed,permit,check,cn,day,yuan,internal,owns,lookup,mask} from './core.mjs'
import {interval,inPeriod} from './business-input.mjs'
import {billed,outstanding,periodTotals} from './projects.mjs'

// Read models take the caller's view, never the organisation ledger. Keep the
// projections explicit: attachments, raw approval snapshots and GPS stay out.
export const requestKinds=['立项','合同','验收','请假','加班','补签','报销','设备领用','设备归库','设备转交','维修','自然报废','资产损耗赔偿','耗材领用','余料归库','坏账减免']
export const entryTypes=['回款','报销','耗材','维修','减免']
export const queryFields=['assignments','taskSummary','examples','comparison','billing','alerts','opportunities','timeline','risks','riskProjects','health','workload','reminderHistory','project','projects','projectSummary','requests','requestSummary','receivables','receivableSummary',
  'inventory','messages','audit','documents','attendance_config','diagnosis']
export const isOverview=(a,d)=>a==='projectInfo'&&!d.project_id&&(d.project_ids?.length||d.all_projects||d.stage_filter||d.event||d.project_type||d.mine!==undefined)||
  a==='flow'&&!d.project_id&&(d.all_projects||d.public_only||d.project_ids?.length)
const pick=(row,keys)=>Object.fromEntries(keys.filter(k=>row[k]!==undefined).map(k=>[k,row[k]]))
const total=(rows,field)=>rows.reduce((n,x)=>n+(x[field]??0),0)
const recent=(rows,n)=>rows.toSorted((a,b)=>b.at-a.at).slice(0,n)
const item=(name,text,id)=>({name,text,id})
const moneyFields=['contract_amt','received_amt','outstanding','cost','gross','net_cashflow','total_expense']
const covers=(text,q)=>!q||text.toLowerCase().includes(q.toLowerCase())
function directory(scope){
  const people=new Map(scope.users.map(x=>[x.id,x.name]))
  const projects=new Map(scope.projects.map(x=>[x.id,x.name]))
  return {who:id=>id==='system'?'系统':people.get(id),projectName:id=>id?projects.get(id):'公司公共费用'}
}

function projectInfo(d,{scope,u,q,now}){
  const {who}=directory(scope)
  function describe(p){
    const fields={...pick(p,['id','name','status','progress','start','end','accepted','closed','project_type','budget','estimated_amount']),initiator:who(p.initiator),owner:who(p.owner),manager:who(p.manager),
      memberNames:p.members.map(who).filter(Boolean)}
    if(p.flow&&allowed(u,B,H))Object.assign(fields,pick(p.flow,moneyFields))
    return fields
  }
  if(isOverview('projectInfo',d)){
    if(/利润|毛利|净利|成本|收支|回款最慢/.test(q))permit(allowed(u,B,H))
    const stage=d.stage_filter?.replace(/项目$/,'')
    const stages={'在建':[3],'进行中':[2,3,4],'待实施':[2],'已签约':[2,3,4,5,6],'已验收':[5,6],'待结尾款':[5]}
    const accepts=p=>!stage||/^(?:全部|所有)$/.test(stage)||stage===String(p.stage)||stage===p.status||
      !(internal(p)&&['已签约','待结尾款'].includes(stage))&&Object.hasOwn(stages,stage)&&stages[stage].includes(p.stage)
    const eventKey=({验收:'accepted',结项:'closed'})[d.event]
    const range=interval(d)
    const projects=scope.projects.filter(p=>(!eventKey||p[eventKey]&&inPeriod(p[eventKey],range))&&(!d.project_ids?.length||d.project_ids.includes(p.id))&&(!d.mine||owns(p,u))&&(!d.project_type||d.project_type===p.project_type)&&accepts(p))
      .map(p=>p.flow&&allowed(u,B,H)?{...describe(p),...comparison(p,day(now))}:describe(p))
    if(d.project_ids?.length)projects.sort((a,b)=>d.project_ids.indexOf(a.id)-d.project_ids.indexOf(b.id))
    const by_stage={}
    for(const p of projects)by_stage[p.status]=(by_stage[p.status]||0)+1
    const stats=Object.entries(by_stage).map(([k,n])=>k+' '+n+' 个').join('，')
    const items=projects.map(p=>item(p.name,[p.project_type,p.status,p.progress+'%',p.manager,eventKey&&d.event+'日 '+p[eventKey],
      p.cost!=null?'成本 '+yuan(p.cost)+(p.gross==null?'':' · 预计毛利 '+yuan(p.gross)):''].filter(Boolean).join(' · '),p.id))
    const lines=[(eventKey?(range?.label||'累计')+' 按'+d.event+'日统计，'+d.event+'项目共 ':'权限范围内符合条件的项目共 ')+projects.length+' 个。'+stats]
    if(projects.length&&allowed(u,B,H)){
      for(const [pattern,key,label] of [[/毛利|利润/,'gross','预计毛利'],[/成本/,'cost','成本'],[/回款最慢/,'overdue_days','当前逾期天数']]){
        if(!pattern.test(q)||!/最高|最低|最慢|最多|最少/.test(q))continue
        const lower=key!=='overdue_days'&&/最低|最少/.test(q)
        const eligible=projects.filter(p=>p[key]!=null)
        if(!eligible.length)continue
        const value=eligible.reduce((value,p)=>lower?Math.min(value,p[key]):Math.max(value,p[key]),eligible[0][key])
        const names=projects.filter(p=>p[key]===value).map(p=>p.name).join('、')
        lines.push(key==='overdue_days'?(value?names+' 当前逾期最久，已逾期 '+value+' 天。':'当前没有逾期应收。'):
          names+' 的'+label+(lower?'最低':'最高')+'，为 '+yuan(value)+'。')
      }
    }
    return {projects,projectSummary:{total:projects.length,by_stage},items,itemAction:'project',link:'projects',reply_to_user:lines.join('\n')}
  }
  const p=lookup(scope.projects,d.project_id,'项目')
  const assets=projectAssets(scope,p.id,who)
  // An asset holder must not be inferred from a roster or a field report
  // when the asset itself is outside the caller's view.
  const assetText='权限范围内的在途设备 '+assets.length+' 件。'
  if(/设备|在途|资产/.test(q)&&!d.include_progress&&!/负责人|成员|排期|计划|客户|汇报|详情|概况|进展/.test(q)){
    return {project:{...pick(p,['id','name','status','progress']),assets},focus:'assets',link:'projects',
      reply_to_user:[p.name+' · '+p.status+' · 进度 '+p.progress+'%。',assetText,...assets].join('\n')}
  }
  const c=scope.customers.find(x=>x.id===p.customer_id)||p.customer
  const reports=d.include_progress===false?[]:recent(scope.progress.filter(x=>inPeriod(x.at,interval(d))).filter(x=>x.project_id===p.id),5)
    .map(x=>({by:who(x.by),at:cn(x.at),percent:x.percent,note:x.note}))
  const summary=describe(p)
  const project={...summary,members:summary.memberNames,memberCount:summary.memberNames.length,assets,reports,
    accepted:p.accepted,customer:c&&pick(c,['id','name','company','credit']),costs:p.costs}
  if(d.role_overview)return roleOverview(project,p,c,{scope,u,now})
  const lines=[p.name+' · '+p.status+' · 进度 '+p.progress+'%。',
    [project.project_type,project.initiator&&'发起人 '+project.initiator,project.owner&&'销售负责人 '+project.owner,project.manager&&'项目经理 '+project.manager,
      project.members.length?'实施成员 '+project.members.join('、'):'未分配实施成员'].filter(Boolean).join('，'),
    p.budget&&'预算 '+yuan(p.budget),p.estimated_amount&&!p.contract&&'拟合同金额 '+yuan(p.estimated_amount)+'（未签约）',
    p.start&&'计划 '+p.start+' 至 '+p.end,p.accepted&&'验收日 '+p.accepted,
    c&&'客户 '+[c.company,c.name,c.credit].filter(Boolean).join(' · '),
    p.costs&&'已付报销 '+yuan(p.costs.expense)+'，净耗材 '+yuan(p.costs.materials)+'，维修 '+yuan(p.costs.repair),
    assetText,...assets,
    ...reports.map(x=>x.at+' '+(x.by||'汇报人')+' · '+x.percent+'% · '+x.note)]
  return {project,reply_to_user:lines.filter(Boolean).join('\n'),link:'projects'}
}

// A short, open-ended check-in uses one project and only this user's view.
// Keep projected records available for subsequent questions, not in preferences.
function roleOverview(project,p,c,{scope,u,now}){
  const {assets,reports,manager,owner}=project
  const lines=[p.name+' · '+p.status+' · 进度 '+p.progress+'%。']
  const lead=[manager&&'项目经理 '+manager,owner&&'销售负责人 '+owner].filter(Boolean).join('，')
  const plan=p.start&&p.end?'计划 '+p.start+' 至 '+p.end:'尚未排期'
  const last=reports[0]
  const update=last&&'最近现场汇报 '+last.at+' · '+last.by+' · '+last.note
  const payment=()=>{
    if(internal(p))return '内部项目，无对外应收。'
    if(!p.plan?.length)return '尚未生成应收节点。'
    const pending=p.plan.filter(b=>b.tail&&!b.due).reduce((n,b)=>n+outstanding(b),0)
    const late=p.plan.filter(b=>b.due&&b.due<day(now)).reduce((n,b)=>n+outstanding(b),0)
    return '累计回款 '+yuan(total(p.plan,'received'))+'，待收 '+yuan(p.plan.reduce((n,b)=>n+outstanding(b),0))+
      '，其中逾期 '+yuan(late)+'、待验收尾款 '+yuan(pending)+'。'
  }
  let stock
  if(allowed(u,B,H)){
    const f=p.flow
    const finance='已发生成本 '+yuan(f.cost)+(f.gross!=null?'，预计毛利 '+yuan(f.gross):'')+'。'
    if(allowed(u,B))lines.push(lead,plan,update,payment(),finance,'在途设备 '+assets.length+' 件。')
    else{
      const gap=(p.plan||[]).reduce((sum,b)=>sum+Math.max(0,b.received-billed(b)),0)
      lines.push(payment(),!internal(p)&&'已收未开 '+yuan(gap)+'。',finance,lead)
    }
  }else if(allowed(u,S)){
    lines.push(c&&[c.company,c.name,c.credit].filter(Boolean).join(' · '),c?.notes?.length&&'最近跟进 '+c.notes.at(-1),
      c?.next_contact&&'下次联系 '+c.next_contact,payment(),lead,update)
  }else if(allowed(u,P)){
    lines.push(plan,lead,'实施成员 '+(project.members.join('、')||'待安排'),update,'在途设备 '+assets.length+' 件。',...assets)
  }else if(allowed(u,W)){
    const result=inventory({category:'all',project_id:p.id,mine:false},{scope,u,q:''})
    stock=result.inventory
    lines.push('关联设备 '+stock.assets.length+' 件，余料台账 '+stock.alloc.length+' 项。',...assets,
      ...stock.alloc.map(a=>a.name+' · '+a.holder+' · 可退余料 '+a.returnable))
  }else if(allowed(u,I)){
    const mine=scope.assets.filter(a=>a.project_id===p.id&&a.holder===u.id)
    lines.push(p.members.includes(u.id)?'你在本项目实施名单中。':'当前实施名单中没有你。',plan,lead,update,
      '本人持有设备 '+mine.length+' 件。',...mine.map(a=>[a.sn,a.name,a.status].join(' · ')))
  }
  return {project,...stock?{inventory:stock}:{},reply_to_user:lines.filter(Boolean).join('\n'),link:'projects'}
}

function requestQuery(d,{scope,u}){
  const {who}=directory(scope)
  const range=interval(d)
  const rows=scope.requests.filter(r=>
    inPeriod(d.paid===true&&typeof r.paid==='number'?r.paid:r.data.date||r.at,range)&&
    (d.paid==null||r.kind==='报销'&&!!r.paid===d.paid)&&
    (!d.apply_id||r.id===d.apply_id)&&(!d.kind||r.kind===d.kind)&&(!d.status||r.status===d.status)&&
    (!d.dept||scope.users.some(u=>u.id===r.by&&u.dept===d.dept))&&(!d.applicant||r.by===d.applicant)&&(!d.project_id||r.data.project_id===d.project_id)&&
    (d.scope!=='mine'||r.by===u.id)&&(d.scope!=='todo'||r.canReview)&&
    (d.scope!=='unpaid'||r.kind==='报销'&&r.status==='已通过'&&!r.paid))
  if(!rows.length&&(d.applicant&&d.applicant!==u.id||d.apply_id)&&!allowed(u,B)){
    return {requests:[],requestSummary:{visibility:'limited'},items:[],itemAction:'request',link:'approval',
      reply_to_user:'在当前账号可见的范围内未查到匹配单据。无法据此判断对方是否提交过申请或实际金额。'}
  }
  const moneyKinds=['报销','资产损耗赔偿','维修','坏账减免','合同']
  const billable=rows.filter(r=>moneyKinds.includes(r.kind))
  const amount=billable.reduce((n,r)=>n+(r.data.amount??0),0)
  const requests=recent(rows,d.limit??20).map(r=>{
    const data=pick(r.data,['project_id','reason','type','date','asset_sn','sku','qty','minutes','cost_center','name','kind','period','stamp','remark','cause','note'])
    if(moneyKinds.includes(r.kind))data.amount=r.data.amount
    const history=r.history.map(h=>({at:cn(h.at),by:who(h.by),...h.on_behalf_of?{on_behalf_of:who(h.on_behalf_of)}:{},result:h.result,note:h.note||''}))
    return {id:r.id,kind:r.kind,applicant:who(r.by),at:cn(r.at),status:r.status,paid:!!r.paid,voucher:r.voucher,
      waiting:r.waiting,canReview:r.canReview,warning:r.warning||'',data,history}
  })
  const items=requests.map(r=>item([r.applicant,r.kind,r.status,r.data.amount!=null?yuan(r.data.amount):''].filter(Boolean).join(' · '),
    [r.at,r.waiting&&'待'+r.waiting+'审批',r.data.reason,...r.history.map(h=>[h.by,h.on_behalf_of&&'（代理'+h.on_behalf_of+'）',h.result,h.note].filter(Boolean).join(' '))].filter(Boolean).join(' · '),r.id))
  const unpaid=d.scope==='unpaid'
  const summary=(range?range.label+' · ':'')+(unpaid?'已通过待打款的报销':'符合条件的单据')+'共 '+rows.length+' 笔'+
    (billable.length||unpaid?'，'+(unpaid?'待打款':'金额')+'合计 '+yuan(amount):'')+'。'
  return {requests,requestSummary:{total:rows.length,amount},items,itemAction:'request',link:'approval',
    reply_to_user:(d.scope==='mine'&&d.kind==='报销'?'仅统计本人可见的报销申请，申请金额不等于项目已付总额。\n':'')+
      summary+(rows.length>requests.length?'以下为最近 '+requests.length+' 笔。':'')+
      (d.apply_id&&items.length?'\n'+items[0].name+' · '+items[0].text:'')}
}

function messageQuery(d,{scope}){
  const rows=scope.messages.filter(m=>covers(m.type,d.type)&&covers([m.title,m.type,m.body].join(' '),d.query))
  const messages=recent(rows,d.limit??20).map(m=>({title:m.title,type:m.type,at:cn(m.at),body:m.body}))
  return {messages,link:'messages',reply_to_user:'本人收到的匹配通知共 '+rows.length+' 条。',
    items:messages.map(m=>item(m.title,[m.at,m.type,m.body].join(' · ')))}
}

const actions={taskCreate:'交办任务',taskUpdate:'更新任务',taskVerify:'管理任务',reminder:'站内催办',checkin:'打卡',attendance:'考勤申请',leave:'请假',expense:'报销',review:'审批',payout:'打款',correct:'财务校正',
  withdraw:'撤回',init:'立项',customer:'客户建档',follow:'跟进',progress:'现场进度',contract:'合同',schedule:'排期',accept:'验收',
  terminate:'终止项目',warehouse:'仓库',finance:'财务',calendar:'日历',policy:'制度',departure:'离职'}
async function auditQuery(d,{scope,u,readAudit}){
  permit(allowed(u,B))
  check(readAudit,'审计服务暂不可用。')
  const {who}=directory(scope)
  // Only expose the changed object types, never raw keys, tickets or hashes.
  const rows=(await readAudit()).filter(a=>!d.actor||d.actor===a.uid).map(a=>{
    const changes=[...new Set(a.changes.map(v=>v.key.split('/')[0]))]
    return {at:a.at,actor:who(a.uid),action:a.action,label:actions[a.action]||a.action,changes}
  }).filter(a=>covers(a.action+' '+a.label,d.action)&&covers([a.actor,a.action,a.label,...a.changes].join(' '),d.query))
  const audit=recent(rows,d.limit??20).map(a=>({...a,at:cn(a.at)}))
  return {audit,items:audit.map(a=>item([a.actor,a.label].join(' · '),a.at+' · '+a.changes.join('、'))),link:'audit',
    reply_to_user:'可查的操作日志中匹配 '+rows.length+' 条。'}
}

function policyDirectory(d,{scope,now}){
  if(!d.list_docs&&!d.include_attendance_config)return
  const out={},lines=[]
  if(d.list_docs){
    out.documents=scope.policies.filter(x=>x.category!=='经验案例'&&x.active&&x.effective<=day(now))
      .map(x=>pick(x,['id','title','category','version','effective','count']))
    lines.push('当前生效制度共 '+out.documents.length+' 份。',...out.documents.map(x=>x.title+' · '+x.version+' · '+x.effective+' 生效'))
  }
  if(d.include_attendance_config){
    const {lunch,holidays,workdays,fence}=scope.config
    out.attendance_config={lunch,holidays,workdays,fence:fence?{radius:fence.radius}:null}
    lines.push('午休 '+lunch.join(' 至 ')+'，节假日 '+(holidays.join('、')||'未设置')+'，补班日 '+(workdays.join('、')||'未设置')+
      '，内勤围栏'+(fence?'半径 '+fence.radius+' 米。':'未启用。'))
  }
  return {...out,reply_to_user:lines.join('\n'),link:d.list_docs?'knowledge':'attendance'}
}

function projectAssets(scope,id,who){
  return scope.assets.filter(a=>a.project_id===id).map(a=>[a.sn,a.name,a.status,who(a.holder)||'待出库'].join(' · '))
}

function comparison(p,today){
  const bills=p.plan.filter(b=>outstanding(b)>0)
  const due=bills.filter(b=>b.due).map(b=>b.due).sort()[0]
  const pending=bills.filter(b=>b.tail&&!b.due).reduce((n,b)=>n+outstanding(b),0)
  const dated=predicate=>bills.filter(b=>b.due&&predicate(b.due)).reduce((n,b)=>n+outstanding(b),0)
  return {id:p.id,name:p.name,status:p.status,project_type:p.project_type,...pick(p.flow,moneyFields),pending_tail:pending,
    overdue:dated(date=>date<today),due_today:dated(date=>date===today),not_due:dated(date=>date>today),
    outstanding_with_due:p.flow.outstanding-pending,earliest_due:due,
    overdue_days:due&&due<today?(Date.parse(today)-Date.parse(due))/86400000:0}
}
export {periodTotals}
function financialFlow(d,{scope,u,now}){
  permit(allowed(u,B,H))
  const {who,projectName}=directory(scope)
  const all=isOverview('flow',d),rangeOfTime=interval(d),period=rangeOfTime?.label
  const selected=all&&d.project_ids?.length?new Set(d.project_ids):null
  const projects=selected?scope.projects.filter(p=>selected.has(p.id)):all?scope.projects:[lookup(scope.projects,d.project_id,'项目')]
  check(!selected||projects.length===selected.size,'请选择可见的项目。')
  const rows=projects.map(p=>comparison(p,day(now)))
  if(d.include_assets)for(const row of rows)row.assets=projectAssets(scope,row.id,who)
  const flows=projects.map(p=>p.flow)
  const expense_breakdown={}
  for(const type of ['expense','materials','repair'])expense_breakdown[type]=flows.reduce((n,x)=>n+x.expense_breakdown[type],0)
  const publicExpenses=scope.events.filter(e=>!e.project_id&&['耗材','维修','报销'].includes(e.type))
  const flow={expense_breakdown,waived:total(flows,'waived')}
  for(const k of [...moneyFields,'outstanding_with_due','pending_tail','overdue','due_today','not_due'])flow[k]=total(rows,k)
  if(all){
    flow.projects=rows
    if(!selected)flow.public_expense=total(publicExpenses,'amount')
  }else flow.project_id=d.project_id
  if(all&&!selected)flow.total_expense+=periodTotals(publicExpenses).total_expense
  flow.net_cashflow=flow.received_amt-flow.total_expense
  const lines=[(selected?'选定的 '+rows.length+' 个项目（'+rows.map(p=>p.id).join('、')+'）':all?'全公司':projects[0].name+' · '+projects[0].status)+'\n合同 '+yuan(flow.contract_amt)+'，实收 '+yuan(flow.received_amt)+
    '，待收 '+yuan(flow.outstanding)+'（已定到期日 '+yuan(flow.outstanding_with_due)+'，待验收尾款 '+yuan(flow.pending_tail)+'），减免 '+yuan(flow.waived)+'。',
    '项目成本 '+yuan(flow.cost)+'，已付报销 '+yuan(expense_breakdown.expense)+'，净耗材 '+yuan(expense_breakdown.materials)+'，维修 '+yuan(expense_breakdown.repair)+'。']
  if(selected||d.include_assets)for(const p of rows){
    lines.push(p.id+' '+p.name+'，合同 '+yuan(p.contract_amt)+'，实收 '+yuan(p.received_amt)+'，待收 '+yuan(p.outstanding)+'。')
    if(p.assets)lines.push('可见在途设备 '+p.assets.length+' 件。',...p.assets)
  }
  if(all&&!selected)lines.push('公司公共费用 '+yuan(flow.public_expense)+'，实际现金支出 '+yuan(flow.total_expense)+'。')
  if(!all&&internal(projects[0])){
    flow.gross=null
    lines[0]=projects[0].name+' · 内部项目，不涉及合同、应收与毛利。'
  }
  if(flow.outstanding_with_due)lines.push('已定到期日的待收中，已逾期 '+yuan(flow.overdue)+'，今日到期 '+yuan(flow.due_today)+'，未到期 '+yuan(flow.not_due)+'。')
  lines.push('净现金流 '+yuan(flow.net_cashflow)+(flow.gross==null?'':'，按合同净额计算的项目预计毛利 '+yuan(flow.gross))+'。')
  const result={flow,link:'finance'}
  if(all||period||d.include_entries||d.entry_type){
    const events=selected?scope.events.filter(e=>selected.has(e.project_id)):d.public_only?publicExpenses:all?scope.events:flows[0].entries
    const dated=events.filter(e=>inPeriod(e.at,rangeOfTime))
    const matched=dated.filter(e=>!d.entry_type||e.type===d.entry_type)
    const vouchers=new Map(scope.requests.filter(r=>r.voucher).map(r=>[r.id,r.voucher]))
    flow.entry_count=matched.length
    flow.entry_totals=Object.fromEntries(entryTypes.map(t=>[t,total(matched.filter(e=>e.type===t),'amount')]))
    if(period||d.public_only){
      const current=periodTotals(dated)
      const byProject=d.public_only?[]:projects.map(p=>({id:p.id,name:p.name,...periodTotals(dated.filter(e=>e.project_id===p.id))}))
      const {entry_count,entry_totals,project_id}=flow
      for(const key of Object.keys(flow))delete flow[key]
      Object.assign(flow,current,{entry_count,entry_totals,period,period_expense:current.expense_breakdown.expense,
        ...project_id?{project_id}:{projects:byProject}})
      lines.length=0
      if(!d.entry_type)lines.push((d.public_only?'公司公共费用':all?'选定范围':projects[0].name)+' · '+(period||'累计')+
        '，实收 '+yuan(flow.received_amt)+'，实际现金支出 '+yuan(flow.total_expense)+'，净现金流 '+yuan(flow.net_cashflow)+'。')
    }
    flow.entries=recent(matched,20).map(e=>({at:cn(e.at),date:day(e.at),project_id:e.project_id||null,
      project:projectName(e.project_id),type:e.type,amount:e.amount,detail:e.detail,
      voucher:e.voucher||(e.type==='回款'?e.detail:vouchers.get(e.ref)),by:who(e.by)}))
    const range=[d.public_only?'公司公共费用':'',period,d.entry_type].filter(Boolean).join(' ')
    lines.push((range||'全部')+'流水共 '+matched.length+' 笔'+(d.entry_type?'，合计 '+yuan(flow.entry_totals[d.entry_type]):'')+'。')
    if(period&&!d.entry_type)lines.push(period+' 按打款时间统计，已付报销 '+yuan(flow.period_expense)+'。')
    result.items=flow.entries.map(e=>item(e.project+' · '+e.type+' '+yuan(e.amount),
      [e.at,e.by,e.detail,e.voucher!==e.detail&&e.voucher].filter(Boolean).join(' · ')))
  }
  if(!d.entry_type)lines.push('现金按已登记回款和已付报销计算，耗材领退与维修审批只计成本。')
  result.reply_to_user=lines.join('\n')
  return result
}
function receivables(d,{scope,u,now}){
  const admin=allowed(u,B,H)
  permit(admin||allowed(u,S))
  const today=day(now),{who}=directory(scope)
  const rows=[]
  for(const p of scope.projects){
    if(!admin&&p.owner!==u.id||d.project_id&&d.project_id!==p.id||d.project_ids?.length&&!d.project_ids.includes(p.id)||!d.bill_id&&[6,7].includes(p.stage))continue
    for(const b of p.plan){
      const amount=outstanding(b),overdue=!!b.due&&b.due<today
      if(d.bill_id?b.id!==d.bill_id:amount<=0||!b.due&&!(b.tail&&d.include_pending_tail))continue
      if(d.tail_only&&!b.tail)continue
      const range=interval(d)
      if(range&&(!b.due||!inPeriod(b.due,range)))continue
      if(d.overdue_only&&(!overdue||!amount)||d.unbilled_only&&b.invoice)continue
      const followups=recent(b.followups||[],5).map(x=>({by:who(x.by),at:cn(x.at),note:x.note}))
      rows.push({project_id:p.id,project:p.name,owner:who(p.owner),bill_id:b.id,name:b.name,outstanding:amount,due:b.due,
        aging:!amount?'已结清':!b.due?'待验收激活':overdue?'已逾期':b.due===today?'今日到期':'未到期',
        status:!amount?'已结清':!b.due?'待验收激活':overdue?'已逾期':'待收',invoice:b.invoice||(b.invoices?.length?'部分开票':'待开票'),invoiced:billed(b),followups})
    }
  }
  return receivableResult(rows,d)
}
function receivableResult(rows,d){
  rows.sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999'))
  const items=rows.map(b=>item(b.project+' · '+b.name,[yuan(b.outstanding),b.due,b.aging||b.status,b.invoice,b.owner&&'负责人 '+b.owner,
    ...b.followups.map(x=>[x.at,x.by,x.note].join(' '))].filter(Boolean).join(' · '),b.project_id))
  const amount=total(rows,'outstanding')
  const label=d.combined?'合并去重后的应收':(d.unbilled_only?'未开票':'')+(d.overdue_only?'逾期':d.include_pending_tail?'含待激活尾款的应收':'已明确到期日的待收')
  return {receivables:rows,receivableSummary:{total:rows.length,amount},items,itemAction:'project',link:'finance',
    reply_to_user:d.bill_id?(items.length?items[0].name+' · '+items[0].text:'没有匹配的收款节点。'):label+'款项共 '+rows.length+' 笔，合计 '+yuan(amount)+'。'+
      (d.overdue_only?rows.map(b=>'\n'+b.project+' · '+(b.owner||'待分配')+' · '+yuan(b.outstanding)+'，'+(b.followups.length?'复核最近催收记录并确认预计到账日。':'请跟进客户并登记催收记录。')).join(''):'')}
}

function customers(d,{scope,u,q,offline}){
  permit(allowed(u,B,S))
  const {who}=directory(scope)
  const term=offline&&d.list_all?scope.customers.flatMap(c=>[c.company,c.name]).find(x=>x&&q.includes(x)):undefined
  const query=d.phone||d.customer_name||d.query||term
  if(!query&&!d.list_all&&!d.overdue_only)return {reply_to_user:'请提供客户姓名或手机号。',missing_slots:['customer_name']}
  const phone=query?.normalize('NFKC').replace(/[\s-]/g,'').replace(/^\+86/,'')
  const matches=scope.customers.filter(c=>(!d.overdue_only||c.credit.startsWith('有逾期记录'))&&
    (!query||c.phone===phone||[c.id,c.company,c.name,c.address,...c.notes].some(x=>x&&covers(x,query))))
    .map(c=>({id:c.id,customer_id:c.id,name:c.name,company:c.company,phone:mask(c.phone),address:c.address,
      credit:c.credit,next_contact:c.next_contact,opportunity_stage:c.opportunity_stage,owner:who(c.owner),notes:c.notes,projects:scope.projects.filter(p=>p.customer_id===c.id)
        .map(p=>pick(p,['id','name','status']))}))
  if(!matches.length&&query&&!d.overdue_only)return {reply_to_user:'没有找到对应客户，请先建档。',link:'crm',newCustomer:true}
  const lines=matches.map(c=>[c.company,c.name,c.owner,c.credit,c.opportunity_stage,c.next_contact&&'下次联系 '+c.next_contact,...c.notes,...c.projects.map(p=>p.name+' '+p.status)].filter(Boolean).join(' · '))
  return {matches,customer:matches.length===1?matches[0]:undefined,link:'crm',
    reply_to_user:['找到 '+matches.length+' 条客户档案。',...lines].join('\n')}
}

export function findInventory(all,q){
  const text=q.normalize('NFKC').toUpperCase()
  const codes=text.match(/[A-Z0-9._-]+/g)||[]
  const exact=all.filter(x=>codes.includes(x.sn||x.id))
  if(exact.length||/(?:EQ|MAT)-/.test(text))return exact
  const name=x=>x.name.normalize('NFKC').toUpperCase().replace(/\([^()]*\)$/,'').trim()
  const full=all.filter(x=>name(x)&&text.includes(name(x)))
  if(full.length)return full
  // Match a search term, not every pair of characters in an unrelated sentence
  // (e.g. “分析项目利润” must not select “网络分析仪”).
  const terms=text.split(/查一下|查询|查看|查查|看看|查|库存|仓库|设备|耗材|物资|领用|拿取|借用|归库|退库|报修|维修|遗失|转交|交给|还有|多少|还剩|剩余|可用|在哪|在谁|谁在用|有没有|[呢吗的]|[^\u4e00-\u9fff]+/)
    .filter(w=>w.length>=2)
  return all.filter(x=>terms.some(w=>name(x).includes(w)))
}

function inventory(d,{scope,u,q}){
  const {who,projectName}=directory(scope)
  const mine=d.mine??/我的|我名下|我借|我手|我领/.test(q)
  const surplus=/余料|领用了多少耗材|还没退的?耗材/.test([d.query,q].join(' '))
  const category=d.category||(surplus?'alloc':'all'),holder=mine?u.id:d.holder
  const unitCost=x=>allowed(u,B,H,W)&&x?.cost!=null?{cost:x.cost}:{}
  const matches=findInventory([...scope.assets,...scope.stock],d.query||q)
  // A structured project/status filter often arrives with a general description
  // in query. Strip only known scope words, never an unknown asset name or code.
  const project=scope.projects.find(p=>p.id===d.project_id)
  let term=d.query||''
  for(const word of [project?.id,project?.name,...(project?.name?.split(' · ')||[]),holder,d.status])
    if(word)term=term.replaceAll(word,'')
  term=term.replace(/查询|查看|核对|全部|所有|我的|项目|在途|设备|物资|耗材|库存|待退|可退|余料|清单|台账|状态|责任人|领用|记录|明细|还没退|多少|资产|外借|归还|情况|相关|关联|未退|当前|[和与及的了、，,。\s]/g,'').trim()
  const specific=matches.length||/(?:EQ|MAT)-/i.test(d.query||q)||term.length
  const onRecord=x=>(!d.project_id||x.project_id===d.project_id)&&(!holder||x.holder===holder)
  const assets=['assets','all'].includes(category)?scope.assets.filter(x=>onRecord(x)&&(!d.status||d.status===x.status)&&
    (!specific||matches.some(m=>m.sn===x.sn))).map(x=>({sn:x.sn,name:x.name,status:x.status,due:x.due,holder:who(x.holder),
      project_id:x.project_id,project:x.project_id&&projectName(x.project_id),...unitCost(x)})):[]
  const hasSku=sku=>!specific||matches.some(m=>!m.sn&&m.id===sku)
  const stock=['stock','all'].includes(category)&&!holder&&!d.project_id&&!d.status?
    scope.stock.filter(x=>hasSku(x.id)&&(category==='stock'||specific||!/设备|资产/.test(q)))
      .map(x=>({sku:x.id,name:x.name,qty:x.qty,reserved:x.reserved,available:x.qty-x.reserved,min_stock:x.min_stock,low:x.qty-x.reserved<=0||x.qty-x.reserved<x.min_stock,...unitCost(x)})):[]
  const includeAlloc=category==='alloc'||surplus||category==='all'&&!d.status&&
    (holder||d.project_id||matches.some(m=>!m.sn)||/耗材|余料|已领用/.test(q))
  const alloc=includeAlloc?scope.alloc.filter(x=>onRecord(x)&&hasSku(x.sku)).map(x=>{
    const material=scope.stock.find(m=>m.id===x.sku)
    return {sku:x.sku,name:material?.name,project_id:x.project_id,project:projectName(x.project_id),holder:who(x.holder),holder_id:x.holder,
      qty:x.qty,pending:x.pending,returnable:x.qty-x.pending,...unitCost(material)}
  }):[]
  return inventoryResult({assets,stock,alloc})
}
function inventoryResult({assets,stock,alloc}){
  const items=[...assets.map(a=>item(a.sn+' · '+a.name,[a.status,a.holder,a.project,a.cost!=null&&'原值 '+yuan(a.cost)].filter(Boolean).join(' · '))),
    ...stock.map(m=>item(m.sku+' · '+m.name,'可领 '+m.available+(m.cost!=null?' · 单价 '+yuan(m.cost):''))),
    ...alloc.map(x=>item(x.sku+' · '+x.name,[x.project,x.holder,'净领用 '+x.qty,'归库待审 '+x.pending,'可退余料 '+x.returnable].filter(Boolean).join(' · ')))]
  const lines=[items.length?'查到 '+items.length+' 条物资记录。':'当前权限内没有找到相符的物资。']
  for(const rows of Object.values(Object.groupBy(alloc,x=>x.sku))){
    lines.push(rows[0].name+'（'+rows[0].sku+'）净领用 '+total(rows,'qty')+'，归库待审 '+total(rows,'pending')+'，可退余料合计 '+total(rows,'returnable')+'。')
  }
  return {inventory:{assets,stock,alloc},items,link:'warehouse',reply_to_user:lines.join('\n')}
}

export const queryTools={taskQuery,projectInfo,requestQuery,flow:financialFlow,receivables,customers,inventory,messageQuery,auditQuery,policyQuery:policyDirectory}

// Multiple specialists may return overlapping slices. Rebuild the UI list
// and its totals from the same ledger keys, never add per-call subtotals.
export function mergeLedgers(results){
  const unique=(rows,id)=>[...new Map(rows.map(x=>[id(x),x])).values()]
  for(const key of ['receivables','inventory']){
    const group=results.filter(r=>r[key])
    if(group.length<2)continue
    const rows=field=>group.flatMap(r=>r.inventory[field])
    const first=group[0].fields
    const sameFilter=group.every(r=>['unbilled_only','overdue_only','include_pending_tail'].every(k=>!!r.fields[k]===!!first[k])&&!r.fields.bill_id)
    const merged=key==='receivables'?
      receivableResult(unique(group.flatMap(r=>r.receivables),b=>[b.project_id,b.bill_id].join('/')),sameFilter?first:{combined:true}):
      inventoryResult({
        assets:unique(rows('assets'),x=>x.sn),
        stock:unique(rows('stock'),x=>x.sku),
        alloc:unique(rows('alloc'),x=>[x.project_id,x.sku,x.holder_id].join('/'))
      })
    results=results.filter(r=>!r[key]||r===group[0]).map(r=>r===group[0]?{...r,...merged}:r)
  }
  return results
}
