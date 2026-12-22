import {B,H,S,P,W,I,roles,allowed,permit,check,day,dayMS,date,nextDay,working,active,notify,required,
  choice,hash,internal,visible,memoryText} from './core.mjs'
import {outstanding,busyDays,unsettled} from './projects.mjs'
import {mayReview,ongoing} from './delegation.mjs'
import {availableId} from './accounts.mjs'

export const orgOps=['入职','调岗','工作交接','离职交接','停用','设置代理','解除代理']
const employed=(s,id)=>s.users.find(v=>v.id===id&&!v.disabled)
const unfinished=t=>!['已取消','已完成'].includes(t.status)
const open=p=>p.stage>=0&&p.stage<6
const coreRoles=[B,H,W]
const describe=list=>list.map(k=>({[P]:'项目经理',[S]:'销售',[I]:'实施'})[k]||roles[k]).join('、')
const label=v=>v.name+'（'+v.id+'）'
const staffFields=({id,name,dept,roles,disabled})=>({id,name,dept,roles,disabled:!!disabled})
const transfers=r=>['设备领用','设备归库','设备转交','维修','自然报废','资产损耗赔偿','耗材领用','余料归库'].includes(r.kind)
const fixedResponsibility=(r,id)=>r.status==='审批中'&&
  ((r.by===id&&transfers(r))||r.chain.slice(r.step).includes('@'+id)||r.data?.target_user_id===id&&r.kind==='设备转交')||
  r.kind==='资产损耗赔偿'&&r.by===id&&r.status==='已通过'&&!r.paid

// Group by the actual owner, never by the author of a message, old approval or
// private draft. Signed receipts and unfinished physical transfers are personal.
function responsibilities(s,v,now){
  const id=v.id,projects=s.projects.filter(open)
  const customers=s.customers.filter(x=>x.owner===id)
  const sales=projects.filter(p=>p.owner===id)
  const managed=projects.filter(p=>p.manager===id)
  const assigned=projects.filter(p=>p.members.includes(id))
  const initiated=projects.filter(p=>internal(p)&&(p.sponsor||p.initiator)===id)
  const bills=sales.flatMap(p=>p.plan.filter(b=>outstanding(b)>0))
  const assets=s.assets.filter(a=>a.holder===id)
  const alloc=s.alloc.filter(a=>a.holder===id&&(a.qty||a.pending))
  const work=s.tasks.filter(t=>unfinished(t)&&(t.assignee===id||t.issuer===id||t.change?.target===id))
  const reviews=s.requests.filter(r=>mayReview(r,v,s,now))
  const applications=s.requests.filter(r=>r.by===id&&unsettled(r))
  const fixed=s.requests.filter(r=>fixedResponsibility(r,id))
  const agents=(s.delegations||[]).filter(a=>!a.revoked&&a.to>=day(now)&&[a.principal,a.agent].includes(id))
  return {customers,sales,managed,assigned,initiated,bills,assets,alloc,work,reviews,applications,fixed,agents}
}
const groups={customers:'客户',sales:'销售项目',managed:'管理项目',assigned:'实施项目',initiated:'内部项目责任',bills:'未结应收',
  assets:'持有设备',alloc:'耗材责任',work:'未完协作任务',reviews:'可审批待办',applications:'本人未结申请',fixed:'本人签收或物资在途单据',agents:'生效或待生效代理'}
const countsOf=work=>Object.fromEntries(Object.entries(work).map(([k,v])=>[k,v.length]))
const summaryOf=counts=>Object.entries(counts).filter(([,n])=>n).map(([k,n])=>groups[k]+' '+n).join(' · ')||'暂无待交接事项'
const distinct=xs=>[...new Set(xs)]
const personalWarning='仅交接正式业务。个人聊天、草稿、偏好、记忆和密钥不移交。'
function blockers(work){
  const list=[]
  if(work.agents.length)list.push('先解除现有代理安排或等待到期。')
  if(work.assets.length)list.push('请原持有人完成设备转交并由接收人确认，或归库质检。'+work.assets.map(a=>a.sn+' '+a.status).join('、'))
  if(work.fixed.length)list.push('请办结个人签收、在途物资或赔偿单据。'+work.fixed.map(r=>r.id).join('、'))
  if(work.alloc.some(a=>a.pending))list.push('请仓管先处理余料归库待审记录。')
  if(work.work.some(t=>t.change?.target))list.push('请先处理协作任务的转交申请。')
  return list
}
function uncovered(s,now){
  const result=[]
  const role=(id,...rs)=>{const v=employed(s,id);return !!v&&(!rs.length||allowed(v,...rs))}
  const issue=(id,label)=>result.push({id,label})
  for(const c of s.customers)if(!role(c.owner,S))issue(c.id,'客户缺少在职销售')
  for(const p of s.projects.filter(open)){
    if(!internal(p)&&!role(p.owner,S))issue(p.id,'项目及应收缺少销售责任人')
    if(!role(p.manager,P))issue(p.id,'项目缺少项目经理')
    if(p.members.some(id=>!role(id,I)))issue(p.id,'实施分工存在无效账号')
    if(internal(p)&&!role(p.sponsor||p.initiator))issue(p.id,'内部项目缺少责任人')
  }
  for(const a of s.assets)if((a.holder||a.status==='外借')&&!role(a.holder,P,I))issue(a.sn,'设备缺少责任人')
  for(const a of s.alloc)if((a.qty||a.pending)&&!role(a.holder,P,I))issue(a.id,'耗材缺少责任人')
  for(const t of s.tasks.filter(unfinished)){
    if(!role(t.assignee)||!role(t.issuer,B,P)||t.assignee===t.issuer||t.change?.target&&!role(t.change.target))issue(t.id,'协作任务缺少独立的负责人或核验人')
  }
  for(const r of s.requests.filter(r=>r.status==='审批中')){
    for(const next of r.chain.slice(r.step)){
      const eligible=s.users.some(v=>mayReview({...r,next},v,s,now))
      if(!eligible)issue(r.id,'没有独立审批人 · '+(roles[next]||'本人签收'))
    }
  }
  for(const r of coreRoles)if(!s.users.some(v=>!v.disabled&&allowed(v,r)))issue(r,'没有在职'+roles[r])
  return result
}
function assertCoverage(s,now,before){
  const prior=new Set(before.map(x=>x.id+'#'+x.label))
  const broken=uncovered(s,now).find(x=>!prior.has(x.id+'#'+x.label))
  check(!broken,broken?.label+'（'+broken?.id+'），请先安排其他符合条件的人员。',409)
}
export function orgDirectory(s,u,now){
  const admin=allowed(u,B,H)
  const delegations=(s.delegations||[]).filter(a=>!a.revoked&&a.to>=day(now)&&(admin||a.principal===u.id||a.agent===u.id))
    .map(a=>({id:a.id,principal:a.principal,agent:a.agent,from:a.from,to:a.to,roles:a.roles,active:ongoing(a,day(now))}))
  return {delegations,...admin?{uncovered:uncovered(s,now),users:s.users.map(staffFields)}:{}}
}
export function handoverCheck(s,u,now,target){
  permit(allowed(u,B,H))
  if(!target){
    const rows=uncovered(s,now)
    const lead=rows.length?'发现 '+rows.length+' 项缺少有效责任人或审批人的业务。':'当前未发现无人负责的客户、项目、物资、协作任务或审批节点。'
    return {handover:{uncovered:rows},reply_to_user:[lead,...rows.slice(0,30).map(x=>x.id+' · '+x.label)].join('\n'),link:'organization'}
  }
  const v=s.users.find(x=>x.id===target)
  check(v,'请核对员工姓名或工号。')
  const work=responsibilities(s,v,now),counts=countsOf(work),list=blockers(work)
  const projects=distinct([...work.sales,...work.managed,...work.assigned,...work.initiated])
  const info={employee:staffFields(v),counts,items:projects.map(p=>({id:p.id,name:p.name})),
    customers:work.customers.map(c=>allowed(u,B)?{id:c.id,company:c.company}:{id:c.id}),
    assets:work.assets.map(({sn,name,status})=>({sn,name,status})),
    alloc:work.alloc.map(({project_id,sku,qty,pending})=>({project_id,sku,qty,pending})),
    outstanding:work.bills.reduce((n,b)=>n+outstanding(b),0),blockers:list}
  const lines=[label(v)+' · '+(v.disabled?'已停用':distinct([v.dept,describe(v.roles)]).join(' · ')),summaryOf(counts)]
  if(projects.length)lines.push('项目 · '+projects.map(x=>x.name).join('、'))
  if(work.alloc.length)lines.push('耗材 · '+work.alloc.map(a=>a.sku+' × '+a.qty).join('、'))
  if(work.applications.length)lines.push('原申请保留申请人，按既有审批链流转，不改署名。')
  if(list.length)lines.push(...list)
  else if(counts.customers+projects.length+counts.work+counts.alloc)lines.push('请指定符合岗位要求的接手人，确认前会再次核对全部责任。')
  return {handover:info,reply_to_user:[...lines,personalWarning].join('\n'),link:'organization'}
}

function clean(v,label,max){
  const text=required(v,label,max)
  check(memoryText(text)===text,'请勿在组织变更中填写密钥、凭证号或定位信息。')
  return text
}
function roleSet(input,admin){
  check(Array.isArray(input)&&input.length>0&&input.every(k=>Object.hasOwn(roles,k)),'请选择有效岗位。')
  permit(allowed(admin,B)||!input.some(r=>r===B||r===H))
  return distinct(input).sort()
}
function coverChange({s,u,now,id,d},target,receiver){
  const today=day(now),all=s.delegations??=[]
  const pending=all.filter(a=>a.principal===target.id&&a.to>=today&&!a.revoked)
  if(d.operation==='解除代理'){
    const jobs=pending.filter(a=>!d.delegation_id||a.id===d.delegation_id)
    check(jobs.length===1,jobs.length?'请指定要解除的代理安排。':'该员工没有待生效或有效的代理安排。',409)
    const job=jobs[0]
    job.revoked=now
    job.revoked_by=u.id
    return job
  }
  check(receiver,'请选择代理人。')
  const from=date(d.from,'代理开始日'),to=date(d.to,'代理结束日')
  check(from>=today&&to>=from&&Date.parse(to)-Date.parse(from)<366*dayMS,'代理期须从今天或以后开始，最长 366 天。')
  const shared=target.roles.filter(r=>allowed(receiver,r))
  check(shared.length,'代理人必须已具备相应岗位权限，不能通过代理提升权限。')
  permit(allowed(u,B)||!shared.some(r=>r===B||r===H))
  const people=[target.id,receiver.id]
  check(!all.some(a=>!a.revoked&&a.from<=to&&a.to>=from&&[a.principal,a.agent].some(v=>people.includes(v))),
    '该时段已有代理安排。请先解除冲突，不能重复或转委托。',409)
  check(!s.requests.some(r=>r.kind==='请假'&&r.by===receiver.id&&r.status==='已通过'&&r.data.segments.some(x=>x.date>=from&&x.date<=to)),
    '代理人在该时段有已通过的请假，请另选人员或日期。')
  const job={id,principal:target.id,agent:receiver.id,roles:shared,from,to,by:u.id,at:now}
  const dates=distinct([from,...all.filter(a=>!a.revoked&&from<a.from&&a.from<=to).map(a=>a.from)])
  const coverage=dates.map(x=>[Date.parse(x+'T12:00:00+08:00'),uncovered(s,Date.parse(x+'T12:00:00+08:00'))])
  all.push(job)
  for(const [time,prior] of coverage)assertCoverage(s,time,prior)
  return job
}

function moveResponsibilities(ctx,target,receiver,work,onlyLostRoles){
  const {s,now,id,u}=ctx
  const changed=[]
  const enabled=role=>onlyLostRoles&&allowed(target,role)
  const take=(item,role,bucket)=>{
    check(receiver,'尚有'+groups[bucket]+'需要交接，请指定接手人。')
    check(!role||allowed(receiver,role),'接手人须具有'+roles[role]+'岗位才能接手'+groups[bucket]+'。')
    changed.push(bucket+'/'+item.id)
    return receiver.id
  }
  if(!enabled(S)){
    for(const c of work.customers)c.owner=take(c,S,'customers')
    for(const p of work.sales)p.owner=take(p,S,'sales')
  }
  if(!enabled(P))for(const p of work.managed)p.manager=take(p,P,'managed')
  if(!enabled(I))for(const p of work.assigned){
    const replacement=take(p,I,'assigned')
    if(active(p)&&p.end&&p.start&&!p.members.includes(replacement)){
      const dates=[]
      for(let at=day(now)>p.start?day(now):p.start;at<=p.end;at=nextDay(at))if(working(at,s.config))dates.push(at)
      const conflict=busyDays(s,replacement,p.id,dates)[0]
      check(!conflict,'接手人在 '+conflict+' 有已批请假或其他排期，请先协调。',409)
    }
    p.members=distinct(p.members.map(v=>v===target.id?replacement:v))
  }
  for(const p of work.initiated)if(!onlyLostRoles||!allowed(target,B,H,S,P)){
    p.sponsor=take(p,null,'initiated')
    check(allowed(receiver,B,H,S,P),'内部项目须由具备立项资格的岗位接手。')
  }
  for(const a of work.alloc){
    if(onlyLostRoles&&allowed(target,P,I)&&s.projects.some(p=>p.id===a.project_id&&visible(p,target)))continue
    const holder=take(a,null,'alloc')
    const p=s.projects.find(p=>p.id===a.project_id)
    check(p&&(p.members.includes(holder)&&allowed(receiver,I)||p.manager===holder&&allowed(receiver,P)),
      '耗材须由所属项目的实施人员或项目经理接手。')
    const combined=s.alloc.find(other=>other.project_id===p.id&&other.sku===a.sku&&other.holder===holder)
    if(combined){
      check(!combined.pending,'接手人有同类余料待审，请先办结。')
      combined.qty+=a.qty
      a.qty=0
    }else a.holder=holder
  }
  for(const t of work.work){
    const issuer=t.issuer===target.id
    const p=s.projects.find(p=>p.id===t.project_id)
    const valid=v=>issuer?allowed(v,B)||allowed(v,P)&&p?.manager===v.id:
      (!p||visible(p,v))&&(!['回款到账','催收跟进'].includes(t.criterion)||allowed(v,H)||allowed(v,S)&&p?.owner===v.id)
    if(onlyLostRoles&&valid(target))continue
    const next=take(t,null,'work')
    check(next!==(issuer?t.assignee:t.issuer)&&valid(receiver),'任务接手人须有对应项目权限，且不能自行核验。')
    if(t.criterion==='设备归库'&&!issuer)check(false,'请先办结设备归库任务或由交办人处理。',409)
    if(issuer)t.issuer=next
    else t.assignee=next
    check(!s.tasks.some(v=>v!==t&&unfinished(v)&&v.assignee===t.assignee&&v.issuer===t.issuer&&v.title===t.title&&v.project_id===t.project_id&&v.bill_id===t.bill_id&&v.asset_sn===t.asset_sn),
      '接手人已有相同任务，请先核对。',409)
    t.revision++
    t.history.push({by:u.id,at:now,operation:'组织交接',from:target.id,target_user_id:next,status:t.status,note:'由'+target.name+'交给'+receiver.name})
    notify(s,[t.issuer,t.assignee],'交接','协作任务交接',t.title+' · '+target.name+' → '+receiver.name,now,id+'-task-'+t.id,{task_id:t.id})
  }
  for(const p of s.projects.filter(p=>!internal(p)&&p.initiator===target.id)){
    if(!onlyLostRoles||!allowed(target,S,P))p.released=distinct([...(p.released||[]),target.id])
  }
  return changed
}
function manifest(work){
  const tagged=Object.entries(work).flatMap(([k,rows])=>rows.map(row=>[k,row.id,row.revision,row.status,row.stage,row.step,row.next,
    row.progress,row.holder,row.qty,row.pending,row.amount,row.received,row.waived,row.due,row.changed,row.start,row.end,row.members]))
  return hash(JSON.stringify(tagged.sort((a,b)=>String(a).localeCompare(String(b)))))
}
const transferCounts=items=>[...new Set(items.map(x=>x.split('/')[0]))]
  .map(k=>groups[k]+' '+items.filter(x=>x.startsWith(k+'/')).length).join(' · ')

export function organization(ctx){
  const {s,u,d,now,id}=ctx
  permit(allowed(u,B,H))
  const operation=choice(d.operation,orgOps,'组织操作')
  const code=clean(d.target_user_id,'员工编号',40)
  check(availableId(code),'请使用字母、数字、下划线或短横线组成的工号。')
  const data={operation,target_user_id:code}
  if(d.reason)data.reason=clean(d.reason,'变更说明',300)
  if(operation==='入职'){
    const uid=code.toUpperCase()
    check(!s.users.some(v=>v.id.toUpperCase()===uid),'工号已使用，已停用的工号也不能复用。',409)
    const name=clean(d.employee_name,'员工姓名',40),dept=clean(d.dept,'部门',40)
    const jobs=roleSet(d.roles,u)
    const person={id:uid,name,dept,roles:jobs,initialComp:0}
    s.users.push(person)
    Object.assign(data,{target_user_id:uid,employee:name,dept,job_names:describe(jobs)})
    notify(s,[uid],'交接','欢迎加入 '+dept,'已开通'+describe(jobs)+'岗位权限，请使用个人账号办理业务。',now,id+'-welcome')
    return {title:'办理入职 · '+label(person),data,warning:'确认后开通独立账号。'+personalWarning}
  }
  const target=employed(s,code)
  check(target,'员工不存在或已停用，请刷新组织目录。',409)
  permit(target.id!==u.id&&(allowed(u,B)||!allowed(target,B,H)))
  const receiver=d.successor_id?employed(s,d.successor_id):null
  check(!d.successor_id||receiver&&receiver.id!==target.id,'请选择其他在职员工接手。')
  Object.assign(data,{employee:target.name,original:target.dept+' · '+describe(target.roles),revision:target.accessRevision||0})
  if(['设置代理','解除代理'].includes(operation)){
    const job=coverChange(ctx,target,receiver)
    const agent=employed(s,job.agent)
    const range=job.from+' 至 '+job.to
    Object.assign(data,{successor_id:agent.id,successor_name:agent.name,from:job.from,to:job.to,
      delegation_id:job.id,job_names:describe(job.roles)})
    const text=label(target)+' → '+label(agent)+' · '+describe(job.roles)+' · '+range
    notify(s,[job.principal,job.agent],'交接',operation,text,now,id+'-cover')
    return {title:operation+' · '+label(target),data,warning:'仅限共同岗位的审批和有权访问的协作任务。禁止自审、转委托和代签设备。'+personalWarning}
  }
  const work=responsibilities(s,target,now),prior=uncovered(s,now)
  const issues=blockers(work)
  check(!issues.length,issues.join(' '),409)
  const total=countsOf(work)
  const before=manifest(work)
  const move=operation==='调岗'
  if(move){
    const jobs=roleSet(d.roles||target.roles,u)
    const dept=d.dept?clean(d.dept,'部门',40):target.dept
    check(dept!==target.dept||describe(jobs)!==describe([...target.roles].sort()),'岗位与部门均未变更。')
    Object.assign(target,{roles:jobs,dept})
    Object.assign(data,{dept,job_names:describe(jobs)})
  }
  const transferred=moveResponsibilities(ctx,target,receiver,work,move)
  check(operation!=='工作交接'||transferred.length,'没有可交接的正式业务。')
  if(['停用','离职交接'].includes(operation))target.disabled=true
  assertCoverage(s,now,prior)
  target.accessRevision=(target.accessRevision||0)+1
  const receipt=transferCounts(transferred)
  const retained=work.applications.length?'原申请保留历史署名并按原审批链处理。':''
  if(receiver&&transferred.length)Object.assign(data,{successor_id:receiver.id,successor_name:receiver.name})
  Object.assign(data,{handover_summary:summaryOf(total),transferred:receipt||'无',manifest:before,
    project_names:distinct([...work.sales,...work.managed,...work.assigned,...work.initiated]).map(p=>p.name),
    receivables:!move||!allowed(target,S)?work.bills.reduce((n,b)=>n+outstanding(b),0):0,
    login_state:target.disabled?'停用账号并撤销所有会话':'原会话失效，需重新登录'})
  const text=label(target)+(data.successor_name?' → '+label(receiver):'')+' · '+(receipt||data.login_state)
  notify(s,[u.id,target.id,data.successor_id],'交接',operation,text,now,id+'-org')
  return {title:operation+' · '+label(target),data,warning:retained+personalWarning}
}
