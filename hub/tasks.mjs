import {B,P,H,S,I,allowed,visible,permit,choice,required,check,day,cn,date,datetime,notify,memoryText} from './core.mjs'
import {taskCover,coverUpdates} from './delegation.mjs'
import {outstanding} from './projects.mjs'

// A task is a business document. It never points to a private conversation,
// draft, attachment, reminder token or model response.
export const taskUpdates=['接收','开始','反馈','阻塞','申请延期','申请转交','提交核验']
export const taskReviews=['核验通过','退回','批准延期','拒绝延期','批准转交','拒绝转交','转交','取消','催办','解除前置']
export const proofTypes=['结果说明','催收跟进','回款到账','设备归库']
export const noteRequired=['反馈','阻塞','申请延期','申请转交','提交核验','退回','拒绝延期','拒绝转交','转交','取消','解除前置']
const terminal=t=>['已完成','已取消'].includes(t.status)
const financial=t=>['催收跟进','回款到账'].includes(t.criterion)
const dueAt=d=>d.length===10?d+'T23:59':d
const before=(a,b)=>dueAt(a)<dueAt(b)
const person=(s,id)=>s.users.find(v=>v.id===id&&!v.disabled)
const label=(s,id)=>person(s,id)?.name||'已停用账号'
function deadline(value,now){
  const due=typeof value==='string'&&value.length===10?date(value,'截止日'):datetime(value)
  check(!before(due,cn(now)),'截止时间已过，请重新指定。',409)
  return due
}
function text(value,key,length=600){
  const raw=required(value,key,length)
  check(memoryText(raw)===raw,'请先删除密钥、凭证号或定位信息，再交办或反馈。')
  return raw
}
function authority(s,u,t,id){
  const target=person(s,id)
  const project=t.project_id&&s.projects.find(p=>p.id===t.project_id)
  permit(target&&id!==u.id&&(!t.project_id||project&&visible(project,target)))
  permit(allowed(u,B)||allowed(u,P)&&project?.manager===u.id&&project.members.includes(id)&&allowed(target,I))
  if(financial(t))permit(project&&allowed(u,B)&&
    (allowed(target,S)&&project.owner===target.id||allowed(target,H)))
  return project
}
function makeEvidence(s,t,project){
  if(financial(t)){
    const bill=project?.plan.find(b=>b.id===t.bill_id)
    check(bill?.due&&outstanding(bill)>0,'请选择已激活且尚未结清的应收节点。')
    t.baseline={received:bill.received,required:bill.received+outstanding(bill),followed:bill.followups?.length||0}
  }else if(t.criterion==='设备归库'){
    const asset=s.assets.find(a=>a.sn===t.asset_sn)
    check(asset?.holder===t.assignee&&asset.status==='外借'&&asset.project_id===t.project_id,'请核对在借设备、对应项目与实际持有人。')
    // The same millisecond may include an earlier completed loan.
    t.baseline={prior:s.requests.filter(r=>r.kind==='设备归库'&&r.at>=t.at&&r.data.asset_sn===t.asset_sn).map(r=>r.id)}
  }
}
// Derive the result from current records, never from an employee's claim.
// Only the boolean outcome and short description leave this function.
function evidence(s,t){
  if(t.criterion==='结果说明')return {ok:true,text:'由交办人核对结果说明'}
  let ok=false,observed
  if(t.criterion==='设备归库'){
    const record=s.requests.find(r=>r.kind==='设备归库'&&r.at>=t.at&&!t.baseline?.prior?.includes(r.id)&&
      r.data.asset_sn===t.asset_sn&&r.data.project_id===t.project_id&&r.by===t.assignee&&
      r.status==='已通过'&&r.quality&&r.quality!=='遗失')
    ok=!!record
    observed=ok?'仓管已确认归库':'未查到交办后的归库通过记录'
  }else{
    const bill=s.projects.find(p=>p.id===t.project_id)?.plan.find(b=>b.id===t.bill_id)
    if(t.criterion==='催收跟进'){
      ok=!!bill?.followups?.slice(t.baseline.followed).some(row=>row.by===t.assignee)
      observed=ok?'已登记本期催收':'未查到负责人新增的催收记录'
    }else{
      // Write-offs can close a bill, but do not prove the assigned cash arrived.
      ok=!!bill&&bill.received>=t.baseline.required&&outstanding(bill)===0
      observed=ok?'本期已登记回款并结清':'本期尚未登记足额回款'
    }
  }
  return {ok,text:observed}
}
function prerequisite(s,t){
  if(!t.depends_on)return
  const parent=s.tasks.find(x=>x.id===t.depends_on)
  if(parent?.status!=='已完成')return parent?.status==='已取消'?'前置任务已取消，请交办人处理':'等待前置任务核验通过'
}
function actions(t,user,waiting,proof){
  if(terminal(t))return []
  if(t.assignee===user){
    if(t.change||t.status==='待核验')return []
    if(t.status==='待接收')return ['接收']
    return [...!waiting&&t.status!=='处理中'?['开始']:[],'反馈','阻塞','申请延期','申请转交',...!waiting&&proof.ok?['提交核验']:[]]
  }
  if(t.issuer!==user)return []
  if(t.change)return ['批准'+t.change.type,'拒绝'+t.change.type,'取消']
  if(t.status==='待核验')return [...proof.ok&&!waiting?['核验通过']:[],'退回','取消']
  return [...waiting?['解除前置']:['催办'],'转交','取消']
}
function statusFor(t,now){
  const finished=terminal(t)
  return {overdue:!finished&&before(t.due,cn(now)),due_today:!finished&&t.due.slice(0,10)===day(now),
    no_feedback:!finished&&!t.last_feedback,finished}
}
export function taskView(s,u,now){
  return (s.tasks||[]).filter(t=>t.issuer===u.id||t.assignee===u.id||taskCover(s,u,t,now)).map(t=>{
    const proxy=taskCover(s,u,t,now)
    const project=s.projects.find(p=>p.id===t.project_id&&visible(p,u))
    const waiting=prerequisite(s,t),proof=evidence(s,t)
    const issuer=person(s,t.issuer)
    const choices=issuer?actions(t,proxy?t.assignee:u.id,waiting,proof):[]
    const options=t.issuer===u.id?choices.filter(op=>allowed(u,B)||allowed(u,P)&&project?.manager===u.id||op==='取消') : proxy?choices.filter(op=>coverUpdates.includes(op)):choices
    const {baseline,...details}=t
    return {...details,...proxy,project:project?.name,issuer_name:label(s,t.issuer),assignee_name:label(s,t.assignee),
      ...statusFor(t,now),waiting,proof,actions:options,
      pending:!!issuer&&!terminal(t)&&(t.issuer===u.id?!!t.change||t.status==='待核验'||t.status==='阻塞'||!person(s,t.assignee):
        !t.change&&t.status!=='待核验'&&(t.status==='待接收'||!waiting)),can_delegate:!!issuer&&allowed(issuer,B),
      history:t.history.map(e=>({...e,name:label(s,e.by)}))}
  }).sort((a,b)=>Number(a.finished)-Number(b.finished)||dueAt(a.due).localeCompare(dueAt(b.due))||b.updated-a.updated)
}
function record(t,by,at,operation,note,extra={}){
  t.updated=at
  t.revision++
  t.history.push({by,at,operation,note,status:t.status,...extra})
}
function message(s,t,to,now,id,operation,extra={}){
  notify(s,[to],'任务','任务'+operation+' · '+t.title,t.id+' · '+t.status+' · 截止 '+t.due.replace('T',' '),now,
    'task-'+id+'-'+to,{task_id:t.id,...extra})
}
function createTasks({s,u,d,id,now}){
  const entries=d.assignments??[d]
  check(Array.isArray(entries)&&entries.length>0&&entries.length<=8,'一次可交办 1 至 8 项任务。')
  const created=[]
  for(const [index,row] of entries.entries()){
    check(row&&typeof row==='object'&&!Array.isArray(row),'请核对交办明细。')
    const code='TK-'+id.slice(0,8).toUpperCase()+(entries.length>1?'-'+(index+1):'')
    check(!s.tasks.some(t=>t.id===code),'任务编号冲突，请重新核对。',409)
    const criterion=choice(row.criterion||'结果说明',proofTypes,'核验方式')
    const t={id:code,at:now,issuer:u.id,assignee:row.assignee,title:text(row.title,'任务内容',150),
      project_id:row.project_id||undefined,criterion,due:deadline(row.due||d.due,now),history:[],revision:0,status:'待接收'}
    const project=authority(s,u,t,t.assignee)
    if(row.requirement)t.requirement=text(row.requirement,'交付要求')
    if(financial(t))t.bill_id=required(row.bill_id,'应收节点')
    if(criterion==='设备归库')t.asset_sn=required(row.asset_sn,'设备编号')
    makeEvidence(s,t,project)
    if(row.depends_on){
      const parent=row.depends_on==='上一项'?created.at(-1):s.tasks.find(v=>v.id===row.depends_on&&v.issuer===u.id)
      check(parent&&parent.status!=='已取消','请选择本人已交办且未取消的前置任务。')
      check(!before(t.due,parent.due)||terminal(parent),'后续任务的截止日不能早于前置任务。')
      t.depends_on=parent.id
    }
    check(!s.tasks.some(v=>!terminal(v)&&v.assignee===t.assignee&&v.title===t.title&&v.project_id===t.project_id&&v.issuer===u.id&&
      v.asset_sn===t.asset_sn&&v.bill_id===t.bill_id),'有相同任务正在办理，请查看原任务进展。',409)
    record(t,u.id,now,'交办',t.requirement)
    s.tasks.push(t)
    created.push(t)
    message(s,t,t.assignee,now,code,'交办')
  }
  const assignments=created.map(t=>({task_id:t.id,task_title:t.title,assignee:t.assignee,assignee_name:label(s,t.assignee),
    due:t.due,criterion:t.criterion,requirement:t.requirement,project_id:t.project_id,project_name:s.projects.find(p=>p.id===t.project_id)?.name,
    asset_sn:t.asset_sn,bill_id:t.bill_id,depends_on:t.depends_on}))
  return {title:'交办 '+entries.length+' 项任务',status:'待接收',data:{assignments,count:entries.length},
    warning:'确认后将分别通知负责人。任务不会代替回款、归库或审批操作。'}
}

function checkRecipient(s,issuer,t,next){
  check(next!==t.assignee,'请指定另一位负责人。')
  permit(issuer)
  authority(s,issuer,t,next)
  if(t.criterion==='设备归库')
    check(s.assets.some(a=>a.sn===t.asset_sn&&a.holder===next&&a.project_id===t.project_id&&a.status==='外借'),
      '任务转交不会改变设备持有人，请先办理设备转交。',409)
  check(!s.tasks.some(v=>!terminal(v)&&v.assignee===next&&v.title===t.title&&v.project_id===t.project_id&&
    v.issuer===t.issuer&&v.asset_sn===t.asset_sn&&v.bill_id===t.bill_id),'新负责人已有相同任务正在办理。',409)
}
function updateTask({s,u,d,id,action,now}){
  const t=s.tasks.find(v=>v.id===d.task_id)
  const reviewing=action==='taskVerify'
  const proxy=t&&!reviewing&&taskCover(s,u,t,now)||undefined
  permit(t&&((reviewing?t.issuer:t.assignee)===u.id||proxy&&coverUpdates.includes(d.operation)))
  const op=choice(d.operation,reviewing?taskReviews:taskUpdates,'任务操作')
  const issuer=person(s,t.issuer)
  const proof=evidence(s,t),waiting=prerequisite(s,t)
  const project=s.projects.find(p=>p.id===t.project_id)
  if(reviewing&&op!=='取消')permit(allowed(u,B)||allowed(u,P)&&project?.manager===u.id)
  check(d.revision==null||Number(d.revision)===t.revision,'任务已更新，请重新核对。',409)
  check(actions(t,proxy?t.assignee:u.id,waiting,proof).includes(op),['提交核验','核验通过','开始'].includes(op)&&waiting||
    ['提交核验','核验通过'].includes(op)&&!proof.ok&&proof.text||'当前任务状态不支持此操作，请重新核对。',409)
  const note=noteRequired.includes(op)||d.note?text(d.note,op==='提交核验'?'结果说明':'处理说明'):undefined
  const from=t.assignee,beforeStatus=t.status,oldDue=t.due,revision=t.revision
  const extra={}
  let target=reviewing?from:t.issuer
  let transition,proposal
  if(op==='接收'){
    t.status='已接收'
    t.accepted=now
  }else if(op==='开始')t.status='处理中'
  else if(['反馈','阻塞','提交核验'].includes(op)){
    t.last_feedback=now
    t.status=op==='阻塞'?'阻塞':op==='提交核验'?'待核验':waiting?'已接收':'处理中'
    t.progress=note
  }else if(op==='申请延期'){
    const due=deadline(d.new_due,now)
    check(before(t.due,due),'延期后的截止时间必须晚于当前截止时间。')
    t.change={type:'延期',due,note}
    transition={new_due:due}
  }else if(op==='申请转交'){
    checkRecipient(s,issuer,t,d.target_user_id)
    t.change={type:'转交',target:d.target_user_id,note}
    transition={target_user_id:d.target_user_id,target_name:label(s,d.target_user_id)}
  }else if(op==='批准延期'||op==='拒绝延期'){
    proposal=t.change
    if(op==='批准延期'){
      const until=deadline(proposal.due,now)
      check(!s.tasks.some(child=>child.depends_on===t.id&&!terminal(child)&&before(child.due,until)),
        '延期将超过后续任务的截止时间，请先调整后续期限或解除前置。',409)
      t.due=until
    }
    transition={new_due:proposal.due}
    delete t.change
  }else if(op==='转交'||op==='批准转交'||op==='拒绝转交'){
    proposal=t.change
    const next=proposal?.target||d.target_user_id
    if(op!=='拒绝转交'){
      checkRecipient(s,u,t,next)
      t.assignee=next
      if(t.criterion==='催收跟进')t.baseline.followed=project.plan.find(b=>b.id===t.bill_id)?.followups?.length||0
      if(t.criterion==='设备归库')makeEvidence(s,t,project)
      t.status='待接收'
      delete t.accepted
      delete t.last_feedback
      delete t.progress
      message(s,t,from,now,id,'已转交')
      target=next
    }
    transition={target_user_id:next,target_name:label(s,next)}
    delete t.change
  }else if(op==='核验通过'){
    t.status='已完成'
    t.completed=now
  }else if(op==='退回')t.status='处理中'
  else if(op==='取消'){
    t.status='已取消'
    delete t.change
  }else if(op==='解除前置'){
    transition={depends_on:t.depends_on}
    delete t.depends_on
  }else if(op==='催办'){
    check(!t.history.some(e=>e.operation==='催办'&&day(e.at)===day(now)&&e.recipient===from),'今天已向该负责人催办过这项任务。',409)
    transition={recipient:from}
    extra.reminder={type:'任务',sender:t.issuer,source:t.id,project_id:t.project_id,followed:t.history.length+1}
  }
  check(op==='取消'||person(s,target),'接收账号已停用，请联系交办人或人事。',409)
  record(t,u.id,now,op,note,{...transition,...proxy})
  message(s,t,target,now,id,op,extra)
  if(['核验通过','取消'].includes(op))for(const child of s.tasks.filter(v=>v.depends_on===t.id&&!terminal(v))){
    message(s,child,child.assignee,now,id+'-'+child.id,op==='核验通过'?'前置已完成':'前置已取消')
  }
  const data={...proxy,...proxy?{principal_name:label(s,t.assignee)}:{},task_id:t.id,task_title:t.title,project_id:t.project_id,operation:op,assignee:from,assignee_name:label(s,from),
    issuer_name:label(s,t.issuer),due:oldDue,previous_status:beforeStatus,status:t.status,revision,criterion:t.criterion,
    proof:proof.text,note,...transition,change_note:proposal?.note}
  if(['核验通过','退回'].includes(op))data.progress_note=t.progress
  return {title:'任务'+op+' · '+t.title,data,status:t.change?t.change.type+'待审批':t.status}
}
export function taskAction(ctx){
  ctx.s.tasks??=[]
  return ctx.action==='taskCreate'?createTasks(ctx):updateTask(ctx)
}

export function taskQuery(d,{scope,u}){
  const limit=Number(d.limit||30)
  check(Number.isInteger(limit)&&limit>0&&limit<=50,'一次可查看 1 至 50 项任务。')
  const rows=scope.assignments.filter(t=>
    (!d.task_id||t.id===d.task_id)&&(!d.project_id||t.project_id===d.project_id)&&(!d.assignee||t.assignee===d.assignee)&&
    (!d.query||[t.title,t.id,t.project].some(v=>v?.includes(d.query)))&&(!d.status||t.status===d.status)&&
    (d.scope!=='issued'||t.issuer===u.id)&&(d.scope!=='received'||t.assignee===u.id||t.on_behalf_of)&&
    (!d.overdue_only||t.overdue)&&(!d.no_feedback||t.no_feedback)&&(!d.open_only||!t.finished)&&(!d.pending_only||t.pending)&&
    (!d.change||t.change?.type===d.change)&&(!d.from||t.due.slice(0,10)>=date(d.from))&&(!d.to||t.due.slice(0,10)<=date(d.to)))
  if(d.task_id&&!scope.assignments.some(t=>t.id===d.task_id))permit(false)
  const assignments=rows.slice(0,limit).map(t=>({
    id:t.id,title:t.title,assignee:t.assignee_name,issuer:t.issuer_name,project:t.project,due:t.due,status:t.status,pending:t.pending,
    overdue:t.overdue,waiting:t.waiting,change:t.change?.type,requested_due:t.change?.due,no_feedback:t.no_feedback,progress:t.progress,
    criterion:t.criterion,proof:t.proof.text,requirement:t.requirement,actions:t.actions,depends_on:t.depends_on,
    asset_sn:t.asset_sn,bill_id:t.bill_id,change_note:t.change?.note,proposed_assignee:t.change?.target&&label(scope,t.change.target),
    ...rows.length===1?{history:t.history.slice(-12).map(h=>({at:cn(h.at),by:h.name,operation:h.operation,note:h.note}))}:{}
  }))
  const taskSummary={total:rows.length,overdue:rows.filter(t=>t.overdue).length,open:rows.filter(t=>!t.finished).length,
    unaccepted:rows.filter(t=>t.status==='待接收').length,unverified:rows.filter(t=>t.status==='待核验').length}
  const items=assignments.map(t=>({id:t.id,name:t.title,text:[t.assignee,t.status,t.overdue?'已逾期':'',t.change&&t.change+'待审批',
    t.waiting,'截止 '+t.due.replace('T',' '),t.progress||t.requirement].filter(Boolean).join(' · ')}))
  return {assignments,taskSummary,items,itemAction:'assignment',link:'assignments',
    reply_to_user:rows.length?'正式任务共 '+rows.length+' 项，待接收 '+taskSummary.unaccepted+' 项，待核验 '+taskSummary.unverified+' 项，逾期 '+taskSummary.overdue+' 项。'+
      (rows.length>limit?'按截止时间列出前 '+limit+' 项。':'')+(rows.length===1?'\n'+items[0].name+' · '+items[0].text+'。'+assignments[0].proof+'。':''):
      '当前没有匹配的正式任务。未提交的草稿可在「任务与记忆」中继续办理。'}
}
