import {day,nextDay,allowed,B,P,I,permit,check} from './core.mjs'
import {periodFor,resolveDateTime,interval} from './business-input.mjs'
import {taskReviews,taskUpdates,noteRequired} from './tasks.mjs'
import {chooseProject} from './agent-tools.mjs'
import {outstanding} from './projects.mjs'

const taskCode=/\bTK-[A-Z0-9]{6,16}(?:-\d+)?\b/i
const datePhrase=/(?:(?:20\d{2}[.年/-])?\d{1,2}[.月/-]\d{1,2}[日号]?|今天|今日|明日|明天|明早|后天|(?:上上|下下|上|下|本|这)?(?:周|星期|礼拜)[一二三四五六日天])(?:\s*(?:上午|下午|中午|晚上)?[零一二三四五六七八九十两\d]{1,2}(?:(?:点|时)(?:半|\d{1,2}分?)?|[:：]\d{2}))?(?:之?前|截止|下班前)?/g
const command=/交办|派给|指派|(?:把|将).{1,48}(?:交给|交办给)|(?:分配|布置|安排|派发|创建|下达|新建|派)(?:一?[项个])?任务|分派|安排.{1,12}(?:去|负责|跟进|归还|完成|整理|联系|检查)|(?:请|让).{2,5}(?:跟进|负责|归还|整理|完成)/
const target=q=>q.match(taskCode)?.[0].toUpperCase()
const dateIn=(q,today)=>{
  const cleaned=q.replace(taskCode,'').replace(/\bEQ-\w+/gi,'')
  const when=resolveDateTime(cleaned,today).dates.at(-1)
  if(!when)return
  let due=when.dt||when.date+(/下班前/.test(cleaned)?'T17:30':'')
  if(due.slice(0,10)<today&&/(?<![上本这下])(?:周|星期|礼拜)[一二三四五六日天]/.test(cleaned))
    due=nextDay(when.date,7)+due.slice(10)
  return due
}
export {dateIn as taskDate}
const operationRules=[
  ['拒绝延期',/(?:不同意|不批准|拒绝|驳回).*延期/],['批准延期',/(?:同意|批准|通过).*延期/],
  ['拒绝转交',/(?:不同意|拒绝|驳回).*转交/],['批准转交',/(?:同意|批准|通过).*转交/],
  ['申请延期',/申请延期|想延期|申请延到|延期至|延期到/],['申请转交',/申请转交|申请转给/],
  ['核验通过',/核验通过|验收通过|通过核验|通过任务|确认完成/],['退回',/退回|打回|驳回结果/],
  ['取消',/取消|撤销/],['解除前置',/解除前置/],['转交',/转交|转给|改派/],['催办',/催办|催一下|提醒一下/],
  ['接收',/接收|接下|接受任务|领取任务|认领/],['开始',/开始|着手/],['提交核验',/提交(?:任务)?(?:结果|核验)|完成任务|完成了|申请核验|提请核验/],
  ['阻塞',/阻塞|遇阻|卡住|受阻/],['反馈',/反馈|汇报进度|更新进度|更新任务/]
]
const titleFor=raw=>raw.replace(datePhrase,'').replace(taskCode,'')
  .replace(/^(?:\s|[，。,:：、]|需要|去|请|来|负责|(?:分配|布置|安排|派发|指派|派)(?:一?[项个])?任务|任务是|事项是|任务内容|交办|一项任务|一个任务|个任务|任务|分别|截止到?|在|完成以下|完成：|改成|换成)+/,'')
  .replace(/[，,；;]\s*(?:完成|反馈|交结果|办完|给我反馈|之前完成|给我结果|反馈给我|汇报结果|提交结果|交付|给我|办妥|完成后)[。，,！!\s]*$/,'')
  .replace(/[，,；;。\s]*(?:截止到?|给我结果|反馈结果|给我反馈|之前|完成并反馈|完成即可|前完成|并反馈)?[，。；;！!\s]*$/,'').trim()
function mentions(q,people){
  const result=new Map()
  for(const p of people.filter(x=>!x.disabled)){
    const word=q.includes(p.name)?p.name:q.toUpperCase().includes(p.id)?p.id:''
    if(word)result.set(word,{word,pos:q.toUpperCase().indexOf(word.toUpperCase())})
  }
  return [...result.values()].sort((a,b)=>a.pos-b.pos)
}
// Preserve contact names inside the assignment itself. Only a new directive or
// a distinct subject clause introduces another recipient.
function recipients(q,people){
  const explicit=people.filter(({word,pos},i)=>{
    const left=q.slice(0,pos).trim(),right=q.slice(pos+word.length).trim()
    if(/(?:联系|对接|拜访|询问|协助|通知|发给|告知|找|问|向|跟|跟进|请教|汇报给|沟通|转达给)$/.test(left))return false
    return !i||/^(?:来|去)?(?:负责|安排任务|交办)/.test(right)||
      /(?:交给|交办给|指派给|安排|交办|完成后|核验后|通过后|再由|再让|然后再|[，,；;、](?:再|然后|让|给|请)?|和|以及|与)$/.test(left)
  })
  return explicit
}
function specification(raw,who,due,project){
  const title=titleFor(raw)
  const row={assignee:who,title,due,project_id:project}
  const asset=raw.match(/\bEQ-[A-Z0-9-]+/i)?.[0]
  const bill=raw.match(/首款|尾款/)?.[0]
  if(/(?:归还|退还|归库|退回|还回).*(?:设备|仪|EQ-)|设备.*(?:归还|归库)/i.test(title)){
    row.criterion='设备归库'
    if(asset)row.asset_sn=asset.toUpperCase()
  }else if(/尾款|首款|应收|回款|催收/.test(title)){
    if(/跟进|催收|催款/.test(title))row.criterion='催收跟进'
    if(/到账为准|足额到账|全额到账|以到账|收齐/.test(title))row.criterion='回款到账'
    if(bill&&row.criterion)row.bill_id=bill
  }
  return Object.fromEntries(Object.entries(row).filter(([,v])=>v))
}
function createInput(ctx,people,projects,prior){
  const {q,s,u,now,context,binding}=ctx,today=day(now)
  const due=dateIn(q,today)
  people=recipients(q,people)
  const shared=people.length<2||chooseProject(s,u,q.slice(0,people[0].pos)).length===1
  const project_id=projects.length===1&&shared?projects[0].id:binding?.project_id||(/这个项目|该项目/.test(q)&&context?.project||undefined)
  if(prior){
    const fields=structuredClone(prior)
    const n=q.match(/第([一二两三四五六七八1-8])(?:个|项|条)/)?.[1]
    const specified=n?(Number(n)||'零一二三四五六七八'.indexOf(n.replace('两','二')))-1:undefined
    if(specified!=null)check(fields.assignments?.[specified]||!fields.assignments&&!specified,'草稿中没有这项任务，请核对序号。')
    const index=specified??context.choiceIndex??0
    const row=fields.assignments?.[index]||fields
    const keys=context.missing||[]
    if(due){
      if(fields.assignments&&(!context.choiceSlot||context.choiceSlot==='due')&&specified==null)for(const v of fields.assignments){if(!v.due||!keys.includes('due'))v.due=due}
      else row.due=due
    }
    if(people[0]&&(keys.includes('assignee')||/负责人|改派|换成|改为|交给/.test(q)))row.assignee=people[0].word
    if(project_id)row.project_id=project_id
    if(keys.includes('title')||/内容改为|改成做/.test(q)){
      const part=specification(q.replace(people[0]?.word||'',''),row.assignee,row.due,row.project_id)
      if(part.title){
        for(const key of ['criterion','bill_id','asset_sn'])delete row[key]
        Object.assign(row,part)
      }
    }
    if(keys.includes('asset_sn'))row.asset_sn=q.match(/\bEQ-[\w-]+/i)?.[0]||q.trim()
    if(keys.includes('bill_id'))row.bill_id=q.match(/首款|尾款/)?.[0]||q.trim()
    return fields
  }
  if(!people.length){
    const raw=q.replace(/^(?:我要|我想|帮我|请|新建|创建|分派|布置|安排|交办|一个|一项|给|任务|指派|下达|：|:|\s)+/,'')
    return specification(raw,undefined,due,project_id)
  }
  const grouped=people.length>1&&people.slice(1).every((person,i)=>
    /^[和、与及\s]+$/.test(q.slice(people[i].pos+people[i].word.length,person.pos)))
  const sharedTitle=grouped&&q.slice(people.at(-1).pos+people.at(-1).word.length)
  const rows=people.map(({word,pos},i)=>{
    let raw=sharedTitle||q.slice(pos+word.length,people[i+1]?.pos).replace(/[，,；;]\s*(?:再让|让|然后|再|并请|请|给|安排)?\s*$/,'')
    const before=q.slice(0,pos).match(/(?:把|将)(.+?)(?:的?任务)?(?:交给|交办给|指派给|分派给)$/)?.[1]
    if(before&&people.length===1)raw=before
    const requirement=raw.match(/(?:交付要求|要求|需提交|需提供|需交付)[是为：:\s]*([^，。；;]+)/)?.[1]
    const own=chooseProject(s,u,raw)
    const selected=own.length===1?own[0].id:project_id
    const row=specification(raw,word,dateIn(raw,today)||due,selected)
    if(requirement)row.requirement=titleFor(requirement)||undefined
    if(i&&/(?:完成|核验|办完|通过)后|再由|然后再|前置/.test(q.slice(people[i-1].pos,pos)+raw))row.depends_on='上一项'
    return row
  })
  if(rows.length===1)return rows[0]
  return {assignments:rows}
}
function updateNote(q,op){
  const value=q.replace(taskCode,'').replace(/^(?:请|帮我)?(?:把|将)?(?:这项|该|这个|我的|这条)?任务[，,：:\s]*/,'')
  const note=value.match(/(?:原因|理由|说明|因为|备注|结果是|进度是|反馈内容)[是为：:\s]*(.+)$/)?.[1]||
    value.match(/[，,：:]\s*(.+)$/)?.[1]||value.split(op).at(1)
  const cleaned=note?.replace(/^(?:这项|该|这个)?任务/,'').replace(datePhrase,'').replace(/^[，,：:\s]+|[。！\s]+$/g,'').trim()
  if(!cleaned||/^(?:我的任务|剩余任务|(?:这|第[一二两三四五六七八九十\d]+)(?:项|条|个)(?:任务)?|任务|到|至|延期到|延期至|给|反馈|提交|接收|申请|通过|这项|结果|处理|完成|核验)$/.test(cleaned))return
  if(/转交/.test(op)&&!/[，,：:]|原因|因为|申请理由/.test(q))return
  return cleaned
}
export function taskTurn(ctx){
  const {q,s,u,context:prev,binding,now}=ctx
  if(ctx.attachment||ctx.selection||ctx.expectedAction||/^(?:查询?|查看|我有哪些)?未完成任务[。？?]?$|未完结任务|任务与记忆|未办完的任务|任务草稿|定时任务|任务(?:消息|通知)|催办记录|我发出的催办|取消后续任务/.test(q))return
  const code=target(q),prior=prev?.pending&&/^task/.test(prev.action)&&prev
  const memory=prev?.memory?.action==='taskQuery'?prev.memory:null
  const people=mentions(q.replace(taskCode,m=>' '.repeat(m.length)),s.users)
  const create=command.test(q)&&!/我交办的|已交办|交办的任务|交办过|交办给谁|催办.*交办/.test(q)||people.length&&/负责(?:跟进|归还|核对|整理|催收|完成|检查|提交|安排|联系|修复|处理|盘点)|负责.{2,40}(?:给我结果|之前完成)/.test(q)
  const signal=code||/任务|我交办的|我分派的|交给我的|待我核验|待我接收|提交核验|申请核验|核验通过|申请延期|批准延期|拒绝延期/.test(q)||
    binding?.type==='assignment'||binding?.page==='assignments'&&/接收|核验|反馈|交办|逾期|到期|截止|延期|进展|待处理/.test(q)
  const op=operationRules.find(([,pattern])=>pattern.test(q))?.[0]
  if(!signal&&!create){
    if(!prior&&!(memory&&(op||/第.|哪些.*(?:逾期|反馈|接收)|那.+呢/.test(q))))return
    if(ctx.interruption||/^(?:查|查看|先查|先看|帮我查|帮我看|我要请假|申请请假|我的待办|我要签到|我要签退|我要报销|新建项目|申请出差)/.test(q))return
    if(prior&&!op&&!prior.missing?.length&&!/改成|改为|修改|改到|换成|调整|补充|截止|第.项/.test(q))return
  }
  if(/不要|不用|别再|先别|先不|暂不|不必|能不能|如何|怎么做|是否可以|可以.*吗/.test(q))return
  const projects=chooseProject(s,u,q)
  const project_id=projects.length===1?projects[0].id:undefined
  const ordinal=q.match(/第([一二两三四五六七八九\d]+)(?:个|项|条)/)?.[1]
  const ids=memory?.taskIds||[]
  const picked=ordinal?ids[(Number(ordinal)||'零一二三四五六七八九'.indexOf(ordinal.replace('两','二')))-1]:undefined
  const task_id=code||binding?.type==='assignment'&&binding.id||picked||(!people.length&&!project_id&&ids.length===1&&op?ids[0]:undefined)
  const lookup=/^(?:请|帮我)?(?:查|看|列出|统计|我想知道)|我交办的任务$|哪些|几项|多少|谁还|谁没|谁的|有没有|情况如何|进展如何|待我接收|没接收|待接收|待核验|任务进展|任务进度|逾期任务|任务记录|任务详情|任务清单|任务列表|待处理任务|[?？]$/.test(q)||
    !op&&/我的任务|我收到的|交给我的|分配给我的/.test(q)
  const draft=(action,fields)=>({action,fields,draft:true,continuation:!!prior&&prior.action===action,task:true})
  if(ordinal&&!picked&&memory&&!code)check(false,'任务序号已变化，请先重新查询。',409)
  if(!lookup&&(create&&!/转交|改派/.test(q)||prior?.action==='taskCreate'&&!code&&(!signal||/修改|改到|改成|调整/.test(q))))
    return draft('taskCreate',createInput(ctx,people,projects,!create||/改成|修改|换成/.test(q)?prior?.fields:undefined))
  if(!lookup&&(op||prior&&prior.action!=='taskCreate'&&!signal)){
    const operation=op||prior?.fields.operation
    const action=taskReviews.includes(operation)?'taskVerify':'taskUpdate'
    const keep=prior?.action===action&&!code
    const same=keep&&operation===prior.fields.operation&&(!task_id||task_id===prior.fields.task_id)
    const fields=same?structuredClone(prior.fields):{}
    if(task_id)fields.task_id=task_id
    else if(keep&&prior.fields.task_id)fields.task_id=prior.fields.task_id
    if(operation)fields.operation=operation
    if(project_id)fields.project_id=project_id
    if(operation==='申请延期')fields.new_due=dateIn(q,day(now))||fields.new_due
    if(['申请转交','转交'].includes(operation)&&people.length)fields.target_user_id=people.at(-1).word
    else if(people[0]&&action==='taskVerify')fields.assignee=people[0].word
    const note=op&&updateNote(q,op)||same&&prior.missing?.includes('note')&&!dateIn(q,day(now))&&q
    if(note)fields.note=note
    return draft(action,fields)
  }
  const fields={...task_id?{task_id}:{},...project_id?{project_id}:{},...people[0]?{assignee:people[0].word}:{}}
  if(/我交办|我派|我布置|我分派|我发起|我指派/.test(q))fields.scope='issued'
  if(/我负责|交给我|指派给我|待我接收|分配给我|我接收|我收到/.test(q))fields.scope='received'
  if(/待我处理|需要我处理|待处理任务|任务待办/.test(q))fields.pending_only=true
  const limit=q.match(/(?:前|最近|最新)\s*(\d{1,2})\s*(?:项|条|个)/)
  if(limit)fields.limit=Number(limit[1])
  if(/逾期|超期|过期/.test(q))fields.overdue_only=true
  if(/未反馈|没.{0,2}反馈|没有进展/.test(q))fields.no_feedback=true
  if(/未接收|没.{0,2}接收|待我接收|待接收/.test(q))fields.status='待接收'
  else if(/待我核验|待核验|等我核验|未核验/.test(q))fields.status='待核验'
  else if(/未完成|进行中|还没做完/.test(q))fields.open_only=true
  else if(/已完成|已取消|已接收|阻塞|处理中/.test(q))fields.status=q.match(/已完成|已取消|已接收|阻塞|处理中/)[0]
  if(/延期|转交/.test(q))fields.change=q.includes('延期')?'延期':'转交'
  if(/截止|到期|今天.*任务|明天.*任务|本周.*任务|下周.*任务/.test(q)){
    const range=interval(periodFor(q.replace(taskCode,''),day(now)))
    if(range)Object.assign(fields,{from:range.from,to:range.to})
  }
  const named=q.match(/[“「"]([^”」"]{1,80})[”」"]/)
  if(named)fields.query=named[1]
  return {action:'taskQuery',fields,task:true}
}

const displayPerson=x=>({id:x.id,name:x.name+' · '+x.dept+' · '+x.id})
const pick=(row,slot,label,options=[],index)=>{
  delete row[slot]
  return {choiceSlot:slot,choiceIndex:index,missing_slots:[slot],choices:options,need_human_confirm:false,
    reply_to_user:(index==null?'':'第 '+(index+1)+' 项，')+(options.length?'请选择'+label+'。':'请补充或核对'+label+'。')}
}
function match(rows,v){
  if(!v)return rows
  const key=String(v).trim().toUpperCase(),byId=rows.filter(r=>r.id.toUpperCase()===key)
  if(byId.length)return byId
  const exact=rows.filter(r=>r.name===v)
  return exact.length?exact:rows.filter(r=>key.length>=2&&r.name.toUpperCase().includes(key))
}
function normalizeCreate(d,ctx){
  const {scope,u}=ctx
  const rows=d.assignments||[d]
  check(Array.isArray(rows)&&rows.length&&rows.length<=8,'请分批交办，每次最多 8 项。')
  for(let i=0;i<rows.length;i++){
    const r=rows[i],index=d.assignments?i:undefined
    const projects=scope.projects.filter(p=>allowed(u,B)||p.manager===u.id)
    let project
    if(r.project_id||!allowed(u,B)){
      const options=match(projects,r.project_id)
      if(!r.project_id||options.length!==1)return pick(r,'project_id','关联项目',options.map(({id,name})=>({id,name})),index)
      project=options[0]
      r.project_id=project.id
    }
    const people=scope.users.filter(x=>x.id!==u.id&&(allowed(u,B)||project?.members.includes(x.id)&&allowed(x,I)))
    const matches=match(people,r.assignee)
    if(r.assignee&&!matches.length&&match(scope.users,r.assignee).length)permit(false)
    if(!r.assignee||matches.length!==1)return pick(r,'assignee','负责人',matches.map(displayPerson),index)
    r.assignee=matches[0].id
    if(!r.title)return pick(r,'title','任务内容',[],index)
    if(!r.due&&!d.due)return pick(r,'due','截止日期',[],index)
    r.due??=d.due
    if(r.criterion==='设备归库'){
      const assets=scope.assets.filter(a=>a.status==='外借'&&a.holder===r.assignee&&(!project||a.project_id===project.id))
        .map(a=>({...a,id:a.sn}))
      const options=match(assets,r.asset_sn)
      if(options.length!==1)return pick(r,'asset_sn','借用中的设备',options.map(a=>({id:a.sn,name:a.name+' · '+a.sn})),index)
      r.asset_sn=options[0].sn
      r.project_id??=options[0].project_id
    }
    if(['催收跟进','回款到账'].includes(r.criterion)){
      permit(allowed(u,B))
      if(!project)return pick(r,'project_id','应收项目',projects.filter(p=>p.plan?.length).map(({id,name})=>({id,name})),index)
      const bills=(project.plan||[]).filter(b=>b.due&&outstanding(b)>0)
      const options=match(bills,r.bill_id)
      if(options.length!==1)return pick(r,'bill_id','未结清的应收期次',options.map(b=>({id:b.id,name:b.name+' · '+b.due})),index)
      r.bill_id=options[0].id
    }
  }
}
export function normalizeTask(route,ctx){
  const {scope,u}=ctx,{action,fields:d}=route
  if(action==='taskCreate')return normalizeCreate(d,ctx)
  for(const key of ['assignee','target_user_id'])if(d[key]){
    const rows=match(scope.users,d[key])
    if(rows.length!==1)return pick(d,key,'负责人',rows.map(displayPerson))
    d[key]=rows[0].id
  }
  if(d.project_id){
    const projects=match(scope.projects,d.project_id)
    if(projects.length!==1)return pick(d,'project_id','关联项目',projects.map(({id,name})=>({id,name})))
    d.project_id=projects[0].id
  }
  if(d.task_id)d.task_id=String(d.task_id).toUpperCase()
  if(action==='taskQuery')return
  const review=action==='taskVerify'
  const candidates=scope.assignments.filter(t=>review?t.issuer===u.id:t.assignee===u.id||t.on_behalf_of)
  if(d.task_id)permit(candidates.some(t=>t.id===d.task_id))
  if(!d.task_id){
    const visible=candidates.filter(t=>!t.finished&&(!d.assignee||t.assignee===d.assignee)&&(!d.project_id||d.project_id===t.project_id))
    const matches=visible.filter(t=>!d.operation||t.actions.includes(d.operation))
    // Let the business preview explain missing evidence and waiting steps.
    if(!matches.length&&visible.length===1)matches.push(visible[0])
    if(!matches.length)return {missing_slots:['task_id'],need_human_confirm:false,
      reply_to_user:'当前没有符合条件的可办理任务，请先查看任务状态。',link:'assignments'}
    if(matches.length>1)return pick(d,'task_id','要办理的任务',matches.map(t=>({id:t.id,name:t.title+' · '+t.assignee_name+' · '+t.due})))
    d.task_id=matches[0].id
  }
  const task=candidates.find(t=>t.id===d.task_id)
  d.revision=task.revision
  check(!d.operation||(review?taskReviews:taskUpdates).includes(d.operation),'请指定有效的任务操作。')
}
export function taskSlots(fields){
  const slots=['task_id','operation']
  if(noteRequired.includes(fields.operation))slots.push('note')
  if(fields.operation==='申请延期')slots.push('new_due')
  if(['转交','申请转交'].includes(fields.operation))slots.push('target_user_id')
  return slots
}
