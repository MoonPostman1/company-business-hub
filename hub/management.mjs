import {B,H,S,allowed,permit,check,internal,day,cn,yuan,hash} from './core.mjs'
import {inPeriod} from './business-input.mjs'
import {outstanding,periodTotals} from './projects.mjs'

// Posting dates govern cash flows. Open balances and risk indicators are
// current as of the report, and are never backdated to a historical period.
function managementData({scope,u,now},range){
  permit(allowed(u,B,H))
  const today=day(now),projects=scope.projects.filter(p=>p.stage<6)
  const entries=scope.events.filter(e=>inPeriod(e.at,range)&&['回款','报销'].includes(e.type))
  const totals=periodTotals(entries)
  const bills=projects.flatMap(p=>p.plan.map(b=>({p,b,value:outstanding(b)}))).filter(b=>b.value>0)
  const sum=rows=>rows.reduce((n,r)=>n+r.value,0)
  const overdue=bills.filter(({b})=>b.due&&b.due<today).sort((a,b)=>a.b.due.localeCompare(b.b.due))
  const pending=bills.filter(({b})=>!b.due)
  const unpaid=scope.requests.filter(r=>r.kind==='报销'&&r.status==='已通过'&&!r.paid)
  const equipment=scope.assets.filter(a=>a.status==='外借'&&a.due&&a.due<today)
  const open=scope.requests.filter(r=>r.status==='审批中')
  return {today,projects,entries,totals,bills,sum,overdue,pending,unpaid,equipment,open}
}

export function managementTable(ctx,range){
  const {scope}=ctx
  const {today,projects,entries,totals,bills,sum,overdue,pending,unpaid,equipment,open}=managementData(ctx,range)
  const staff=id=>scope.users.find(p=>p.id===id)?.name||'待核实'
  const payouts=unpaid.reduce((n,r)=>n+r.data.amount,0)
  const management=[
    ['净现金流',yuan(totals.net_cashflow)],['当前待收',yuan(sum(bills))],['其中逾期',yuan(sum(overdue))],['报销待打款',yuan(payouts)]
  ]
  const lines=[
    (range?.label||'累计')+' · 实际收支 · 回款 '+yuan(totals.received_amt)+'，已付报销 '+yuan(totals.total_expense)+'，净现金流 '+yuan(totals.net_cashflow)+'。',
    '截至 '+today+' · 待收 '+yuan(sum(bills))+'，其中逾期 '+overdue.length+' 笔 '+yuan(sum(overdue))+'，待验收激活 '+yuan(sum(pending))+'。',
    '当前待办 · 审批中 '+open.length+' 笔，已批待打款 '+unpaid.length+' 笔 '+yuan(payouts)+'，超期设备 '+equipment.length+' 台。',
    '管理建议 · '+(overdue.length?'请'+staff(overdue[0].p.owner)+'优先跟进'+overdue[0].p.name+'的'+overdue[0].b.name+'，核对回款与催收记录。':
      equipment.length?'请仓管核实超期设备归还安排。':unpaid.length?'请财务核实付款安排。':'核对各项目交付与验收安排。')
  ]
  const rows=projects.map(p=>{
    const list=bills.filter(x=>x.p===p)
    const late=sum(list.filter(({b})=>b.due&&b.due<today))
    const events=entries.filter(e=>e.project_id===p.id)
    const period=periodTotals(events)
    return [p.name,staff(p.manager),p.progress+'%',yuan(period.received_amt),internal(p)?'不适用':yuan(sum(list)),late?yuan(late):'无']
  })
  return {management,lines,rows,headers:['项目（未结项）','项目经理','进度','期间回款（元）','当前待收（元）','逾期（元）']}
}

// The company explanation uses the exact same cut-off and posting rules as
// the brief. Re-query records each time, including after a prior file export.
export function managementEvidence(ctx,range){
  const {scope,now}=ctx
  const {entries,totals,bills,sum,overdue,pending,unpaid,equipment,open}=managementData(ctx,range)
  const project=new Map(scope.projects.map(p=>[p.id,p.name]))
  const cash=entries.toSorted((a,b)=>b.at-a.at)
  const lines=[
    '公司管理汇报 · 核对时间 '+cn(now).replace('T',' '),
    (range?.label||'累计')+' 入账 '+cash.length+' 笔。净现金流 = 回款 '+yuan(totals.received_amt)+' − 已付报销 '+yuan(totals.total_expense)+' = '+yuan(totals.net_cashflow)+'。耗材领退和维修审批不计银行收付。',
    '当前待收 '+yuan(sum(bills))+'，按每期应收扣除实收及已批减免。逾期 '+yuan(sum(overdue))+'，待验收激活 '+yuan(sum(pending))+'。'
  ]
  const rows=[]
  const add=(label,note,id)=>rows.push({label,note,id})
  const late=new Set(overdue)
  for(const {p,b,value} of [...overdue,...bills.filter(v=>!late.has(v))].slice(0,20)){
    const tag=!b.due?'待验收激活':b.due<day(now)?'已逾期':'未逾期'
    add(p.name+' · '+b.name+' · '+b.id,yuan(value)+' · '+tag+(b.due?' · '+b.due+' 到期':''),p.id)
  }
  for(const e of cash.slice(0,20))add(day(e.at)+' · '+e.type+' · '+e.id,
    (e.project_id?project.get(e.project_id)||'项目台账':'公司公共费用')+' · '+yuan(e.amount),e.id)
  if(cash.length>20||bills.length>20)lines.push('现金流水和应收节点各显示最多 20 条，合计覆盖全部匹配记录。')
  lines.push('当前在审 '+open.length+' 笔，已通过待打款 '+unpaid.length+' 笔 '+yuan(unpaid.reduce((n,r)=>n+r.data.amount,0))+'，外借超期 '+equipment.length+' 台。')
  if(equipment.length)lines.push('超期设备 · '+equipment.slice(0,20).map(a=>a.sn).join('、'))
  const request_ids=[...unpaid,...open].slice(0,20).map(r=>r.id)
  return {source:{at:cn(now),name:'管理汇报依据',rows,request_ids},
    reply_to_user:[...lines,...rows.map(r=>r.label+' · '+r.note)].join('\n'),link:'finance'}
}

// Private comparison points contain only stable keys and numerical,
// role-filtered measures. Never retain another user's reports or free text.
const labels={progress:'进度',status:'阶段',assets:'关联设备',requests:'可见在审单据',received:'实收',outstanding:'待收',overdue:'逾期',cost:'成本',gross:'毛利',tasks:'未完成协作任务',reports:'现场汇报',followups:'催收记录'}
const formatted=(key,n)=>key==='status'?n:key==='progress'?n+'%':['received','outstanding','overdue','cost','gross'].includes(key)?yuan(n):String(n)
export function snapshot(scope,u,now,project_id){
  const today=day(now)
  const values=scope.projects.filter(p=>!project_id||p.id===project_id).map(p=>{
    const row={status:p.status,progress:p.progress,assets:scope.assets.filter(a=>a.project_id===p.id).length,
      requests:scope.requests.filter(r=>r.data?.project_id===p.id&&r.status==='审批中').length,
      tasks:scope.assignments.filter(t=>t.project_id===p.id&&!t.finished).length,
      reports:scope.progress.filter(r=>r.project_id===p.id).length}
    if(p.plan&&!internal(p)&&(allowed(u,B,H)||allowed(u,S)&&p.owner===u.id)){
      row.received=p.plan.reduce((n,b)=>n+b.received,0)
      row.outstanding=p.plan.reduce((n,b)=>n+outstanding(b),0)
      row.overdue=p.plan.filter(b=>b.due&&b.due<today).reduce((n,b)=>n+outstanding(b),0)
      row.followups=p.plan.reduce((n,b)=>n+(b.followups?.length||0),0)
    }
    if(allowed(u,B,H)&&p.flow){
      row.cost=p.flow.cost
      if(p.flow.gross!=null)row.gross=p.flow.gross
    }
    return [p.id,row]
  })
  const grants=scope.organization?.delegations.filter(a=>a.active&&[a.agent,a.principal].includes(u.id)).map(a=>a.id).sort()
  return {at:now,access:hash(JSON.stringify([u.id,u.roles,u.dept,u.accessRevision,grants])),values}
}
export async function changes(d,ctx){
  const {u,scope,now}=ctx,id=d.project_id
  const name=id?scope.projects.find(p=>p.id===id)?.name:'全部可见项目'
  check(name,'未找到可见的项目。')
  const point=snapshot(scope,u,now,id)
  const last=ctx.temporary?null:await ctx.readCheckpoint?.(id||'*')
  const valid=last?.access===point.access
  const previous=new Map(valid?last.values:[])
  const rows=[]
  for(const [key,after] of point.values){
    const project=scope.projects.find(p=>p.id===key)
    const before=previous.get(key)
    if(!before&&valid)rows.push({project_id:key,name:project.name,label:'新增可见项目',after:after.status})
    if(!before)continue
    for(const k of Object.keys(after)){
      if(before[k]==null||before[k]===after[k])continue
      rows.push({project_id:key,name:project.name,label:labels[k],before:formatted(k,before[k]),after:formatted(k,after[k])})
    }
  }
  const lead=ctx.temporary?'临时对话不读取或保存变化基准，请在普通对话中查询。':
    !valid?'首次查看此范围，已建立个人对比基准。下次查询时会列出变化。':
    '从 '+cn(last.at).replace('T',' ')+' 到现在，'+(rows.length?'有 '+rows.length+' 项变化。':'可比指标暂无变化。')
  const describe=x=>x.label+' '+(x.before!=null?x.before+' → ':'')+x.after
  return {changes:{scope:name,from:valid?cn(last.at):undefined,to:cn(now),rows,total:rows.length},
    reply_to_user:[name+' · '+lead,...rows.slice(0,20).map(x=>x.name+' · '+describe(x)),...rows.length>20?['下方可查看各项变化。']:[]].join('\n'),
    link:'projects',itemAction:'project',items:rows.map(x=>({id:x.project_id,name:x.name,text:describe(x)}))}
}
