import {taskDate} from './task-input.mjs'
import {B,P,allowed,check,permit,day,cn,number,choice} from './core.mjs'
import {resolveDateTime} from './business-input.mjs'
import {alertRules} from './attention.mjs'

const kinds={
  signin:/上班|未签到|缺签|签到|打卡/,schedule:/排期|请假冲突/,progress:/进度|汇报/,
  budget:/预算|成本/,contact:/客户|回访/,receivable:/应收|尾款|回款|收款/,
  asset:/设备|归还|归库/,payout:/打款|报销/,approval:/审批/,task:/任务|交办/,stock:/库存|耗材/
}
export function agendaFor(scope,work=[]){
  const privateRows=work.map(t=>({id:t.id,thread_id:t.id,kind:t.stage,link:'chat',priority:6,
    detail:[t.label,t.project,t.subject].filter(Boolean).join(' · '),advice:t.action==='goalPlan'?'重新核查最新业务记录':'继续上次的工作'}))
  return [...scope.attention,...privateRows]
}
export function workAgenda(d,{scope,u,work}){
  const company=d.scope==='company'
  if(company)permit(allowed(u,B))
  if(d.settings){
    const cfg=company?scope.reminderSettings.company:scope.reminderSettings.personal
    const setting=v=>v.enabled===false?'已关闭':v.companyEnabled===false?'公司已关闭':v.frequency
    const display=v=>v.label+' · '+setting(v)+(v.unit?' · '+v.threshold+' '+v.unit:'')+(v.earliest&&v.earliest!=='00:00'?' · 最早 '+v.earliest:'')+(v.recipients?' · '+v.recipients.join('、'):'')
    const quiet=([a,b])=>!a||a===b?'未设置':a+' 至 '+b
    return {link:'agenda',settings:company?'company':'personal',reply_to_user:[company?'公司提醒规则':'我的提醒设置','公司免打扰 '+quiet(scope.reminderSettings.companyQuiet),
      ...company?[]:['个人免打扰 '+quiet(cfg.quiet)],...cfg.rules.map(display)].join('\n')}
  }
  const limit=number(d.limit??10,'显示条数',1,50)
  if(d.rule)choice(d.rule,Object.keys(alertRules),'提醒类别')
  const rows=agendaFor(scope,work).filter(v=>(!d.event_id||d.event_id===v.id)&&(!d.rule||v.rule===d.rule)&&(!d.snoozed_only||v.snoozed)&&(!d.alerts_only||v.ready&&v.enabled&&!v.snoozed))
  if(d.event_id&&!rows.length)return {link:'agenda',agenda:[],reply_to_user:'原事项已处理或清单已变化，请重新查看工作清单。'}
  const agenda=rows.slice(0,limit)
  const lead=(d.snoozed_only?'稍后提醒':d.alerts_only?'当前预警':'我的工作清单')+'共 '+rows.length+' 项'+(rows.length>limit?'，列出前 '+limit+' 项':'')+'。'
  return {link:'agenda',agenda,agenda_total:rows.length,reply_to_user:[lead,...agenda.map((v,i)=>
    (i+1)+'. '+[v.kind,v.project,v.detail,v.owner,v.advice,v.snoozed?'已延至 '+v.until.replace('T',' '):''].filter(Boolean).join(' · '))].join('\n')}
}

export function countValue(s){
  if(/^\d+$/.test(s))return Number(s)
  const digit=v=>'零一二三四五六七八九'.indexOf(v.replace('两','二'))
  const [a,b]=s.split('十')
  if(b===undefined)return digit(a)
  return (a?digit(a):1)*10+(b?digit(b):0)
}
export const ordinal=q=>{
  const v=q.match(/第\s*([一二两三四五六七八九十\d]+)\s*(?:个|件事?|项|条)/)?.[1]
  return v?countValue(v)-1:null
}
const hasRule=q=>Object.entries(kinds).find(([,re])=>re.test(q))?.[0]
function thresholdValue(q,rule){
  const match=q.match(/([零一二两三四五六七八九十\d]+)\s*(天|分钟|小时|%|％)/)
  const unit=alertRules[rule]?.[3]
  if(!match||!unit)return
  const base={分钟:1,小时:60,天:1440}
  const from=match[2].replace('％','%'),to=unit.match(/分钟|小时|天|%/)[0]
  const n=countValue(match[1])
  if(from===to)return n
  check(base[from]&&base[to]&&Number.isInteger(n*base[from]/base[to]),'这条预警的阈值应按'+to+'设置，请核实。')
  return n*base[from]/base[to]
}
const read=fields=>({action:'workAgenda',fields:Object.fromEntries(Object.entries(fields).filter(([,v])=>v!=null))})
const draft=fields=>({action:'subscription',draft:true,fields})
export function attentionTurn({q,context,u,now,selection,attachment,expectedAction}){
  if(selection||attachment||expectedAction)return
  const previous=context?.memory?.user===u.id&&context.memory.agenda
  const i=ordinal(q)
  const admin=/公司(?:级|范围|统一|的|全员)?(?:提醒|免打扰|预警)|全公司|全员|为公司|公司.{0,12}(?:提醒规则|预警规则|统一提醒)|公司规则|(?:公司|企业).{0,16}(?:提醒|预警|免打扰|勿扰)/.test(q)
  const scope=admin?'company':'personal'
  const quiet=/免打扰|勿扰/.test(q)
  if(/^(?:查(?:看|一下)?|看看)?(?:我的|公司|企业|个人)?(?:提醒设置|提醒规则|预警规则|订阅|免打扰时间)[。？?]?$/.test(q))return read({settings:true,scope})
  const recurring=/(?:每天|每日|每周|工作日).{0,15}(?:提醒|预警)|(?:提醒|预警).{0,6}(?:每天|每日|每周)/.test(q)
  const modify=recurring||quiet&&/[点:：]/.test(q)||/退订|开启|开通|设置|调整|改成|设为|改为|打开|关闭|取消|恢复|订阅|只提醒|只发给|只通知|提前\d/.test(q)
  if(/异常事项|风险项目|项目风险/.test(q)&&!/提醒|预警|工作清单|订阅/.test(q))return
  if(/工作清单|提醒清单|我的预警|(?:今天|今日|现在).{0,12}(?:优先处理|优先关注|需要关注|重点关注)|今天有哪些提醒|今日关注|今日提醒|我的提醒$|有哪些预警|业务预警|当前预警|预警清单|哪些事.{0,5}关注|今天有什么提醒|查看稍后提醒/.test(q)&&!modify)
    return read({alerts_only:/预警|今日关注/.test(q),snoozed_only:/稍后提醒/.test(q),rule:hasRule(q),limit:q.match(/前(\d+)/)?.[1]})
  if(i!=null&&previous&&/^(?:看看?|打开|查看|处理)?第.{1,4}(?:个|件事?|项|条)(?:怎么办|是什么|详情|呢)?[。？?]?$/.test(q)){
    const id=previous[i]
    return read({event_id:id||'unavailable'})
  }
  if(context?.action==='subscription'&&context.missing?.includes('until')&&/^(?:改到|改成|设为)?(?:今天|明天|后天|下午|上午|晚上|下周|\d+[:点])/.test(q)){
    const {dates,hours}=resolveDateTime(q,day(now))
    if(hours[0])return draft({...context.fields,until:(dates[0]?.date||day(now))+'T'+hours[0]})
  }
  if(!/提醒|预警|订阅|退订/.test(q)&&!quiet)return
  if(!recurring&&/再提醒我|稍后提醒|推迟提醒|延后提醒|(?:明天|下午|上午|晚上|\d点)提醒我|恢复第.+提醒/.test(q)&&!/(?:发给|交给|安排|交办|负责|让.{2,5}跟进)/.test(q)){
    const date=resolveDateTime(q,day(now)),when=date.dates[0]
    const offset=q.match(/(\d+)\s*(分钟|小时)后/)
    const hour=date.hours[0]||(/下午/.test(q)?'14:00':/晚上/.test(q)?'19:00':when||/上午|早上/.test(q)?'09:00':null)
    const until=offset?cn(now+(+offset[1])*(offset[2]==='小时'?3600000:60000)):hour?(when?.date||day(now))+'T'+hour:undefined
    return draft({operation:/恢复/.test(q)?'恢复提醒':'稍后提醒',scope:'personal',until,
      event_id:i!=null?previous?.[i]||'unavailable':previous?.length===1?previous[0]:undefined})
  }
  if(!modify||/怎么|如何|是否|有哪些|查看|查一下|能不能/.test(q)){
    if(quiet||/提醒设置|提醒规则|预警规则|我的订阅|提醒订阅/.test(q))return read({settings:true,scope})
    return
  }
  if(quiet){
    const times=/关闭|取消/.test(q)?['00:00','00:00']:q.split(/次日|第二天|翌日|明早/).flatMap(part=>resolveDateTime(part,day(now)).hours)
    return draft({scope,operation:'免打扰',quiet_start:times[0],quiet_end:times[1]})
  }
  if(!recurring&&!/退订|订阅|关闭|开启|开通|打开|取消|恢复|预警|提醒规则|提醒频率|只通知|只发给|提醒.{0,6}(?:改成|设为|改为)/.test(q))return
  const rule=hasRule(q)
  const frequency=/仅一次|仅提醒一次|只提醒一次/.test(q)?'仅一次':/每天|每日/.test(q)?'每天':/每周/.test(q)?'每周':/跟随公司/.test(q)?'跟随公司':undefined
  const threshold=thresholdValue(q,rule)
  const not_before=recurring||/最早提醒|最早通知/.test(q)?resolveDateTime(q,day(now)).hours[0]:undefined
  const audience=q.split(/只提醒|只通知|只发给|接收人/)[1]
  const recipients=rule&&audience?alertRules[rule][1].filter(k=>audience.includes(k)||k==='人事财务'&&/财务/.test(audience)||k==='负责销售'&&/销售/.test(audience)):undefined
  if(!admin&&threshold!=null&&!frequency&&!/开启|关闭/.test(q))return read({settings:true,scope})
  return draft({operation:'规则',scope,rule,...frequency?{frequency}:{},...admin&&threshold!=null?{threshold}:{},...not_before?{not_before}:{}, ...recipients?{recipients}:{},
    .../关闭|取消|退订/.test(q)?{enabled:false}:recurring||/开启|打开|开通|订阅|恢复/.test(q)?{enabled:true}:{}})
}
export function normalizeSubscription(d,{scope,u}){
  if(d.scope==='company')permit(allowed(u,B))
  const config=d.scope==='company'?scope.reminderSettings.company:scope.reminderSettings.personal
  d.revision??=config.revision
  if(['恢复提醒','稍后提醒'].includes(d.operation)){
    const events=scope.attention.filter(v=>d.operation==='恢复提醒'?v.snoozed:v.enabled&&v.ready)
    if(!d.event_id)return {form:'subscription',choices:events.map(v=>({id:v.id,name:[v.kind,v.project,v.detail].filter(Boolean).join(' · ')})),
      reply_to_user:events.length?'请选择需要调整的提醒。':'当前没有可调整的提醒。',missing_slots:['event_id'],choiceSlot:'event_id'}
    check(events.some(v=>v.id===d.event_id),'这项提醒已处理或不在当前清单中，请重新查看工作清单。',409)
  }
  if(d.operation==='规则'&&!d.rule)return {form:'subscription',choices:config.rules.map(v=>({id:v.key,name:v.label})),
    reply_to_user:'请选择提醒类别。',missing_slots:['rule'],choiceSlot:'rule'}
}

// A number means the item the employee saw, not the item occupying that
// position after a refresh. Only current, authorised events can be used.
export function agendaSteps({q,ids,scope,u,now}){
  if(!ids?.length||!Array.isArray(ids)||!/(?:让|交给|交办|指派|分配|负责|协调|再提醒我|稍后提醒|推迟提醒|延后提醒|恢复第)/.test(q)||
    /不要|不用|取消|先不|如何|能否|能不能|什么|是否|哪项|[?？]/.test(q))return
  const pattern=/第\s*[一二两三四五六七八九十\d]+\s*(?:项|件事?|条|个)/g
  const parts=[...q.matchAll(pattern)]
  if(!parts.length)return
  const tasks=[],later=[],used=new Set()
  const stale='清单中的事项已变化，请重新查看工作清单。'
  for(const [index,m] of parts.entries()){
    const i=ordinal(m[0]),id=ids[i],clause=q.slice(m.index,parts[index+1]?.index).trim()
    const row=scope.attention.find(a=>a.id===id)
    check(row&&id&&!used.has(id),stale,409)
    used.add(id)
    if(/提醒我|延后提醒|稍后提醒|恢复.*提醒/.test(clause)&&!/交给|交办|让|指派/.test(clause)){
      const r=attentionTurn({q:clause,context:{memory:{user:u.id,agenda:ids}},u,now})
      check(r?.action==='subscription'&&r.fields.event_id===id,'请指定再次提醒的时间。')
      later.push({action:'subscription',text:m[0]+' · '+row.kind+' · '+r.fields.operation,agendaFields:r.fields})
      continue
    }
    permit(allowed(u,B,P))
    const project=scope.projects.find(p=>p.id===row.project_id)
    check(project&&/让|交给|交办|指派|分配|负责|协调/.test(clause),'请逐项说明交给谁处理，或指定稍后提醒。')
    const assignees=scope.users.filter(p=>!p.disabled&&(clause.includes(p.name)||clause.includes(p.id)))
    let target,title,criterion='结果说明',ref={}
    if(row.rule==='receivable'){
      permit(allowed(u,B))
      const bill=project.plan.find(b=>b.id===row.bill_id)
      check(bill,stale,409)
      target=project.owner;title='跟进'+bill.name+'并登记催收记录'
      criterion='催收跟进';ref={bill_id:row.bill_id}
    }else if(row.rule==='asset'){
      const asset=scope.assets.find(a=>a.sn===row.asset_sn)
      check(asset,stale,409)
      target=asset.holder;title='归还'+asset.name+'，跟进仓管质检'
      criterion='设备归库';ref={asset_sn:asset.sn}
    }else if(['schedule','progress','budget'].includes(row.rule)){
      target=project.manager
      title={schedule:'核对排期冲突，反馈调整方案',progress:'核对现场进展并反馈',budget:'核实项目成本与后续预算'}[row.rule]
    }else check(false,'该事项请从对应的审批或协作任务中办理，暂未创建新任务。')
    const role=clause.match(/项目经理|负责销售|销售|持有人|仓管|财务/)?.[0]
    const roleId={'项目经理':project.manager,'负责销售':project.owner,'销售':project.owner,'持有人':criterion==='设备归库'?target:undefined}
    check(assignees.length<=1&&(!assignees.length||assignees[0].id===target)&&(!role||roleId[role]===target)&&
      (assignees.length||role||/原负责人|负责人|按分工/.test(clause)),'请核对第 '+(i+1)+' 项的现任负责人。若要另行指派，请单独说明负责人和任务。')
    const due=taskDate(clause,day(now))
    tasks.push({assignee:target,title,criterion,project_id:project.id,...ref,...due?{due}:{}})
  }
  const steps=tasks.length?[{action:'taskCreate',text:'按工作清单交办 '+tasks.length+' 项任务',agendaFields:{assignments:tasks}},...later]:later
  check(steps.length<=16&&tasks.length<=8,'请分批处理，每次交办不超过 8 项。')
  return {index:0,steps,independent:true}
}
