import {day,check,nextDay,permit} from './core.mjs'
import {periodFor} from './business-input.mjs'
import {accessible,isDraft} from './agent-planner.mjs'
import {activeDraft} from './agent-continuity.mjs'
import {toolNames} from './agent-tools.mjs'

// References are ordered IDs and whitelisted filters. Never cache an answer
// as a fact. Dereference against this turn's view, including on a cache hit.
const timeKeys=['month','year','from','to']
const filterKeys=[...timeKeys,'event','role_overview','project_id','project_ids','project_type','all_projects','mine','stage_filter',
  'overdue_only','unbilled_only','include_pending_tail','tail_only','include_entries','entry_type','public_only',
  'columns','scope','kind','status','paid','dept','applicant','employee_id','profile','filter','category','holder','format','topic','review_project','unit','risk_first']
const pick=(row,keys)=>Object.fromEntries(keys.filter(k=>row?.[k]!=null).map(k=>[k,structuredClone(row[k])]))
const byId=(rows=[],id)=>rows.find(x=>x.id===id)
const ids=rows=>[...new Set((rows||[]).map(x=>x.id).filter(Boolean))].slice(0,50)
const projects=new Set(['projectInfo','risks','flow','paymentStatus','receivables','inventory','requestQuery','projectTimeline','riskScan','billingReconcile','createReport','reportBuilder','exportSheet'])
const dated=new Set(['businessHealth','flow','staff','requestQuery','projectInfo','projectTimeline','employeeWorkload','conflictCheck','reminderHistory','createReport','reportBuilder','exportSheet','billingReconcile','comparePeriods'])
const ordinal=/^(?:看|选|看看|就要|打开|那就|还是|查看|选择)?第?([一二两三四五六七八九十\d]{1,2})(?:个|项|条|家|笔|张|位)(?:呢|的详情|的情况)?[？?。！!]*$/
const indexOf=n=>Number(n)||'零一二三四五六七八九十'.indexOf(n?.replace('两','二'))
export function recallContext(response,previous,u,now){
  const {action,fields,missing_slots:missing}=response
  if(!response.permission_passed||isDraft(action)||missing?.length||['help','notice','oa','travel'].includes(action))return previous
  const memo={action,user:u.id,at:now,fields:pick(fields,filterKeys)}
  const pid=response.project?.id||response.diagnosis?.project_id||response.project_id||fields?.project_id
  if(pid)memo.fields.project_id=pid
  if(response.focus==='assets')memo.fields.category='assets'
  if(action==='inventory'){
    const rows=response.inventory
    const ids=[...new Set([...(rows?.assets||[]).map(x=>x.sn),...(rows?.stock||[]).map(x=>x.sku),...(rows?.alloc||[]).map(x=>x.sku)])]
    if(ids.length===1&&fields.query)memo.fields.query=ids[0]
    if(!memo.fields.category&&rows)memo.fields.category=rows.assets.length&&!rows.stock.length&&!rows.alloc.length?'assets':'all'
  }
  if(response.agenda)memo.agenda=ids(response.agenda)
  if(response.assignments)memo.taskIds=ids(response.assignments)
  if(response.alerts)memo.assets=response.alerts.filter(x=>['借用超期','验收后待归还'].includes(x.kind)).map(x=>x.code)
  if(response.matches?.length)memo.customers=ids(response.matches)
  if(response.requests?.length)memo.requests=ids(response.requests)
  if(response.workload?.candidates){
    memo.people=ids(response.workload.candidates)
    memo.workDates=response.workload.days
  }
  const listed=response.projects||response.flow?.projects||response.riskProjects
  if(listed?.length)memo.projects=ids(listed)
  else if(response.receivables?.length)memo.projects=ids(response.receivables.map(b=>({id:b.project_id})))
  if(response.riskProjects)memo.risks=ids(response.riskProjects)
  return memo
}
function projectFields(fields,id){
  const copy={...fields,project_id:id}
  for(const key of ['all_projects','project_ids','public_only','stage_filter','mine','project_type','bill_id'])delete copy[key]
  return copy
}
export function resolveReference(q,ctx,scope,u,now){
  const memo=ctx?.memory
  if(!memo||memo.user!==u.id||!accessible(u,memo.action)||ctx.choices?.length)return
  const {action,fields}=memo
  if(/^(?:查看|显示|看|列出)全部[。！!？?]*$/.test(q)){
    if(action==='projectInfo')return {action,fields:{all_projects:true}}
    if(action==='customers')return {action,fields:{list_all:true}}
    if(action==='inventory')return {action,fields:{category:fields.category||'all'}}
  }
  if(action==='requestQuery'&&fields.kind==='报销'&&/导出|整理成.*Excel/i.test(q)&&/刚才|刚刚|这几|上面|以上/.test(q)){
    return {action:'exportSheet',fields:{...fields,kind:'expenses'}}
  }
  if(['employeeWorkload','conflictCheck'].includes(action)&&/^(?:就|请|那就|帮我)?安排(?:前|这|刚才的前)[一二两三四五六七八九十1-9]+(?:个|人|位)?[。！!]*$/.test(q)){
    permit(accessible(u,'schedule'))
    const count=indexOf(q.match(/[一二两三四五六七八九十1-9]/)?.[0])
    check(memo.people.length>=count&&memo.workDates?.length,'未找到足够的可用人员，请重新核对排期。')
    return {action:'schedule',fields:{project_id:fields.project_id,start:memo.workDates[0],end:memo.workDates.at(-1),
      members:memo.people.slice(0,count),check_conflicts:true}}
  }
  const ordinalMatch=q.match(ordinal)
  const unavailable=()=>{check(false,'原候选已更新，请重新查询后再选择。',409)}
  if(ordinalMatch){
    const i=indexOf(ordinalMatch[1])-1
    if(memo.taskIds)return byId(scope.assignments,memo.taskIds[i])?{action:'taskQuery',fields:{task_id:memo.taskIds[i]}}:unavailable()
    if(memo.customers)return byId(scope.customers,memo.customers[i])?{action:'customers',fields:{query:memo.customers[i]}}:unavailable()
    if(memo.requests)return byId(scope.requests,memo.requests[i])?{action:'requestQuery',fields:{apply_id:memo.requests[i]}}:unavailable()
    if(memo.projects)return byId(scope.projects,memo.projects[i])?{action:'projectInfo',fields:{project_id:memo.projects[i]}}:unavailable()
  }
  if(memo.customers?.length===1&&/^(?:他|她|该客户|这个客户|刚才那个)(?:的)?.{0,6}(?:项目|信用|电话|公司|跟进记录|跟进纪要|资料|情况)/.test(q)){
    const id=memo.customers[0]
    return byId(scope.customers,id)?{action:'customers',fields:{query:id}}:unavailable()
  }
  if(memo.risks?.length&&/有问题的|有风险的|异常项目/.test(q)&&/单独|拿出来|只看|列出/.test(q)){
    const subset=memo.risks.slice(0,indexOf(q.match(/([一二两三四五六七八九十\d]+)个/)?.[1])||memo.risks.length)
    if(subset.some(id=>!byId(scope.projects,id)))unavailable()
    return {action:'projectInfo',fields:{project_ids:subset}}
  }
  const dateOnly=q.replace(/^(?:那|换成|改成|看看|再看|改查|换到|还有)/,'').replace(/(?:的|呢|怎么样|多少|呢[？?]|[？?。])+$/g,'')
  if(dated.has(action)&&/^(?:(?:上上|上|本|这|下)个?(?:月|周|季度)|[去今明]年|[昨今明]天|(?:20\d\d[-年])?\d{1,2}月|20\d\d-\d\d)$/.test(dateOnly)){
    const period=periodFor(dateOnly,day(now))
    if(!Object.keys(period).length)return
    const copy={...fields}
    for(const key of timeKeys)delete copy[key]
    if(action==='staff'&&period.month){
      const from=period.month+'-01'
      return {action,fields:{...copy,from,to:nextDay(new Date(Date.UTC(+from.slice(0,4),+from.slice(5,7),1)).toISOString().slice(0,10),-1)}}
    }
    return {action,fields:{...copy,...period}}
  }
  const subject=q.match(/^(?:那|那么|再看|换成|改查|换一个|还有|看看)([\p{Script=Han}\w· -]{2,20}?)(?:项目)?(?:呢|怎么样|也看看|也查一下)?[？?。]*$/u)?.[1]
  if(subject&&projects.has(action)&&!/毛利|利润|成本|进展|负责人|资金|报销|设备|回款|预算|金额|总计/.test(subject)){
    const matches=scope.projects.filter(p=>p.name.includes(subject)||p.id===subject.toUpperCase())
    if(matches.length===1)return {action,fields:projectFields(fields,matches[0].id),
      remaining:action==='risks'?['projectInfo',...accessible(u,'flow')?['flow']:[]]:[]}
    if(matches.length>1)return {action,fields:projectFields(fields,subject)}
  }
  if(fields.project_id&&byId(scope.projects,fields.project_id)&&/^(?:那|该项目|这个项目|它|刚才那个|这个|那个项目)?(?:的)?(?:负责人|人员|成员|经理|实施人员|项目经理|进度|设备|计划|排期|有哪些设备|谁负责)(?:是谁|和设备|情况|怎么样|呢|有谁|如何|多少|[？?。])*$/u.test(q))
    return {action:'projectInfo',fields:{project_id:fields.project_id}}
}

export function saveTaskState(thread){
  const context=thread.context?.paused||thread.context
  const draft=activeDraft(context)
  if(!draft&&!context?.plan?.ready&&!context?.retry)return
  const plan=context?.plan
  const action=draft?.action||plan?.steps?.[plan.index]?.action||context.retry.action
  return {id:thread.id,action,label:toolNames[action],at:context.taskAt||thread.at,
    stage:thread.pending?'待确认':context.retry?'可重试':plan?.ready?'待继续':draft?.missing?.length?'待补充':'待重新核对',
    missing:draft?.missing||[],project_id:draft?.fields?.project_id,step:plan&&plan.index+1,
    completed:context.retry?.completed?.map(a=>toolNames[a]).filter(Boolean)}
}
// A confirmed plan is a shortcut to live records. It does not reserve a
// draft slot, restore a token or survive deletion of its private conversation.
function trackedPlan(thread,scope,u){
  if(thread.temporary||thread.trip)return
  const mark=thread.rows.findLast(row=>row.data?.trackGoal)?.data.trackGoal
  if(!mark?.projects?.length||!mark.tasks?.length)return
  const tasks=scope.assignments.filter(t=>t.issuer===u.id&&mark.tasks.includes(t.id)&&t.status!=='已取消')
  if(!tasks.length)return
  const projects=mark.projects.map(id=>byId(scope.projects,id))
  if(!projects.every(Boolean))return
  const open=tasks.filter(t=>!t.finished).length,pending=projects.filter(p=>p.stage<6).length
  if(!open&&!pending)return
  return {id:thread.id,action:'goalPlan',label:'复查结项计划',at:thread.at,stage:'跟踪中',missing:[],
    project_ids:mark.projects,subject:pending+' 个项目待结项，'+open+' 项交办待完成'}
}
export function workList(session,u,scope,current){
  const list=[]
  for(const thread of session.threads?.values()||[]){
    if(thread.temporary&&thread!==current)continue
    const task=saveTaskState(thread)||trackedPlan(thread,scope,u)
    if(!task||!accessible(u,task.action))continue
    if(task.project_id){
      const project=byId(scope.projects,task.project_id)
      if(!project)continue
      task.project=project.name
    }
    // Names come from today's visible records. Do not copy the original
    // utterance, reasons, invoice details or bank data into the task picker.
    const d=activeDraft(thread.context?.paused||thread.context)?.fields
    if(d?.apply_id){
      const r=byId(scope.requests,d.apply_id)
      if(r){
        const applicant=byId(scope.users,r.by)
        const name=applicant&&!applicant.disabled?applicant.name:''
        task.subject=(name?name+'的':'')+r.kind+' · '+r.id
        if(task.action==='review'&&d.decision==='驳回')task.rejection=true
      }
    }else if(d?.customer_id&&task.action==='follow'){
      const customer=byId(scope.customers,d.customer_id)
      if(customer?.owner===u.id)task.subject=customer.company+' · '+customer.name
    }else if(d?.bill_id&&task.project_id){
      task.subject=byId(byId(scope.projects,task.project_id)?.plan,d.bill_id)?.name
    }else if(task.action==='warehouse'&&d){
      task.subject=d.asset_sn?scope.assets.find(a=>a.sn===d.asset_sn)?.name:byId(scope.stock,d.sku)?.name
    }
    list.push(task)
  }
  return list.sort((a,b)=>b.at-a.at)
}
export function resumeTask(session,u,scope,q,d,now,current){
  const explicit=d.resume_task
  if(!explicit&&!/^(?=.{0,35}$)(?=.*(?:继续|恢复|接着|重试))(?=.*(?:昨天|之前|刚才|上次|前天|未完成|中断|任务|失败|草稿|接着办))/.test(q))return
  if(!explicit&&current?.context?.plan&&/下一步|后续/.test(q))return
  const dayOffset=/前天/.test(q)?-2:/昨天/.test(q)?-1:0
  const subject=[['结项','goalPlan'],['报销','expense'],['请假','leave'],['审批','review'],['立项','init'],['回款','finance'],['领用','warehouse'],['排期','schedule'],['跟进','follow']].find(([k])=>q.includes(k))
  const tasks=workList(session,u,scope,current).filter(t=>explicit?t.id===explicit:
    (!subject||t.action===subject[1])&&(!dayOffset||day(t.at)===nextDay(day(now),dayOffset)))
  if(explicit)check(tasks.length,'未找到可恢复的任务。',404)
  if(!tasks.length)return {notice:'未找到匹配的未完成任务。已取消或已办结的业务不会重新执行。',tasks:[]}
  const recent=!dayOffset&&current&&tasks.find(x=>x.id===current.id)
  if(!recent&&tasks.length!==1)return {notice:'有多项未完成的工作，请选择需要继续的一项。',tasks}
  const task=recent||tasks[0],thread=session.threads.get(task.id)
  permit(!!thread)
  return {thread,tracking:task.action==='goalPlan'?task.project_ids:undefined}
}
