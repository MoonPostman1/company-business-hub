import {B,H,S,I,P,W,allowed,permit,check,cn,day,lookup,yuan,nextDay,working,active,notify,internal} from './core.mjs'
import {interval,inPeriod,periodFor} from './business-input.mjs'
import {billed,outstanding,busyDays} from './projects.mjs'
import {periodTotals,queryTools} from './agent-queries.mjs'
import {reportData,reportRequest} from './work-reports.mjs'
import {formatFor} from './preferences.mjs'

// One definition for the planner, UI, local fallback and execution guard.
// Data below is projected by view() before lookup. No raw staff or sales ledger.
export const insights={
  comparePeriods:['周期对比分析',[B,H],'finance','这个月和上个月回款对比'],
  billingReconcile:['收款开票核对',[B,H,S],'finance','哪些项目已收款但未开票？'],
  businessHealth:['经营情况分析',[B,H],'home','公司整体经营情况怎么样？'],
  riskScan:['风险扫描',[],'home','有哪些异常事项需要关注？'],
  projectTimeline:['项目历程',[],'projects','查看项目时间线'],
  customerOpportunity:['客户跟进优先级',[B,S],'crm','哪些客户最值得优先跟进？'],
  employeeWorkload:['人员排期与空档',[B,H,P],'projects','下周哪些实施人员有空？'],
  conflictCheck:['排期冲突核对',[B,H,P],'projects','检查下周实施人员的排期冲突'],
  reminderHistory:['我发出的催办',[],'messages','查看我发出的催办记录'],
  inventoryAlert:['库存与归还预警',[],'warehouse','哪些耗材不足，哪些设备借用超期？'],
  findMyWork:['未完成任务',[],'home','查看未完成任务'],
  priorityWork:['工作优先级',[],'home','今天最应该处理哪三件事？'],
  reportBuilder:['定制汇报',[],'home','整理一份项目进度汇报'],
  reminderDraft:['准备站内催办',[B,H,W,P],'messages','准备设备归还催办消息']
}
export const canInspect=(u,a)=>Object.hasOwn(insights,a)&&(!insights[a][1].length||allowed(u,...insights[a][1]))
const sum=(rows,key)=>rows.reduce((n,r)=>n+(r[key]||0),0)
const name=(scope,id)=>scope.users.find(x=>x.id===id&&!x.disabled)?.name||'待核实'
const cash=(n,p)=>p?.unit==='万元'?(n/1e6).toLocaleString('zh-CN',{maximumFractionDigits:6})+' 万元':yuan(n)
const item=(name,text,id)=>({name,text,id})
const diffDays=(a,b)=>Math.round((Date.parse(b)-Date.parse(a))/86400000)
const currentMonth=today=>({month:today.slice(0,7)})
const projectMatch=(p,d)=>!d.project_id&&!d.project_ids?.length||p.id===d.project_id||d.project_ids?.includes(p.id)
const owned=(scope,u,d)=>scope.projects.filter(p=>projectMatch(p,d)&&(allowed(u,B,H)||p.owner===u.id)&&!internal(p))
const rangeFor=(d,ctx)=>interval(d)||interval(periodFor(ctx.q,day(ctx.now)))

function comparison(d,ctx){
  const {scope,now,q,preferences}=ctx,today=day(now)
  const explicit=Array.from(q.matchAll(/(?:(20\d\d)年)?(\d{1,2})月/g),m=>({month:(m[1]||today.slice(0,4))+'-'+m[2].padStart(2,'0')}))
  const current=explicit.length===2?interval(explicit[0]):interval(d)||interval(periodFor(q.split(/对比|相比|比上|比去|和|与/)[0],today))||
    interval(periodFor(/季度/.test(q)?'本季度':/周/.test(q)?'本周':/年/.test(q)?'今年':'本月',today))
  let prior=explicit.length===2?interval(explicit[1]):d.previous_from&&d.previous_to?interval({from:d.previous_from,to:d.previous_to}):null
  const base=current.from
  if(!prior){
    if(/同比|去年同期/.test(q)){
      const back=date=>{
        const ym=(+date.slice(0,4)-1)+date.slice(4,7)
        return date.endsWith('02-29')?ym+'-28':ym+date.slice(7)
      }
      prior=interval({from:back(current.from),to:back(current.to)})
    }else if(current.label.length===7)prior=interval({month:nextDay(base,-1).slice(0,7)})
    else if(current.label.length===4)prior=interval({year:String(+current.label-1)})
    else if(/季度/.test(q))prior=interval(periodFor('上季度',base))
    else prior=interval({from:nextDay(base,-diffDays(base,current.to)-1),to:nextDay(base,-1)})
  }
  const stats=range=>({...range,...periodTotals(scope.events.filter(e=>inPeriod(e.at,range)&&
    (!d.project_id&&!d.project_ids?.length||projectMatch({id:e.project_id},d))))})
  const a=stats(current),b=stats(prior)
  const items=[],changes={}
  for(const [field,label] of [['received_amt','回款'],['total_expense','现金支出'],['net_cashflow','净现金流']]){
    const delta=a[field]-b[field],pct=b[field]>0?Number((delta/b[field]*100).toFixed(2)):null
    changes[field]={delta,pct}
    items.push(item(label,cash(a[field],preferences)+'，对比期 '+cash(b[field],preferences)+'，'+
      (delta?(delta>0?'增加 ':'减少 ')+cash(Math.abs(delta),preferences):'持平')+
      (pct==null?'（对比基数非正，不计算百分比）':'（'+(pct>0?'+':'')+pct+'%）')))
  }
  return {comparison:{current:a,previous:b,changes},items,link:'finance',
    reply_to_user:[a.label+' 对比 '+b.label+'，按实际入账时间统计。',...items.map(x=>x.name+' '+x.text)].join('\n')}
}

export function billingRows(scope,u,d,range){
  const rows=[]
  for(const p of owned(scope,u,d))for(const b of p.plan||[]){
    const issued=billed(b),remaining=Math.max(0,b.received-issued)
    if(range){
      const events=scope.events.filter(e=>e.project_id===p.id&&e.ref===b.id&&e.type==='回款')
      // A payment date is known to sales only for fully settled periods.
      if(!events.some(e=>inPeriod(e.at,range))&&(events.length||!b.cleared||!inPeriod(b.cleared,range)))continue
    }
    if(d.status==='已开未收'?issued<=b.received:d.status!=='全部'&&remaining<=0)continue
    rows.push({project_id:p.id,project:p.name,bill_id:b.id,period:b.name,owner:name(scope,p.owner),
      received:b.received,issued,unbilled:remaining,invoiced_unpaid:Math.max(0,issued-b.received),
      state:!issued?'尚未开票':issued<b.amount?'部分开票':'已开票'})
  }
  return rows
}
function reconcile(d,ctx){
  const range=rangeFor(d,ctx)
  const rows=billingRows(ctx.scope,ctx.u,d,range)
  const gap=sum(rows,'unbilled'),ahead=sum(rows,'invoiced_unpaid')
  return {billing:{rows,unbilled:gap,invoiced_unpaid:ahead},link:'finance',itemAction:'project',
    reply_to_user:(range?range.label+' 发生回款的期次，金额按当前累计核对。':'按当前每个收款节点核对。')+
      '符合条件 '+rows.length+' 笔，已收未开 '+yuan(gap)+'，已开未收 '+yuan(ahead)+'。'+
      (range&&!allowed(ctx.u,B,H)?'销售视图只按可见的结清日筛选。':''),
    items:rows.map(x=>item(x.project+' · '+x.period,x.owner+' · 已收 '+yuan(x.received)+' · 已开 '+yuan(x.issued)+' · '+x.state,x.project_id))}
}

export function inventoryWarnings(scope,today,d={}){
  const rows=[]
  if(!d.project_id&&!d.project_ids?.length)for(const m of scope.stock){
    const available=m.qty-m.reserved
    const threshold=d.min_stock??m.min_stock
    if(available<=0||threshold!=null&&available<Number(threshold))rows.push({kind:'库存不足',code:m.id,name:m.name,available,threshold,
      detail:'可用 '+available+(threshold==null?'，已无可领库存':'，低于安全库存 '+threshold)})
  }
  for(const a of scope.assets){
    if(!projectMatch({id:a.project_id},d))continue
    const p=scope.projects.find(x=>x.id===a.project_id)
    const overdue=a.due&&a.due<today
    if(a.status==='外借'&&(overdue||p?.stage>=5))rows.push({kind:overdue?'借用超期':'验收后待归还',code:a.sn,name:a.name,project_id:p?.id,holder:name(scope,a.holder),
      detail:name(scope,a.holder)+(overdue?' · 计划归还日 '+a.due:' · 项目已验收或关闭，请核对归还安排')})
    if(['待质检','维修中','待赔偿核销'].includes(a.status))rows.push({kind:a.status,code:a.sn,name:a.name,project_id:p?.id,detail:'请核对仓库处理进度'})
  }
  return rows
}
function alertInventory(d,{scope,now}){
  if(d.min_stock!=null)check(/^\d{1,8}$/.test(d.min_stock),'请使用非负的库存预警数量。')
  const alerts=inventoryWarnings(scope,day(now),d).filter(a=>!d.overdue_only||a.kind==='借用超期')
  return {alerts,items:alerts.map(a=>item(a.kind+' · '+a.name,a.code+' · '+a.detail)),link:'warehouse',
    reply_to_user:'可见物资有 '+alerts.length+' 项需要关注。未设安全库存时仅提示可用量为零或不足，未登记归还日的设备不推断超期。'}
}

export function projectWarnings(scope,u,p,today){
  const issues=[]
  if(p.stage>=6)return issues
  const report=(kind,detail,person,priority)=>issues.push({project_id:p.id,project:p.name,kind,detail,owner:name(scope,person),priority})
  if(p.end&&p.end<today&&active(p))report('项目延期','计划完成 '+p.end+'，目前 '+p.progress+'%',p.manager,2)
  const costs=p.flow?.cost??(p.costs?Object.values(p.costs).reduce((a,b)=>a+b,0):undefined)
  if(p.budget!=null&&costs!=null&&costs>p.budget)report('预算超支','超过核定预算 '+yuan(costs-p.budget),p.manager,1)
  for(const b of p.plan||[]){
    const due=outstanding(b)
    if(!b.due||!due)continue
    if(b.due<today)report('回款逾期',b.name+' '+yuan(due)+'，逾期 '+diffDays(b.due,today)+' 天',p.owner,1)
    else if(b.due<=nextDay(today,3))report('即将到期',b.name+' '+yuan(due)+'，到期日 '+b.due,p.owner,4)
  }
  if(allowed(u,B,H,S))for(const b of billingRows(scope,u,{project_id:p.id}))
    report('已收未开',b.period+' 尚有 '+yuan(b.unbilled)+' 未开票',p.owner,7)
  return issues
}

export function rankedWork(scope,u,now,d={}){
  const today=day(now)
  const issues=scope.projects.filter(p=>projectMatch(p,d)).flatMap(p=>projectWarnings(scope,u,p,today))
  for(const row of inventoryWarnings(scope,today,d)){
    const p=scope.projects.find(p=>p.id===row.project_id)
    issues.push({kind:row.kind,project_id:p?.id,project:p?.name,detail:row.name+' · '+row.detail,owner:row.holder||'仓管',
      priority:['借用超期','库存不足'].includes(row.kind)?2:5})
  }
  for(const r of scope.requests){
    if(!projectMatch({id:r.data.project_id},d))continue
    const project=scope.projects.find(p=>p.id===r.data.project_id)
    const pending=r.canReview,unpaid=allowed(u,H,B)&&r.kind==='报销'&&r.status==='已通过'&&!r.paid
    if(!pending&&!unpaid)continue
    issues.push({kind:pending?'待我审批':'待打款',request_id:r.id,project_id:project?.id,project:project?.name,
      detail:name(scope,r.by)+' · '+r.kind+' · '+day(r.at),owner:pending?u.name:'人事财务',priority:pending?3:4})
  }
  for(const task of scope.assignments||[]){
    if(task.finished||!projectMatch({id:task.project_id},d))continue
    if(!task.pending&&!task.overdue&&!task.due_today)continue
    const kind=task.change?task.change.type+'待审批':task.status==='待核验'?'任务待核验':task.overdue?'任务逾期':
      task.status==='阻塞'?'任务阻塞':task.status==='待接收'?'任务待接收':task.due_today?'任务今日到期':'任务待跟进'
    issues.push({kind,task_id:task.id,project_id:task.project_id,project:task.project,
      detail:task.title+' · 截止 '+task.due.replace('T',' '),owner:task.assignee_name,priority:task.overdue?0:task.pending?1:3})
  }
  for(const c of scope.customers){
    if(c.owner!==u.id||!c.next_contact||c.next_contact>today)continue
    if((d.project_id||d.project_ids)&&!scope.projects.some(p=>p.customer_id===c.id&&projectMatch(p,d)))continue
    issues.push({kind:'客户跟进到期',customer_id:c.id,detail:c.company+' · '+c.name+' · 约定 '+c.next_contact,
      owner:u.name,priority:c.next_contact<today?1:2})
  }
  return issues.sort((a,b)=>a.priority-b.priority)
}
function scan(d,ctx,focus=false){
  const {scope,u,now}=ctx
  const ranked=rankedWork(scope,u,now,d)
  if(focus)for(const task of ctx.work||[])ranked.push({kind:task.stage,detail:task.label,owner:u.name,priority:8})
  const limit=Number(d.limit??(focus?3:30))
  check(Number.isInteger(limit)&&limit>=1&&limit<=50,'请指定 1 至 50 项。')
  const shown=ranked.slice(0,limit)
  const list=shown.map(v=>[v.kind,v.project,v.detail,v.owner&&'责任人 '+v.owner].filter(Boolean).join(' · '))
  // A follow-up such as “前三个有问题的项目” must follow the visible risk
  // ranking, not the creation order of projects in the ledger.
  const index=new Map(scope.projects.map(({id,name})=>[id,{id,name}]))
  const riskProjects=[...new Set(ranked.map(v=>v.project_id))].map(id=>index.get(id)).filter(Boolean)
  const lead=focus?'今日优先处理':'权限内需要关注'
  return {risks:shown,riskProjects,link:'home',items:shown.map((v,i)=>({...item(v.kind,v.detail,v.task_id||v.request_id||v.project_id||v.customer_id),
    itemAction:v.task_id?'assignment':v.request_id?'request':v.project_id?'project':v.customer_id?'customer':null})),
    reply_to_user:[lead+' '+shown.length+' 项'+(shown.length<ranked.length?'（共 '+ranked.length+' 项）':'')+'。',
      ...list.map((s,i)=>(i+1)+'. '+s),focus&&shown.length?'按逾期、履约风险、待审与付款紧迫程度排序。':''].filter(Boolean).join('\n')}
}
function health(d,ctx){
  const {scope,now,preferences:p}=ctx
  // Remember the effective filter. Subsequent files must use the same period
  // even when the user did not repeat a saved preference.
  if(!interval(d))Object.assign(d,periodFor(ctx.q,day(now)))
  if(!interval(d)&&p?.period&&!/累计|全部期间|不限时间|所有时间/.test(ctx.q))Object.assign(d,periodFor(p.period,day(now)))
  const range=interval(d)
  const {flow:f}=queryTools.flow({...d,all_projects:true,...range?{from:range.from,to:range.to}:{}},ctx)
  const issues=scan({...d,limit:5},ctx)
  const totals=(range?range.label:'累计')+' · 回款 '+cash(f.received_amt,p)+'，现金支出 '+cash(f.total_expense,p)+'，净现金流 '+cash(f.net_cashflow,p)+'。'
  const list=scope.projects.filter(x=>projectMatch(x,d))
  const project='当前项目 '+list.length+' 个，其中实施中 '+list.filter(x=>x.stage===3).length+' 个。'
  const first=issues.risks[0]
  const advice=first?'建议先请'+first.owner+'核对'+(first.project||'')+'的'+first.kind+'。':'未发现需要优先处理的异常。'
  return {...issues,health:{totals:f,projectCount:list.length},suggestedReport:'按刚才的范围生成经营汇报',
    reply_to_user:[...p?.order==='风险优先'?[issues.reply_to_user,totals,project]:[project,totals,issues.reply_to_user],advice].join('\n')}
}
function timeline(d,{scope,now,u}){
  const p=lookup(scope.projects,d.project_id,'项目'),range=interval(d),rows=[]
  const log=(at,kind,by,detail='')=>{
    if(!at||!inPeriod(at,range))return
    rows.push({at:typeof at==='number'?cn(at):at,kind,by:by?name(scope,by):undefined,detail})
  }
  for(const r of scope.requests.filter(r=>r.data.project_id===p.id)){
    log(r.at,r.kind+'申请',r.by,r.id)
    for(const h of r.history)log(h.at,r.kind+' · '+h.result,h.by,h.note)
  }
  for(const r of scope.progress.filter(r=>r.project_id===p.id))log(r.at,'现场汇报',r.by,r.percent+'% · '+r.note)
  if(p.start)log(p.start,'计划开工',p.manager)
  if(p.end)log(p.end,'计划完工',p.manager)
  if(p.accepted)log(p.accepted,'项目验收')
  if(allowed(u,B,H))for(const e of scope.events.filter(e=>e.project_id===p.id))log(e.at,e.type,e.by,yuan(e.amount))
  for(const b of p.plan||[]){
    for(const x of b.followups||[])log(x.at,b.name+'催收',x.by,x.note)
    for(const x of b.invoices||[])log(x.at,b.name+'开票',x.by,yuan(x.amount))
  }
  rows.sort((a,b)=>a.at.localeCompare(b.at))
  return {timeline:rows,project_id:p.id,link:'projects',items:rows.map(r=>item(r.at+' · '+r.kind,[r.by,r.detail].filter(Boolean).join(' · '))),
    reply_to_user:p.name+' · 截至 '+day(now)+'，当前进度 '+p.progress+'%。'+(range?range.label:'')+' 可见 '+rows.length+' 条记录及计划。'}
}
function opportunities(d,{scope,u,now}){
  const today=day(now)
  const rows=scope.customers.filter(c=>(allowed(u,B)||c.owner===u.id)&&(!d.customer_id||c.id===d.customer_id))
    .map(c=>{
      const projects=scope.projects.filter(p=>p.customer_id===c.id)
      const overdue=projects.reduce((v,p)=>v+sum((p.plan||[]).filter(b=>b.due&&b.due<today).map(b=>({amount:outstanding(b)})),'amount'),0)
      const next=c.next_contact,stage=c.opportunity_stage
      const why=[overdue&&'有逾期应收 '+yuan(overdue),next&&next<=today&&'约定跟进日已到',stage&&'商机阶段 '+stage,
        next&&'下次联系 '+next].filter(Boolean).join(' · ')||'尚未登记商机阶段或下次跟进时间'
      return {id:c.id,name:c.name,company:c.company,stage,next,owner:name(scope,c.owner),why,overdue,
        priority:overdue?1:next&&next<=today?2:next?3:4}
    }).sort((a,b)=>a.priority-b.priority||(a.next||'').localeCompare(b.next||''))
  return {opportunities:rows,link:'crm',itemAction:'customer',items:rows.map(r=>item(r.company+' · '+r.name,r.why,r.id)),
    reply_to_user:'按逾期应收、约定联系日期排序，不预测成交概率。'+(rows[0]?.priority<4?'建议先联系 '+rows[0].company+'，'+rows[0].why+'。':'未找到有明确优先依据的客户。')}
}

export function workload(d,ctx){
  const {scope,u,now}=ctx
  permit(canInspect(u,'employeeWorkload'))
  const range=rangeFor(d,ctx)||interval(periodFor('本周',day(now)))
  check(diffDays(range.from,range.to)<=92,'人员负荷一次最多查询 93 天。')
  const days=[]
  for(let at=range.from;at<=range.to;at=nextDay(at,1))if(working(at,scope.config))days.push(at)
  const people=scope.users.filter(v=>!v.disabled&&allowed(v,I)&&(!d.employee_id||v.id===d.employee_id))
  const candidates=[],busy=[]
  for(const user of people){
    const assignments=scope.projects.filter(p=>p.id!==d.project_id&&active(p)&&p.members.includes(user.id)&&p.start&&p.end&&
      days.some(day=>day>=p.start&&day<=p.end))
    const leave=new Set(scope.requests.filter(r=>r.by===user.id&&r.kind==='请假'&&r.status==='已通过')
      .flatMap(r=>r.data.segments?.map(x=>x.date)||[]).filter(x=>days.includes(x)))
    const conflict=busyDays(ctx.s||scope,user.id,d.project_id,days)
    const row={id:user.id,name:user.name,occupied:conflict.length,available:days.length-conflict.length,
      projects:assignments.map(p=>p.name),leave_days:leave.size,conflict_days:conflict}
    if(!conflict.length&&days.length)candidates.push(row)
    else busy.push(row)
  }
  const info=x=>item(x.name,[x.available+' 个工作日无冲突',...x.projects,x.leave_days?'可见请假 '+x.leave_days+' 天':''].filter(Boolean).join(' · '))
  return {workload:{...range,days,candidates,busy,project_id:d.project_id},items:[...candidates,...busy].map(info),link:'projects',
    reply_to_user:range.label+' · '+days.length+' 个工作日。'+(candidates.length?'未发现排期冲突的实施人员有 '+candidates.map(x=>x.name).join('、')+'。':'未找到全程无冲突的人员。')+
      '核对工作日排期和已批请假，受限事项仅提示占用'+(d.project_id?'，不重复计算本项目':'')+'，安排时会复核实际冲突。'}
}
function conflictCheck(d,ctx){
  const result=workload(d,ctx)
  const {busy,days}=result.workload
  const lines=busy.map(v=>v.name+' · '+v.conflict_days.join('、')+' 已占用')
  result.reply_to_user=days.length?[result.reply_to_user,...lines].join('\n'):'所选时段没有工作日，请另选日期核对。'
  return result
}
export function reminders(scope,u,now,d){
  permit(canInspect(u,'reminderDraft'))
  const rows=[]
  const push=(type,id,to,title,text,pid)=>{
    const receiver=scope.users.find(x=>x.id===to&&!x.disabled)
    if(!receiver||to===u.id)return
    rows.push({type,id,recipient:receiver.name,to,project_id:pid,title,text:receiver.name+'你好，'+text})
  }
  if(d.type==='设备'){
    for(const a of scope.assets){
      if(a.status!=='外借'||!projectMatch({id:a.project_id},d))continue
      if(d.overdue_only&&(!a.due||a.due>=day(now)))continue
      if(d.holder&&a.holder!==d.holder||d.asset_sn&&a.sn!==d.asset_sn||d.asset_sns&&!d.asset_sns.includes(a.sn))continue
      const p=scope.projects.find(p=>p.id===a.project_id)
      if(!allowed(u,B,H,W)&&p?.manager!==u.id)continue
      push('设备',a.sn,a.holder,'请核对设备归还安排',a.name+'（'+a.sn+'）仍在借用。'+(a.due?'计划归还日 '+a.due+'。':'')+'请核对使用情况，使用结束后及时归库。',a.project_id)
    }
  }else{
    permit(allowed(u,B,H))
    const {receivables}=queryTools.receivables({...d,overdue_only:true},{scope,u,now})
    for(const b of receivables){
      const p=lookup(scope.projects,b.project_id)
      if(d.holder&&p.owner!==d.holder)continue
      const recent=b.followups.some(f=>f.at.slice(0,10)>=nextDay(day(now),-6))
      if(d.unfollowed_only&&recent)continue
      push('回款',b.bill_id,p.owner,'请跟进逾期回款',p.name+'的'+b.name+'已过到期日 '+b.due+'，待收 '+yuan(b.outstanding)+'。请核实预计到账日并更新催收记录。',p.id)
    }
  }
  return rows
}
// The client selects a source object, never the recipient or message body.
// Recreate the same preview at confirm time, including the "not followed" filter.
export function prepareReminder(s,u,scope,d,now,id){
  const filter={type:d.type,unfollowed_only:d.unfollowed_only===true,overdue_only:d.overdue_only===true,
    holder:d.holder,project_id:d.project_id}
  check(['回款','设备'].includes(d.type),'请指定催办事项。')
  const row=reminders(scope,u,now,filter).find(r=>r.id===d.source)
  check(row,'催办对象或业务状态已更新，请重新核对。',409)
  const dedup='remind-'+day(now)+'-'+row.type+'-'+row.id+'-'+row.to
  check(!s.messages.some(x=>x.id===dedup),'今天已向该负责人发过此项催办。',409)
  const bill=scope.projects.find(p=>p.id===row.project_id)?.plan?.find(b=>b.id===row.id)
  notify(s,[row.to],'催办',row.title,row.text,now,dedup,{reminder:{sender:u.id,source:row.id,type:row.type,
    project_id:row.project_id,received:bill?.received,followed:bill?.followups?.length||0}})
  return {title:'站内催办 · '+row.recipient,data:{...filter,source:row.id,recipient:row.recipient,target_user_id:row.to,project_id:row.project_id,note:row.text},
    action:'reminder',operator:u.name,request_id:id}
}

function reminderHistory(d,ctx){
  const {scope,u}=ctx,range=rangeFor(d,ctx)
  const rows=[]
  for(const v of scope.sentReminders){
    if(!inPeriod(v.at,range)||!projectMatch({id:v.project_id},d)||d.type&&v.type!==d.type||d.holder&&v.to!==d.holder)continue
    const project=scope.projects.find(p=>p.id===v.project_id)
    let subject=v.source,status='暂无后续记录'
    if(v.type==='设备'){
      const asset=scope.assets.find(a=>a.sn===v.source)
      if(!asset||!allowed(u,B,H,W)&&project?.manager!==u.id)continue
      subject=asset.name+' · '+asset.sn
      if(asset.status!=='外借')status='当前'+asset.status
      else if(asset.holder!==v.to||asset.project_id!==v.project_id)status='借用关系已变更'
    }else if(v.type==='回款'){
      const bill=project?.plan?.find(b=>b.id===v.source)
      if(!bill||!allowed(u,B,H))continue
      subject=project.name+' · '+bill.name
      if(!outstanding(bill))status='该期已结清'
      else if(bill.received>v.received)status='有新增回款'
      else if(bill.followups?.length>v.followed)status='有新增催收记录'
    }else if(v.type==='任务'){
      const task=scope.assignments?.find(t=>t.id===v.source)
      if(!task)continue
      subject=task.title
      const events=task.history.slice(v.followed).filter(event=>event.by===v.to)
      if(events.some(e=>['反馈','阻塞','提交核验'].includes(e.operation)))status='已有反馈 · '+task.status
      else if(task.assignee!==v.to||task.status==='已取消')status='任务已变更'
      else if(events.length)status=task.status+'，'+(task.no_feedback?'尚未反馈':'暂无新反馈')
    }else continue
    if(d.pending_only&&!/暂无后续记录|尚未反馈|暂无新反馈/.test(status))continue
    rows.push({type:v.type,at:cn(v.at),recipient:name(scope,v.to),source:v.source,subject,status})
  }
  const items=rows.map(x=>item(x.subject,x.at+' · '+x.recipient+' · '+x.status))
  return {reminderHistory:rows,items,link:'messages',
    reply_to_user:'我发出的站内催办共 '+rows.length+' 条。'+(rows.length?'根据后续业务记录跟踪，无法判断对方是否已读。':'仅统计有发送记录的催办。')}
}
function reminderResult(d,ctx){
  const rows=reminders(ctx.scope,ctx.u,ctx.now,d)
  return {reminders:rows.map(({to,...r})=>({...r,holder:to,overdue_only:!!d.overdue_only,unfollowed_only:!!d.unfollowed_only})),link:'messages',
    reply_to_user:rows.length?'准备了 '+rows.length+' 条站内催办草稿，尚未发送。请逐条核对并确认。':'当前没有符合条件的可催办对象。'}
}
function unfinished(d,ctx){
  const range=rangeFor(d,ctx)
  const tasks=(ctx.work||[]).filter(x=>inPeriod(x.at,range)&&(!d.kind||x.action===d.kind))
  return {tasks,reply_to_user:(range?range.label+' · ':'')+'当前有 '+tasks.length+' 项未完成工作。'+(tasks.length?'点选任务，重新核对后继续。':'')}
}
export function buildReport(d,ctx){
  const {q,scope,u,now,preferences:p}=ctx
  const prior=ctx.context?.memory
  const again=/刚才|刚刚|上述|上面|之前|这份|这些|这个|查的|前面/.test(q)
  const topic={flow:'经营',businessHealth:'经营',receivables:'应收',projectInfo:prior?.fields?.category==='assets'?'物资':'项目',risks:'项目',inventory:'物资',projectTimeline:'项目'}[prior?.action]
  if(again&&prior&&!topic&&!d.topic&&!/回款|应收|逾期/.test(q))return {reply_to_user:'请指定汇报主题，可选项目进度、经营收支、应收或物资。',missing_slots:['report']}
  const options=again&&prior?{...prior.fields}:{}
  if(d.project_id)delete options.project_ids
  if(d.project_ids)delete options.project_id
  const range=periodFor(q,day(now))
  const relative=/月报|周报|季报/.test(q)
  const when=Object.keys(range).length?range:relative?periodFor(/月报/.test(q)?'本月':/周报/.test(q)?'本周':'本季度',day(now)):
    !again&&p?.period?periodFor(p.period,day(now)):{}
  if(Object.keys(when).length)for(const key of ['month','year','from','to']){delete options[key];delete d[key]}
  const explicit=reportRequest(q)
  const format=/ppt|幻灯片/i.test(q)?'pptx':/excel|xlsx/i.test(q)?'xlsx':/word|docx/i.test(q)?'docx':d.format||formatFor(p)||'pptx'
  const chosen=explicit?.topic||(/逾期|应收|催收/.test(q)?'应收':/经营|公司收支/.test(q)?'经营':d.topic||
    (again&&(options.topic||topic))||(/项目|进度/.test(q)?'项目':allowed(u,B,H)?'经营':'项目'))
  const spec=ctx.goal?.collection?{...d,format}:{...options,...d,...when,topic:chosen,format,overdue_only:/逾期/.test(q)||!!(options.overdue_only||d.overdue_only)}
  if(spec.topic==='项目综合'&&!spec.project_id&&!spec.project_ids?.length)return {reply_to_user:'请指定要汇报的项目。',missing_slots:['project_id'],choices:scope.projects.map(({id,name})=>({id,name}))}
  const {table,download}=reportData(spec,{s:ctx.s,u,scope,now})
  return {download,fields:spec,reply_to_user:table.title+'\n'+table.lines.join('\n')+'\n可下载 '+format.toUpperCase()+' 文件。'}
}
const handlers={comparePeriods:comparison,billingReconcile:reconcile,businessHealth:health,riskScan:scan,projectTimeline:timeline,
  customerOpportunity:opportunities,employeeWorkload:workload,conflictCheck,reminderHistory,inventoryAlert:alertInventory,findMyWork:unfinished,
  priorityWork:(d,ctx)=>scan(d,ctx,true),reportBuilder:buildReport,reminderDraft:reminderResult}
export function inspect(action,d,ctx){
  permit(canInspect(ctx.u,action))
  if(d.project_id)lookup(ctx.scope.projects,d.project_id,'项目')
  if(d.project_ids)for(const id of d.project_ids)lookup(ctx.scope.projects,id,'项目')
  if(action==='billingReconcile'&&!allowed(ctx.u,B,H)&&d.project_id)permit(lookup(ctx.scope.projects,d.project_id).owner===ctx.u.id)
  if(action==='projectTimeline'&&!d.project_id)return {reply_to_user:'请选择要追溯的项目。',missing_slots:['project_id'],
    choices:ctx.scope.projects.map(({id,name})=>({id,name}))}
  return handlers[action](d,ctx)
}

// Explicit requests supplied by the person are constraints on a final
// deliverable. A cloud turn still plans its own calls and sees their results.
export function insightRequest({q,binding,context,now,attachment,selection,expectedAction,s},matches){
  if(attachment||selection||expectedAction)return
  const options=matches.length===1?{project_id:matches[0].id}:matches.length>1?{project_ids:matches.map(p=>p.id)}:
    binding?.project_id?{project_id:binding.project_id}:/该项目|这个项目|它的|这个|刚才那个/.test(q)&&context?.project?{project_id:context.project}:{}
  const make=(action,fields={})=>({action,fields:{...options,...fields}})
  const mentioned=()=>s.users.find(x=>!x.disabled&&(q.includes(x.name)||q.toUpperCase().includes(x.id)))
  if(/催办|催过|催了谁|催的/.test(q)&&/催办记录|催办历史|发出|发过|发了|发给了|催过|催了谁|上次|已发|已催|处理了吗|处理了没|处理情况|反馈了吗|跟进了吗|谁.{0,5}(?:处理|反馈|跟进)|收到没|有.{0,3}结果|催办进度/.test(q))
    return make('reminderHistory',{...periodFor(q,day(now)),.../任务/.test(q)?{type:'任务'}:/设备|归还|归库/.test(q)?{type:'设备'}:/回款|尾款|催收/.test(q)?{type:'回款'}:{},
      ...mentioned()?{holder:q.includes(mentioned().id)?mentioned().id:mentioned().name}:{},
      pending_only:/还没处理|未处理|无反馈|未反馈|没.{0,2}反馈|尚未反馈/.test(q)})
  if(/(?:排期|人员安排|调度).{0,8}冲突|冲突.{0,8}(?:排期|人员)|排期.{0,5}占用/.test(q)){
    const person=mentioned()
    return make('conflictCheck',{...periodFor(q,day(now)),...person?{employee_id:q.includes(person.id)?person.id:person.name}:{}})
  }
  const counts=/多少个?项目|几个项目|项目.{0,6}(?:多少|几个|总数)|哪些项目|哪些.{0,6}项目/.test(q)
  if(counts&&!matches.length&&!/待验收|未验收|未结项|待结项|为什么|风险|申请|提交|审批|费用|报销|在建|延期|回款|导出|汇报|开票|客户|内部项目|设备|预算|阻碍|还没|尚未|利润|毛利|合同额|成本|支出|应收|人数/.test(q)){
    const event=q.match(/验收|结项/)?.[0]
    if(event||/公司|一共|总共|总数/.test(q)&&!/实施中|进行中|签约|待实施|立项|待排期|我参与|我的项目|我负责/.test(q))
      return {action:'projectInfo',fields:{all_projects:true,...event?{event,...periodFor(q,day(now))}:{},
        .../我参与|我负责|我的项目/.test(q)?{mine:true}:{}}}
  }
  if(options.project_id&&/(?:最近|近来|现在|目前|项目)(?:的?情况)?(?:怎么样|如何|咋样|怎样|进展如何|有什么变化)|近况|最近情况/.test(q)&&
      !/制度|流程|费用|报销|请假|考勤|审批|合同|回款|成本|利润|毛利|发票|开票|销售额|信用|客户|设备|库存|催办|汇报|导出|做成|生成|分析|跟进|PPT|Excel|Word/i.test(q))
    return make('projectInfo',{role_overview:true})
  if(/未完成.{0,3}(?:任务|工作|事情)|待继续|做到一半|未办完|没办完|未完结任务|我的草稿/.test(q))
    return make('findMyWork',periodFor(q,day(now)))
  if(/最应该处理|工作优先级|优先做什么|优先处理哪|今天先处理|最重要的.{0,5}事/.test(q))return make('priorityWork')
  if(/(?:催办|提醒.{0,8}(?:归还|还设备|跟进|负责人)|催一下|催他们|催一催)/.test(q)&&!/制度|怎么|不要|不用|先别|谁催|审批|消息中心|查询通知/.test(q)){
    const memo=context?.memory
    const previous=memo?.action==='inventoryAlert'&&/这些|那几|他们|上述|以上|刚才|上面|催一下|催一催/.test(q)
    const type=/设备|归还|归库|物资|EQ-|测距仪|示波器/i.test(q)||previous?'设备':'回款'
    const person=mentioned()
    const specified=q.match(/(?:只给|仅给|给|提醒)([\u4e00-\u9fa5]{2,4}?)(?:发(?:送)?|归还|退还|还设备|名下)/)?.[1]
    const holder=person?(q.includes(person.id)?person.id:person.name):specified&&!/设备|归还|所有|逾期|超期|负责人|他们|大家|项目/.test(specified)?specified:undefined
    return {...make('reminderDraft',{type,...holder?{holder}:{},...previous?{asset_sns:memo.assets||[]}: {},
      overdue_only:type==='设备'&&(/逾期|超期|超时|过期/.test(q)||!!(previous&&memo.fields.overdue_only)),unfollowed_only:/没.{0,3}跟进|无跟进|未跟进|没.{0,2}催收/.test(q)}),
      collection:type==='回款'&&/汇报|报表|报告|整理|逾期项目/.test(q)}
  }
  if(/(?:已经?收款?|收到款|到账|已经?回款|已收未开|已开未收|开票).{0,15}(?:未开|没.{0,3}开|开票|未收|没收|核对|对账)|收款开票核对|发票对账|收款.*开票差额/.test(q)&&!/登记|提交|办理/.test(q))
    return make('billingReconcile',{status:/已开.{0,5}未收/.test(q)?'已开未收':/未开|没.{0,3}开/.test(q)?'已收未开':'全部'})
  if(/同比|环比|同期对比|周期对比|比上个?|比去年|月.{0,5}月.{0,12}(?:比较|对比|差|增长|下降)/.test(q)&&/回款|收支|净现金流|收入|支出|经营/.test(q))
    return make('comparePeriods')
  if(/(?:哪些|谁|人员|实施|项目).{0,15}(?:有空|空档|空闲|负荷|有时间|可以安排)|人员排期冲突/.test(q))
    return make('employeeWorkload',periodFor(q,day(now)))
  if(/商机分析|优先跟进|值得.{0,6}跟进|客户机会|客户跟进优先级/.test(q))return make('customerOpportunity')
  if(/库存预警|耗材不足|库存不足|安全库存|哪些耗材.{0,6}不够|设备.{0,8}(?:超期|逾期)|库存异常/.test(q))return make('inventoryAlert',{overdue_only:/超期|逾期/.test(q)&&!/耗材|库存不足/.test(q),min_stock:q.match(/(?:低于|不足|少于)\s*(\d+)/)?.[1]})
  if(/历程|生命周期|时间线|到现在发生|变更记录|进度变化|历史变化/.test(q)&&!/制度/.test(q))return make('projectTimeline',periodFor(q,day(now)))
  if(/(?:风险扫描|风险清单|异常事项|经营风险|哪些项目.{0,6}(?:风险|延期|超期|超支)|项目延期预警|扫描风险)/.test(q))return make('riskScan')
  if(context?.memory?.action==='requestQuery'&&/导出|Excel/i.test(q))return
  if(/(?:按照?|用|照).{0,6}(?:习惯|偏好|常用|默认).{0,10}(?:报告|汇报|周报|月报|季报)|(?:刚才|刚刚|上面|之前|这些|查的).{0,18}(?:汇报|报表|报告|PPT|Excel|Word)|整理一份项目进度汇报|按刚才的范围|经营(?:分析|收支)?(?:汇报|报告|周报|月报|季报)[。！!？?]*$/.test(q)&&!/不要|不用|不需要|先别|怎么|如何|哪些|在哪|有没有/.test(q))return make('reportBuilder')
  if(/经营(?:情况|状况|怎么样|如何|健康|概况)|公司.{0,8}经营分析/.test(q)&&!/PPT|Excel|Word|下载|导出/i.test(q))return make('businessHealth',periodFor(q,day(now)))
}
