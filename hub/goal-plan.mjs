import {allowed,B,P,S,I,day,cn,visible,check,hash} from './core.mjs'
import {diagnoseClosure} from './agent-closure.mjs'
import {outstanding,unsettled} from './projects.mjs'

// Public targets are references, never a cached diagnosis or a permission grant.
// Re-check the original set even after a project disappears from the open queue.
const nearEnd=p=>p.stage===4||p.stage===5||p.stage===3&&p.progress===100
export const proposalKey=row=>hash(JSON.stringify([row.project_id,row.assignee,row.criterion,row.bill_id,row.asset_sn,row.title])).slice(0,32)
export function goalReference(plan,uid){
  return {user:uid,ids:plan.projects.map(p=>p.id),offers:plan.proposals.map(proposalKey)}
}
function candidates(p,scope,u,today){
  const rows=[]
  if(!allowed(u,B,P)||p.stage>=6)return rows
  function propose(assignee,criterion,title,extra={}){
    const target=scope.users.find(v=>v.id===assignee&&!v.disabled)
    if(!target||target.id===u.id||!visible(p,target))return
    if(!allowed(u,B)&&!(u.id===p.manager&&p.members.includes(target.id)&&allowed(target,I)))return
    if(criterion==='催收跟进'&&!allowed(target,S))return
    const d={assignee,assignee_name:target.name,title,criterion,project_id:p.id,project:p.name,...extra}
    const same=t=>t.issuer===u.id&&t.project_id===p.id&&t.criterion===criterion&&
      (d.asset_sn?t.asset_sn===d.asset_sn:d.bill_id?t.bill_id===d.bill_id:t.title===title)
    const covered=t=>!t.finished||t.status==='已完成'&&day(t.updated||t.at)===today
    if(!scope.assignments.some(t=>same(t)&&covered(t)))rows.push(d)
  }
  if(p.stage===3||p.stage===4)propose(p.manager,'结果说明',p.stage===4?'跟进现场验收审批':'核对现场交付和验收安排')
  if(allowed(u,B))for(const b of p.plan||[]){
    if(b.due&&outstanding(b)>0)propose(p.owner,'催收跟进','跟进'+b.name+'并登记催收记录',{bill_id:b.id})
  }
  for(const a of scope.assets)if(a.project_id===p.id&&a.status==='外借')
    propose(a.holder,'设备归库','归还'+a.name+'，跟进仓管质检',{asset_sn:a.sn})
  return rows
}

export function closurePlan(d,{scope,s,u,now}){
  const ids=d.project_id?[d.project_id]:d.project_ids
  if(!ids?.length&&!d.all_projects)return {choices:scope.projects.map(({id,name})=>({id,name})),
    missing_slots:['project_id'],choiceSlot:'project_id',reply_to_user:'请指定项目，或说“整理全部待结项项目”。'}
  const targets=ids?.length?ids.map(id=>scope.projects.find(p=>p.id===id)):scope.projects.filter(nearEnd)
  check(targets.every(Boolean),'项目范围已变化，请重新选择。',409)
  const proposals=[]
  const projects=targets.map(p=>{
    const {diagnosis}=diagnoseClosure(s,scope,p.id,day(now))
    const requests=scope.requests.filter(r=>r.data.project_id===p.id&&unsettled(r)).map(r=>({
      id:r.id,kind:r.kind,stage:r.canReview?'待我审批':r.status==='审批中'?'审批中':'待财务打款'
    }))
    const tasks=scope.assignments.filter(t=>t.project_id===p.id&&t.status!=='已取消').map(t=>({
      id:t.id,title:t.title,assignee:t.assignee_name,due:t.due,status:t.status,finished:t.finished,
      attention:t.overdue?'已逾期':!t.finished&&t.criterion!=='结果说明'?t.proof.text:undefined
    }))
    const checks=diagnosis.checks.map(({label,state,detail,owner,next})=>({label,state,detail,owner,next}))
    proposals.push(...candidates(p,scope,u,day(now)))
    return {id:p.id,name:p.name,status:p.status,progress:p.progress,closed:p.stage===6,terminated:p.stage===7,
      ready:diagnosis.can_close,checks,tasks,requests,blockers:checks.filter(c=>c.state==='待处理').length}
  })
  const count=projects.length,closed=projects.filter(p=>p.closed).length,ready=projects.filter(p=>p.ready).length
  const blockers=projects.reduce((n,p)=>n+p.blockers,0),openTasks=projects.flatMap(p=>p.tasks).filter(t=>!t.finished).length
  const terminated=projects.filter(p=>p.terminated).length
  const summary=!count?'当前可见范围没有待结项项目。':'已核对 '+count+' 个项目。'+[
    closed&&closed+' 个已结项',terminated&&terminated+' 个已终止',ready&&ready+' 个待系统结项',
    blockers&&blockers+' 项问题影响结项',openTasks&&openTasks+' 项协作任务未完成'
  ].filter(Boolean).join('，')+'。'
  const filter=ids?.length?'按指定项目复核':'范围为进度 100% 的实施中项目、待验收及已验收待结项项目'
  const pending=projects.filter(p=>!p.closed&&!p.terminated)
  const steps=[{label:'确认项目范围',ok:true,detail:count+' 个项目'}]
  for(const check of pending[0]?.checks||[]){
    const items=pending.map(p=>p.checks.find(v=>v.label===check.label))
    steps.push({label:check.label,ok:items.every(Boolean),detail:items.filter(v=>v?.state==='待处理').length+' 个项目待处理'})
  }
  if(count)steps.push({label:'核对相关任务',ok:true,detail:'权限内 '+openTasks+' 项未办结'})
  const instruction=proposals.length?'可准备 '+proposals.length+' 项交办。请指定任务序号和截止时间，例如“按计划交办第 1 项，周五前完成”。确认后才会通知负责人。':
    openTasks?'请继续跟踪已交办任务，完成反馈后仍需核实业务记录。':blockers?'其余事项请按检查结果核实审批人、处理条件与对应台账。':''
  const lines=projects.flatMap(p=>[
    p.name+' · '+p.status+' · '+p.progress+'%'+(p.ready?' · 等待系统结项':''),
    ...p.checks.filter(c=>c.state!=='通过').map(c=>(c.state==='待核实'?'待核实 · ':'')+c.label+' · '+c.detail+'。'+[c.owner,c.next].filter(Boolean).join(' · ')),
    ...p.tasks.map(t=>t.id+' · '+t.title+' · '+t.assignee+' · '+t.status+(t.attention?' · '+t.attention:''))
  ])
  const actions=proposals.map((a,i)=>(i+1)+'. '+a.project+' · '+a.assignee_name+' · '+a.title)
  const goalPlan={summary,filter,projects,proposals,blockers,openTasks,ready,closed,at:cn(now),instruction}
  return {goalPlan,link:'projects',reply_to_user:[summary,filter,...lines,...actions,instruction].filter(Boolean).join('\n'),
    execution:{title:'结项核查',checks:steps}}
}
