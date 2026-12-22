import {agendaSteps} from './agenda.mjs'
import {goalReference} from './goal-plan.mjs'
import {recallPreference,preferenceProposal} from './preferences.mjs'
import {recallContext,resolveReference,saveTaskState,workList,resumeTask} from './agent-memory.mjs'
import {isImpact} from './decision.mjs'
import {snapshot} from './management.mjs'
import {bindActions,validateIntent} from './agent-guardrails.mjs'
import {quarterlyReport} from './travel-desk.mjs'
import {randomUUID} from 'node:crypto'
import {check,Problem,required,memoryText,permit} from './core.mjs'
import {claimIntent,personalOA} from './claim-input.mjs'
import {resolveInvoices} from './claim-files.mjs'
import {dispatch} from './agent.mjs'
import {accessAnswer,accessTopic,oaLookup} from './agent-access.mjs'
import {assistantText,historyFor,memoryFor} from './agent-context.mjs'
import {cancelPunch} from './agent-punch.mjs'
import {capabilityHelp} from './capabilities.mjs'
import {view} from './business.mjs'
import {chooseProject,toolNames} from './agent-tools.mjs'
import {pageBinding} from './agent-binding.mjs'
import {accessible,isDraft} from './agent-planner.mjs'
import {activeDraft,advancePlan,chatState,contextFor,editing,lookupTurn,planSteps,planSummary,resumeForm,resumeStep} from './agent-continuity.mjs'

// History is per user. The authority to confirm always belongs to one login.
const maxThreads=16,maxMessages=60
async function save(session,api,thread){
  if(thread.temporary)return
  try{await api.writeThread(session.historyOwner||session.user,thread)}
  catch(err){
    if(err.code===409){
      if(thread.pending)api.discard(session.user,session.id,thread.pending)
      thread.trip?.close()
      session.threads.delete(thread.id)
    }
    throw err
  }
}
function invalidateCard(session,api,thread,message){
  const context=thread.context
  finish(session,api,thread,message)
  if(activeDraft(context)){
    thread.context={paused:context}
    // Present only the existing recheck action. Never revive a confirmation
    // capability or automatically advance an interrupted plan on sign-in.
    const last=thread.rows.at(-1)
    if(!thread.temporary&&last?.message===message&&last.data?.action==='receipt')last.data.retryable=true
  }
}
// Refresh only changed private threads. Keep active callbacks and capabilities
// on the login that created them. Opening another tab must never mutate storage.
export async function restoreChats(session,api){
  const list=session.threads??=new Map()
  const known=Object.fromEntries([...list.values()].filter(t=>!t.temporary&&t.revision!=null).map(t=>[t.id,t.revision]))
  const saved=new Map((await api.readThreads(session.historyOwner||session.user,known)).map(t=>[t.id,t]))
  for(const [id,revision] of Object.entries(known)){
    const current=list.get(id)
    if(current?.busy||current?.revision!==revision||saved.get(id)?.revision===revision)continue
    if(current.pending)api.discard(session.user,session.id,current.pending)
    current.trip?.close()
    list.delete(id)
    if(!saved.has(id)&&session.active===id)delete session.active
  }
  for(const thread of saved.values()){
    if(list.has(thread.id)||!thread.rows)continue
    if(thread.pending)invalidateCard(session,null,thread,'会话已切换或重连，原确认卡已失效，请重新核对')
    list.set(thread.id,thread)
  }
}
const editingThreads=new WeakMap()
function lockThread(session,api,thread){
  let locks=editingThreads.get(api)
  if(!locks)editingThreads.set(api,locks=new Set())
  const id=session.user+'/'+thread.id
  check(!thread.busy&&!locks.has(id),'上一条需求还在执行，请稍候。',409)
  locks.add(id)
  thread.busy=true
  return ()=>{thread.busy=false;locks.delete(id)}
}
export async function decideChat(session,api,d,confirm){
  await restoreChats(session,api)
  const token=d.confirm_card_id
  const thread=token&&[...session.threads.values()].find(t=>t.pending===token)
  const unlock=thread&&lockThread(session,api,thread)
  try{
    const result=confirm?await api.confirm(session.user,session.id,d):api.discard(session.user,session.id,token)
    await completeChat(session,api,token,confirm?result:undefined)
    return result
  }finally{unlock?.()}
}
const notice=reply_to_user=>({action:'notice',intent:'notice',reply_to_user,missing_slots:[],need_human_confirm:false,permission_passed:true,tool_call:null})
const denied=err=>({...notice(err.message),intent:'blocked',permission_passed:false})
function find(session,id){
  const thread=session.threads?.get(id)
  check(thread,'找不到本次登录下的对话，请新建对话。',404)
  return thread
}
function finish(session,api,thread,text,committed=false,receipt){
  if(!thread.pending)return
  const m=thread.rows.find(x=>x.data?.card?.confirm_card_id===thread.pending)
  if(!committed)api?.discard(session.user,session.id,thread.pending)
  if(m){
    m.message=text
    m.data={action:'receipt',...m.data.action==='organization'||m.data.card?.action==='organization'?{privateOrg:true}:{},trace:m.data.trace,mode:m.data.mode,provider:m.data.provider,link:m.data.link,committed}
    if(receipt?.committed&&['taskCreate','taskUpdate','taskVerify'].includes(receipt.action)){
      const rows=receipt.data.assignments||[receipt.data]
      m.data.link='assignments'
      m.data.itemAction='assignment'
      m.data.items=rows.map(v=>({id:v.task_id,name:v.task_title,text:v.task_id+' · '+(v.target_name||v.assignee_name)}))
    }
  }
  delete thread.pending
  delete thread.expires
  delete thread.context
}
async function expirePending(session,api,now){
  for(const thread of session.threads?.values()||[]){
    if(!thread.busy&&thread.expires<=now){
      invalidateCard(session,api,thread,'这张确认卡已过期，尚未提交。请重新核对。')
      await save(session,api,thread)
    }
  }
}
export function closeTemporary(session,api,id){
  const thread=find(session,id)
  check(thread.temporary,'只能退出临时对话。',403)
  check(!thread.busy,'请先停止正在处理的请求。',409)
  finish(session,api,thread,'临时对话已结束。')
  thread.trip?.close()
  session.threads.delete(id)
  if(session.active===id)delete session.active
}
async function make(session,api,title,now,temporary=false){
  const list=session.threads??=new Map()
  for(const thread of list.values())if(thread.temporary&&!thread.busy)closeTemporary(session,api,thread.id)
  // Unfinished work is protected independently of the recent-chat limit.
  const completed=[...list.values()].filter(x=>!x.temporary&&!x.busy&&!x.pending&&!x.trip&&!saveTaskState(x)&&x.revision!=null)
  if(!temporary&&completed.length>=maxThreads){
    for(const oldest of completed.sort((a,b)=>a.at-b.at).slice(0,completed.length-maxThreads+1)){
      if(await api.removeThread(session.historyOwner||session.user,oldest.id,oldest.revision))list.delete(oldest.id)
    }
  }
  const thread={id:randomUUID(),temporary,title:memoryText(title).slice(0,36),at:now,rows:[]}
  list.set(thread.id,thread)
  session.active=thread.id
  return thread
}
// Deletion is an explicit account setting. Invalidate matching previews on
// all live logins of that account, including tokens absent from a restored tab.
export async function forgetConversations(session,sessions,api,change){
  permit(change.confirmed===true)
  await restoreChats(session,api)
  const all=change.action==='clearPersonal'
  const ids=all?change.ids:[change.id]
  check(Array.isArray(ids)&&new Set(ids).size===ids.length,'请核对要清除的对话。')
  for(const id of ids)check(typeof id==='string'&&!find(session,id).temporary,'请在当前临时对话中退出。')
  if(all)check([...session.threads.values()].every(t=>t.temporary||ids.includes(t.id)),'对话列表已变化，请重新核对。',409)
  const targets=[]
  for(const login of sessions.values()){
    if(login.user!==session.user)continue
    for(const id of ids){
      const thread=login.threads.get(id)
      if(!thread)continue
      check(!thread.busy,'请先停止正在处理的任务。',409)
      targets.push([login,thread])
    }
  }
  for(const [,thread] of targets)thread.busy=true
  try{
    await api.removeHistory(session.historyOwner||session.user,ids,all,session.user)
    for(const [login,thread] of targets){
      finish(login,api,thread,'原对话已删除。')
      thread.trip?.close()
      login.threads.delete(thread.id)
      if(login.active===thread.id)delete login.active
    }
  }finally{for(const [,thread] of targets)thread.busy=false}
}
export async function listChats(session,api,now){
  await restoreChats(session,api)
  await expirePending(session,api,now)
  return [...(session.threads?.values()||[])].filter(t=>t.rows.length&&!t.temporary).sort((a,b)=>b.at-a.at).map(({id,title,at,pending,trip,revision})=>({id,title,at,revision,pending:!!pending||!!trip?.grant&&!trip.grant.signal.aborted}))
}
export async function readChat(session,api,id,now){
  await restoreChats(session,api)
  const thread=find(session,id)
  await expirePending(session,api,now)
  // Hide old prompt echoes on read without changing stored history.
  return {id,...thread.temporary?{temporary:true}:{},...chatState(thread),rows:thread.rows.map(row=>{
    if(row.user||row.data?.trip||row.data?.mode!=='model'||assistantText(row.message))return row
    const message='这条历史回复未能正确显示，请重新发送需求。'
    return {...row,message,data:{...row.data,reply_to_user:message}}
  })}
}
function add(thread,q,data,now){
  thread.at=now
  const message=memoryText(q,data.fields?.voucher)
  if(!thread.rows.length&&message!==q)thread.title=memoryText(thread.title,data.fields?.voucher).slice(0,36)
  thread.rows.push({user:true,message},{message:data.reply_to_user,data})
  if(thread.rows.length>maxMessages){
    const start=thread.pending&&thread.rows[1]?.data?.card?.confirm_card_id===thread.pending?2:0
    thread.rows.splice(start,thread.rows.length-maxMessages)
  }
  if(data.card){
    thread.pending=data.card.confirm_card_id
    thread.expires=data.card.expires
  }
  return {...data,...chatState(thread),...thread.temporary?{temporary:true}:{},conversation_id:thread.id}
}
export async function completeChat(session,api,token,receipt){
  if(!token)return
  for(const thread of session.threads?.values()||[]){
    if(receipt?.action==='reminder'&&receipt.committed){
      const {type,source,recipient,note}=receipt.data
      let updated=false
      for(const row of thread.rows){
        const reminders=row.data?.reminders
        const sent=reminders?.find(x=>!x.sent&&x.type===type&&x.id===source&&x.recipient===recipient&&x.text===note)
        if(!sent)continue
        sent.sent=true
        if(reminders.every(x=>x.sent)){
          row.message=row.message.replace('尚未发送。请逐条核对并确认。','已确认发送。')
          row.data.reply_to_user=row.message
        }
        updated=true
      }
      if(updated)await save(session,api,thread)
      continue
    }
    if(thread.pending!==token)continue
    const text=receipt?receipt.title+' · '+(receipt.status||'已登记')+(receipt.apply_id?'\n单据编号 '+receipt.apply_id:''):'已取消这次办理，没有提交。'
    const goalRef=thread.context?.goalRef
    const plan=advancePlan(thread.context,receipt)
    finish(session,api,thread,text,!!receipt,receipt)
    if(goalRef?.user===session.user&&receipt?.committed&&receipt.action==='taskCreate'&&thread.rows.at(-1)?.data?.action==='receipt'){
      const assigned=receipt.data.assignments.filter(t=>goalRef.ids.includes(t.project_id))
      if(assigned.length)thread.rows.at(-1).data.trackGoal={projects:goalRef.ids,tasks:assigned.map(t=>t.task_id)}
    }
    if(plan)thread.context={plan,taskAt:receipt.confirmed_at}
    else if(receipt?.committed&&['taskCreate','taskUpdate','taskVerify'].includes(receipt.action)){
      // Keep only the ordered task references. New turns re-read audience and state.
      const taskIds=receipt.data.assignments?.map(v=>v.task_id)||[receipt.data.task_id]
      thread.context={goalRef,memory:{user:session.user,action:'taskQuery',fields:{},at:receipt.confirmed_at,taskIds}}
    }
    await save(session,api,thread)
  }
}
export async function attachPreview(session,api,id,card,action,fields,now){
  await restoreChats(session,api)
  await expirePending(session,api,now)
  const thread=id?find(session,id):await make(session,api,card.title,now)
  const unlock=lockThread(session,api,thread)
  try{return await replaceDraft(session,api,thread,card,action,fields,now)}
  finally{unlock()}
}
async function replaceDraft(session,api,thread,card,action,fields,now){
  thread.trip?.close()
  delete thread.trip
  const plan=activeDraft(thread.context)?.action===action?thread.context?.plan:undefined
  const goalRef=action==='taskCreate'?thread.context?.goalRef:undefined
  finish(session,api,thread,'已生成新版本，原卡片已失效。')
  const out={...notice('请核对以下内容，点击确认后才会办理。'),action,form:action,fields,card,need_human_confirm:true,
    trace:[{tool:action,label:toolNames[action]||card.title,status:'待确认'}]}
  thread.context={action,fields,pending:true,plan,goalRef,project:fields.project_id,taskAt:now}
  const response=add(thread,'核对'+card.title,out,now)
  await save(session,api,thread)
  return response
}
function resolveChoice(prev,d,q){
  let id=d.choice
  const choices=prev?.choices||[]
  if(!id&&choices.length){
    const ordinal=q.trim().match(/^(?:选|要)?第?([一二两三四五六七八九1-9])(?:个|条|项|家)?[。！]?$/)
    if(ordinal){
      const i=Number(ordinal[1])||'零一二三四五六七八九'.indexOf(ordinal[1].replace('两','二'))
      id=choices[i-1]?.id
    }else{
      const hits=choices.filter(x=>x.company&&q.includes(x.company)||q===x.name||['target_user_id','employee_id','successor_id'].includes(prev.choiceSlot)&&(q===x.id||q===x.name?.split(' · ')[0])||prev.choiceSlot==='project_id'&&(q===x.id||q===x.name?.split(' · ')[0])||x.phone&&q.includes(x.phone.slice(-4)))
      if(hits.length===1)id=hits[0].id
    }
  }
  if(!id)return
  check(choices.some(x=>x.id===id),'选择卡已更新，请重新查询。',409)
  const k=prev.choiceSlot||(prev.action==='staff'?'employee_id':prev.action==='init'?'customer_id':prev.action==='withdraw'?'apply_id':'project_id')
  const fields=structuredClone(prev.fields)
  if(prev.action==='taskCreate'&&fields.assignments&&prev.choiceIndex!=null)fields.assignments[prev.choiceIndex][k]=id
  else if(k==='members')fields.members[prev.choiceIndex]=id
  else fields[k]=id
  return {action:prev.action,fields,remaining:prev.remaining}
}
export async function travelDecision(session,api,d,now){
  await restoreChats(session,api)
  const thread=find(session,d.conversation_id)
  check(thread.trip,'本次登录没有这张差旅授权卡。',404)
  check(!thread.busy&&['allow-once','reject'].includes(d.decision),'请使用当前对话的授权卡。',409)
  const unlock=lockThread(session,api,thread)
  try{
    const allowed=d.decision==='allow-once'
    const result=await thread.trip.decide(d.id,allowed)
    const response=add(thread,allowed?'允许一次':'拒绝',result,now())
    await save(session,api,thread)
    return response
  }finally{unlock()}
}
const fileIntents={invoice:'提交费用报销',contract:'提交项目合同',accept:'提交验收单',customer:'新增客户',policy:'发布制度',photo:'添加现场照片'}
export async function agentTurn({meter,readOperations,session,api,d,s,u,now,key,provider,vectorKey,isDemo,loadFiles,travel,readAudit,attachment,findInvoice,preparePolicy,cancel,runHarness,renderFile,keepFile}){
  const attached=d.invoices!==undefined
  if(attached)check(travel&&u.id===travel.uid&&Array.isArray(d.invoices)&&d.invoices.length,'请先切换到本人差旅身份上传。',403)
  const files=attached?resolveInvoices(session,d.invoices):[]
  const q=required((typeof d.message==='string'?d.message.trim():d.message)||fileIntents[attachment?.kind]||(files.length?'差旅报销':d.choice?'选择':''),'业务需求',4000)
  await restoreChats(session,api)
  const id=d.new_turn?null:(d.conversation_id||session.active)
  await expirePending(session,api,now)
  const current=id?find(session,id):null
  if(current&&d.chat_revision!=null)check(current.revision===d.chat_revision,'对话已在其他窗口更新，请刷新后继续。',409)
  check(!current||!d.temporary||current.temporary,'请先开启新的临时对话。')
  const scope=view(s,u.id,now)
  const requested=!attached&&!attachment&&!d.choice&&!d.trip_turn&&!current?.trip&&!d.temporary&&!current?.temporary?
    resumeTask(session,u,scope,q,d,now,current):undefined
  const existing=requested?.thread||current
  const restoring=!!requested?.thread
  const binding=d.page_context==null?undefined:pageBinding(d.page_context,view(s,u.id,now),u)
  const guarded=accessAnswer({q,s,u,now,travel},accessTopic(existing?.rows))
  const business=restoring||!!attachment||!attached&&!existing?.trip&&isImpact(q)||!existing?.trip&&!attached&&!personalOA(q)&&
    (binding?.type||existing?.context?.project||activeDraft(existing?.context)?.fields?.attachment||existing?.context?.plan&&resumeStep(q)||
      /任务|交办|TK-|项目|公共费用|公司公共|办公|招待|同意|驳回|校正|打款凭证|REQ-/i.test(q)||chooseProject(s,u,q).length>0)
  const thread=existing||await make(session,api,!guarded&&travel&&!business&&(attached||claimIntent(q))?'差旅报销 · '+q.replace(/[a-zA-Z0-9_-]{4,}/g,'…').slice(0,26):q,now,d.temporary===true)
  session.active=thread.id
  const unlock=lockThread(session,api,thread)
  try{
    meter?.begin(thread,q,d.choice)
    if(restoring)meter?.remember('resume')
    if(d.trip_turn)check(d.trip_turn===thread.trip?.turnId,'这张行程卡已更新，请使用最新一张。',409)
    if(requested?.notice)return add(thread,q,{...notice(requested.notice),tasks:requested.tasks},now)
    if(guarded)return add(thread,q,guarded,now)
    const period=!attachment&&!attached&&!d.choice&&!thread.trip&&q.match(/^(?:打开|查看|查一下|看看)?\s*(今天|近\s*(?:7|30)\s*天)?\s*(?:Agent|助手|办公助手|系统)?\s*运行(?:情况|概览|中心|统计)[。？?！!]*$/i)
    if(period){
      if(!readOperations)return add(thread,q,denied({message:'当前身份无法查看运行中心。'}),now)
      const days=period[1]==='今天'?1:/30/.test(period[1])?30:7
      return add(thread,q,{...notice(await readOperations(days)),privateOps:true,link:'operations'},now)
    }
    if(restoring&&thread.context?.paused)thread.context=thread.context.paused
    const original=thread.context,draft=activeDraft(original)
    let prev=contextFor(original,q,d,attachment)
    const detached=d.page_context===null&&!restoring
    if(detached&&!d.choice&&!editing(q))prev=draft?.missing?.length?draft:undefined
    const pref=!attachment&&!attached&&!d.choice&&!thread.trip&&preferenceProposal(q,u)
    if(pref)return add(thread,q,{...notice(pref.reply_to_user),preference:thread.temporary?undefined:pref.preference,
      ...thread.temporary?{reply_to_user:'临时对话不会读取或保存偏好。'}:{}},now)
    const pageHelp=binding&&/^(?:这里|本页|这个页面|当前页面)(?:可以|能)(?:做|办|办理)什么[？?]?$/.test(q)
    if(!attachment&&!attached&&!d.choice&&!thread.trip){
      const help=capabilityHelp(pageHelp?(binding.section||binding.label)+'可以做什么':q,u,()=>view(s,u.id,now))
      if(help)return add(thread,q,{...notice(help.reply_to_user),...help,mode:'local'},now)
    }
    if(!attached&&!d.choice&&cancelPunch(q)){
      if(draft?.action==='checkin'||draft?.action==='attendance'&&draft.fields?.apply_type==='补签'){
        finish(session,api,thread,'已取消打卡。')
        delete thread.context
      }
      return add(thread,q,notice('已停止本次打卡，已登记的考勤记录保持不变。'),now)
    }
    if(!attached&&!attachment&&!d.choice&&!d.trip_turn&&travel){
      if(/^(?:打开|查看|我的)?(?:原\s*OA\s*)?(?:差旅)?发票夹[。！!]*$/i.test(q)){
        if(u.id!==travel.uid)return add(thread,q,denied({message:'发票夹仅限绑定的个人身份。'}),now)
        return add(thread,q,{...notice('可选择已保存的个人票据，或上传新票据。'),invoiceFolder:true,privateOA:true},now)
      }
      const report=await quarterlyReport(q,thread,session,u,travel,cancel)
      if(report)return add(thread,q,{...notice(report.reply_to_user),...report,privateOA:true,action:'quarterly'},now)
    }
    const ordinal=q.match(/^(?:选)?第?([一二三四五六七八九1-9])(?:个|张|笔)?$/)
    const picked=thread.trip?.phase==='pick'&&ordinal&&thread.trip.options?.[(+ordinal[1]||'零一二三四五六七八九'.indexOf(ordinal[1]))-1]
    const isClaim=attached||/^EX-/.test(picked)||claimIntent(q,thread.trip?.kind)
    if(travel&&!business&&!d.choice&&(isClaim||travel.wants(q,thread.trip?.phase))){
      const kind=isClaim?'claim':'trip',label=isClaim?'差旅报销':'出差申请'
      const target=s.users.find(p=>p.id===travel.uid&&!p.disabled)
      if(!target||u.id!==target.id){
        // The legacy OA protocol uses 'switch' for a missing personal binding.
        // A read must never carry a target identity or a switch button.
        if(!attached&&oaLookup(q)){
          return add(thread,q,{...denied({message:'当前账号没有绑定可查询的本人 OA。无法核实个人差旅单据，请联系系统管理员确认本人的访问权限。'}),
            action:'travel',trip:{phase:'switch',readOnly:true}},now)
        }
        return add(thread,q,{...notice(target?'当前是'+u.name+'的演示身份。'+label+'使用本机绑定的个人 OA，请切换到'+target.name+'后继续。':'没有匹配的个人 OA 工作区。'),
          action:'travel',trip:{phase:'switch',switchTo:target?.id,name:target?.name}},now)
      }
      if(thread.pending)finish(session,api,thread,'已切换到'+label+'，上一张卡片已失效。')
      delete thread.context
      const ref=thread.trip?.kind==='trip'&&kind==='claim'&&/^(?:(?:帮我|给我|准备|我要)?(?:差旅)?报销(?:这趟|这一趟|这张|这次)?|这趟报了)[。！!]?$/.test(q)&&!files.length?thread.trip.lastNo:null
      if(thread.trip&&thread.trip.kind!==kind){
        thread.trip.close()
        delete thread.trip
      }
      thread.trip??=travel.create(session,thread,u,kind)
      const result=await thread.trip.run(ref?'准备报销 '+ref:/^EX-/.test(picked)?'查最新进度 '+picked:q,{key,provider,meter,runHarness},files)
      return add(thread,q+(files.length?'\n已附 '+files.length+' 笔票据或清单明细':''),result,now)
    }
    if(thread.trip){thread.trip.close();delete thread.trip}
    if(/^(?:取消|放弃|算了|不用了|别提交|停止)(?:本次|这次|这个)?(?:申请|草稿|办理|操作)?[！。!]*$/.test(q)){
      finish(session,api,thread,'已取消这张卡片。')
      delete thread.context
      return add(thread,q,notice('已停止本次办理，没有提交新单据。'),now)
    }
    const queued=original?.plan
    if(queued&&/^取消(?:后续|剩余)(?:步骤|任务|安排)[！。!]*$/.test(q)){
      delete original.plan
      return add(thread,q,notice('已取消后续步骤，已确认的业务保持不变。'),now)
    }
    const replacement=queued&&q.match(/^(?:把)?(?:后续|下一步)(?:改成|改为|换成)(.+)$/)
    if(replacement){
      const index=queued.index+(queued.ready?0:1)
      const steps=planSteps(replacement[1],true)?.steps
      if(!steps?.length||steps.some(x=>!accessible(u,x.action))||index+steps.length>16)
        return add(thread,q,notice('请明确要替换的后续业务，原步骤已保留。'),now)
      queued.steps.splice(index,queued.steps.length,...steps)
      return add(thread,q,notice('后续安排已改为'+steps.map(x=>toolNames[x.action]).join('、')+'，每一步仍需单独核对。'),now)
    }
    const next=queued?.ready&&(restoring||resumeStep(q))&&!attachment&&!d.choice
    const resume=draft&&!next&&!d.choice&&!attachment&&(restoring||resumeForm(q)||queued&&resumeStep(q))
    if(resume){
      if(thread.pending&&!restoring)return add(thread,q,notice('请点击上方确认卡里的“确认办理”。单独发送文字不会提交。'),now)
      if(thread.pending)invalidateCard(session,api,thread,'已重新核对，旧确认卡失效。')
      prev=structuredClone(draft)
      if(prev.fields.attachment){
        try{await loadFiles(prev.fields)}
        catch(err){
          if(!(err instanceof Problem))throw err
          delete prev.fields.attachment
          prev.missing=[...new Set([...prev.missing||[],'attachment'])]
        }
      }
    }
    const decision=(prev?.action==='review'&&prev.missing?.includes('decision')||binding?.type==='request'&&!thread.pending)&&/^同意[。！!]*$/.test(q)
    const resumePunch=!attachment&&!d.choice&&!thread.pending&&prev?.action==='checkin'&&prev.missing?.includes('lat')&&
      /^(?:定位|重新定位|获取定位|获取地址|允许定位|授权定位|允许|继续|继续办理|同意|确认|确认办理|提交|确认提交)[。！!]*$/.test(q)
    if(!next&&!decision&&!resumePunch&&/^(?:确认|同意|确认办理|提交|确认提交|直接提交|帮我提交|继续)[。！!]*$/.test(q)){
      return add(thread,q,notice(thread.pending?'请点击上方确认卡里的“确认办理”。单独发送文字不会提交。':'还没有待确认的卡片。请先补齐办理信息。'),now)
    }
    // Revalidate an incomplete form against today's view. The old bubble
    // may be stale, or may already have rolled out of the message window.
    let selection=resume||resumePunch?{action:prev.action,fields:structuredClone(prev.fields)}:
      !attachment&&(d.choice||!key||provider==='local'||prev?.action?.startsWith('task')||['organization','handoverCheck','impactPreview','changeSummary','dataSource'].includes(prev?.action)||prev?.choiceSlot==='apply_id'||prev?.choiceSlot==='project_id'||prev?.action==='checkin')?resolveChoice(prev,d,q):undefined
    if(requested?.tracking)selection={action:'goalPlan',fields:{project_ids:requested.tracking}}
    const retry=restoring&&original?.retry?.report
    if(retry&&!selection&&!next&&!attachment)selection={action:'createReport',replayReport:true,fields:structuredClone(retry)}
    if(d.rebuild_report){
      check(!next&&!resume&&!selection&&!attachment&&!d.choice&&!restoring,'请单独重新生成汇报。')
      const spec=thread.rows.findLast(row=>row.data?.download?.kind==='report'&&row.data.download.rev===d.rebuild_report)?.data.download
      check(spec,'原汇报不在本对话中，请重新说明汇报范围。',404)
      const {rev,kind,...fields}=spec
      if(fields.project_ids)fields.project_ids=fields.project_ids.split(',')
      selection={action:'createReport',replayReport:true,fields}
    }
    if(!selection&&!d.choice&&!binding&&!detached&&!attachment&&!next&&!resume){
      selection=resolveReference(q,original,scope,u,now)
      if(selection)meter?.remember('reference')
    }
    const sim=isImpact(q)
    const approvals=!sim&&!selection&&!attachment&&!next?bindActions(q):undefined
    const refusal=!sim&&!next&&(validateIntent(q)||approvals?.issue)
    if(refusal){
      if(draft?.action==='review'&&/不要|先不|取消|别|暂不|不同意/.test(q)){
        finish(session,api,thread,'本次审批已取消，原卡片已失效。')
        delete thread.context
      }
      return add(thread,q,notice(refusal))
    }
    const focus=original?.memory?.user===u.id?original.memory.agenda:undefined
    let agenda
    if(!next&&!attachment&&!selection&&!approvals&&!draft){
      try{
        let ids=focus
        if(!existing&&Array.isArray(d.focus_ids)&&d.focus_ids.length){
          ids=scope.attention.filter(a=>a.ready&&a.enabled&&!a.snoozed).slice(0,3).map(a=>a.id)
          check(ids.length===d.focus_ids.length&&ids.every((id,i)=>id===d.focus_ids[i]),'今日关注已更新，请先查看工作清单。',409)
        }
        if(ids)agenda=agendaSteps({q,ids,scope,u,now})
      }catch(err){
        if(!(err instanceof Problem))throw err
        return add(thread,q,err.code===403?denied(err):notice(err.message),now)
      }
    }
    let plan=next?{...queued,ready:false}:!sim&&!selection&&!attachment?approvals||agenda||planSteps(q):undefined
    if(plan?.steps.some(x=>!accessible(u,x.action)))
      return add(thread,q,{...notice('当前身份无法办理全部步骤，请按权限分别办理。'),intent:'blocked',permission_passed:false},now)
    const step=plan?.steps[plan.index]
    if(step?.agendaFields)selection={action:step.action,fields:structuredClone(step.agendaFields)}
    const question=requested?.tracking?'重新核查结项计划':step?.text||restoring&&original?.retry?.text||q
    const source=next?queued.ref&&pageBinding(queued.ref,view(s,u.id,now),u):resume?undefined:binding
    if(step)prev=undefined
    const history=key&&!selection&&!detached&&!step&&provider!=='local'?historyFor(thread.rows,u.id):[]
    const earlier=history.length?memoryFor(thread.rows,view(s,u.id,now),u):[]
    const pending=thread.pending
    const resuming=restoring&&original?.retry
    const completed=new Set(resuming?.completed)
    let goalAction=resuming?.action
    const onCompleted=(name,goal)=>{
      if(accessible(u,name))completed.add(name)
      if(goal)goalAction=goal
    }
    let response,preview
    try{
      const previewDraft=async(form,fields)=>{
        cancel?.throwIfAborted()
        const data={...fields}
        const docs=await loadFiles(data)
        if(form==='policy')await preparePolicy(data)
        cancel?.throwIfAborted()
        preview=await api.preview(u.id,session.id,form,data,docs,s,thread.temporary?undefined:meter?.id)
        if(cancel?.aborted)api.discard(u.id,session.id,preview.confirm_card_id)
        return preview
      }
      const prefs=thread.temporary?null:await recallPreference(api,u)
      response=await dispatch({meter,q:question,readCheckpoint:id=>api.readCheckpoint?.(u.id,id),renderFile,keepFile,temporary:thread.temporary,goalRef:detached?undefined:original?.goalRef,cancel,resuming:!!resuming,onCompleted,preferences:prefs?.enabled?prefs.values:undefined,work:thread.temporary?[]:workList(session,u,scope,thread),runHarness,earlier,binding:source,context:prev,history,selection,s,u,now,key,provider,vectorKey,isDemo,previewDraft,readAudit,attachment,findInvoice,
        expectedAction:step?.action,interruption:!!resuming||!!draft&&!attachment&&!selection&&lookupTurn(question)})
      cancel?.throwIfAborted()
      if(resuming&&response.permission_passed&&resuming.completed?.length)
        response.trace.unshift({tool:'resume',label:'恢复任务并复核原步骤',status:'已重新查询'})
      if(response.proposedPlan){
        plan??=response.proposedPlan
        delete response.proposedPlan
      }
      if(pending&&pending!==thread.pending)response=notice('原确认卡状态已变化，请查看办理结果后重试。')
      if(response.permission_passed&&attachment?.warnings?.length)response.notice=[response.notice,...attachment.warnings].filter(Boolean).join('。')
    }catch(err){
      if(cancel?.aborted){
        response=notice('已停止本次处理，未提交新单据。')
        if(!thread.temporary&&!original?.pending&&!draft&&!queued&&!attachment&&!d.choice&&!attached&&
            /查询|查一下|帮我查|汇报|经营|统计|对比|有没有|多少|任务|逾期|风险/.test(question)&&
            !/凭证|流水号|密钥|token|API|地址|银行卡|提交|批准|驳回|打款|撤回/i.test(question)){
          // A checkpoint holds the instruction and tool names, never results
          // or execution authority. Replay rereads all affected records.
          const action=goalAction||[...completed][0]||'findMyWork'
          thread.context={...original,taskAt:now,retry:{action,text:question,completed:[...completed]}}
          if(completed.size)response.reply_to_user+=' 已保留已核对的步骤，继续时会重新查账。'
          response.retryable=true
        }
        return add(thread,q,response,now)
      }
      if(!(err instanceof Problem))throw err
      response=err.code===403?denied(err):notice(err.message)
    }finally{
      if(preview&&preview.confirm_card_id!==response?.card?.confirm_card_id)api.discard(u.id,session.id,preview.confirm_card_id)
    }
    const {action,fields={},missing_slots,remaining,choiceSlot,choiceIndex}=response
    if(response.permission_passed&&draft&&action===draft.action&&(resume||prev?.action===action&&prev.fields))meter?.remember('draft')
    const project=fields.project_id||response.project_id
    const preparing=!!response.form||isDraft(action)&&!!missing_slots.length
    const context={action,fields,missing:missing_slots,remaining,project,pending:preparing,choiceSlot,choiceIndex,
      choices:missing_slots.length?(response.choices||response.matches||[]):[]}
    if(response.goalPlan)context.goalRef=goalReference(response.goalPlan,u.id)
    else if(!detached&&original?.goalRef&&['taskCreate','taskQuery','taskUpdate','taskVerify','notice'].includes(action))context.goalRef={...original.goalRef,
      selecting:action==='notice'&&/具体序号|核对序号|请逐项指定序号|哪些序号/.test(response.reply_to_user)}
    if(response.permission_passed&&preparing){
      // Only a new form supersedes the pending version. Reads do not extend
      // the original expiry, consume the token, or change the saved fields.
      finish(session,api,thread,'已开始新的核对，这张卡片已失效。')
      context.taskAt=now
      context.plan=plan||(!queued?.ready&&draft?.action===action?queued:undefined)
      if(context.plan)response.plan=planSummary(context.plan)
      thread.context=context
    }else if(response.permission_passed&&thread.context===original){
      if(!detached)context.project??=source?.project_id||draft?.project
      if(draft){
        const {plan:_,draft:ignored,...saved}=draft
        context.draft=saved
      }
      context.plan=queued
      if(original?.paused)context.paused=original.paused
      if(!restoring&&original?.retry&&!(original.retry.report&&response.download?.kind==='report'))context.retry=original.retry
      if(response.retryReport){
        context.retry={action:'createReport',report:response.retryReport,completed:response.lookups||[]}
        delete response.retryReport
        context.taskAt=now
      }
      if(draft||queued)context.taskAt=original?.taskAt
      context.memory=recallContext(response,detached?undefined:original?.memory,u,now)
      thread.context=context
    }
    if(!thread.temporary&&response.basis&&!response.changes?.blocked&&
        ['projectInfo','managementBrief','changeSummary','flow','dataSource','paymentStatus','risks'].includes(action)){
      const id=response.basis.project_id
      if(id||['managementBrief','changeSummary'].includes(action)||fields.all_projects&&!fields.stage_filter&&!fields.mine&&!fields.public_only)
        await api.writeCheckpoint?.(u.id,id||'*',snapshot(scope,u,now,id))
    }
    return add(thread,next?'继续下一步 · '+question:q,response,now)
  }finally{
    try{if(thread.rows.length)await save(session,api,thread)}
    finally{unlock()}
  }
}
