import {check,day} from './core.mjs'
import {amountIn,normalizeAmount,resolveDateTime,statedMinutes,periodFor} from './business-input.mjs'
import {splitLeave} from './attendance.mjs'
import {requestKinds} from './agent-queries.mjs'
import {chooseProject} from './agent-tools.mjs'

const requestId=/\b(?:REQ-[\w-]+|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\b/gi
const decision=/同意|批准|驳回|审批通过|通过审批/
export function validateIntent(q){
  if(/不要|先别|先不|暂不|不用|别再|禁止|不必/.test(q)&&/交办|派给|指派|派发|分配任务|任务.*(?:接收|转交|催办|审核|提交|核验|更新|取消)|TK-/.test(q))
    return '没有准备或提交任务变更。'
  if(/(?:不要|先别|先不|暂不|暂缓|不用|别再|禁止|别帮我|不必|不允许)[^，。；,;]{0,24}(?:转交|归库|领用|立项|终止|撤回|核销|登记|打款|催办|发送提醒|提醒他人)/.test(q))
    return '已按要求停止，没有准备或提交本次操作。'
  if(!/同意|驳回|审批|批准|通过|办理|入账|提交|打款|撤回|登记|核销|立项|终止|转交/.test(q))return
  if(/(?:不要|别|暂不|先不|不能|不想|无需|不必|不用|禁止|取消|暂缓|暂时不|不允许|不可以)(?:再|直接|给我|帮我|替我|自动|进行|去|\s)*(?:同意|批准|审批|驳回|通过|办理|入账|提交|打款|撤回|登记|核销|立项|终止|转交)/.test(q)||
      /(?:不要|先不|别|暂不).{1,24}(?:同意|驳回|批准|审批)|不同意/.test(q))
    return '本次没有办理。若要驳回，请明确说“驳回”并说明原因。'
  if(decision.test(q)&&/如果|假如|假设|要是|会怎样|会怎么样|会发生什么|有什么后果|之后会|能否批准|可以同意吗/.test(q))
    return '这次仅是咨询，没有发起审批。可以先查看单据详情、审批链和当前节点。'
}
// Split only explicit verbs. A single decision with multiple objects is ambiguous.
export function bindActions(q){
  if(!decision.test(q)||/^(?:查询?|看看|查看|最近|哪些|谁|有没有)|(?:驳回|同意)(?:的|记录|原因|意见)/.test(q)&&!/(?:同意|驳回|批准).*?(?:并|然后|再)(?:同意|驳回|批准)/.test(q))return
  const parts=q.split(/(?:[，,。;；、]\s*|(?:并且|同时|然后|接着|并|再|以及|和)\s*)(?=(?:再|请)?(?:同意|批准|驳回|审批通过))/)
  const ids=q.match(requestId)||[]
  const n=(q.match(/同意|驳回|批准|审批通过/g)||[]).length
  if(parts.length>1&&parts.length<=16&&parts.every(x=>decision.test(x)&&
    ((x.match(requestId)||[]).length===1||/立项|加班|请假|报销|验收|补签|归库|领用|合同|减免|赔偿/.test(x)))&&new Set(ids).size===ids.length)
    return {index:0,steps:parts.map(text=>({text,action:'review'})),independent:true}
  if(n>1||ids.length>1||/批量|都同意|全部批准|全部同意|(?:立项|请假|报销|加班|补签)(?:和|及|、)(?:加班|请假|立项|报销|补签)/.test(q))
    return {issue:'请把每一笔的单号和审批决定分别写清，驳回时同时说明原因。尚未生成审批卡。'}
}

export function readOnlyTurn({q,context,selection,attachment,expectedAction}){
  if(attachment||selection||expectedAction||context?.pending&&!/^(?:查询|查看|先查|请查)/.test(q))return false
  return /^(?:请|帮我|麻烦|请帮我)?(?:查|看|核对|列出|统计|分析|了解|我想知道)|怎么样|多少[？?]?$|谁负责|[?？]$/.test(q)&&
    !/申请|办理|新增|登记|建档|立项|提交|安排|添加|同意|驳回|审批通过|改为|改成|帮我报销|创建|发起|想请|请假|我要|我想|补签|打卡|开票|记录跟进|转交|领用|归库/.test(q)
}
export function bindExplicitReview(d,ctx){
  const {q,context,selection,binding}=ctx
  if(selection)return
  check(!/跟进纪要|客户(?:已经?|表示|说)?同意|记录客户|客户反馈/.test(q),'这段话属于客户沟通，请说明要记录的跟进纪要。')
  const id=q.match(requestId)?.[0]
  const prior=context?.action==='review'&&(context.pending||context.missing?.length)?context.fields:undefined
  const target=q.split(/原因|因为|意见|说明|备注/)[0]
  const people=ctx.scope.users.filter(p=>target.includes(p.name)||target.toUpperCase().includes(p.id.toUpperCase()))
  const kind=requestKinds.find(k=>target.includes(k))
  const projects=chooseProject(ctx.s,ctx.u,target)
  const stated=target.match(/(?:同意|批准|驳回|审批通过)\s*([\u4e00-\u9fa5]{2,4}|[a-z]\d+)的(?:请假|加班|补签|报销|立项|验收|设备|维修|合同)/i)?.[1]
  const applicant=people.length===1?people[0].id:people[0]?.name||
    (stated&&!/刚才|刚刚|提交|上面|这笔|这个|上一|那笔|项目/.test(stated)?stated:undefined)
  const retarget=decision.test(q)&&(kind||applicant||projects.length)
  const explicit=id||!retarget&&binding?.type==='request'&&binding.id
  if(explicit||retarget||decision.test(q)&&!prior?.apply_id){
    // A model-supplied id or filter never selects an applicant in preference
    // to the person's stated object. Ambiguity stays with the person.
    if(ctx.key||retarget||explicit&&explicit!==prior?.apply_id){
      for(const key of ['apply_id','kind','project_id','applicant'])delete d[key]
    }
    if(prior?.apply_id&&explicit!==prior.apply_id){
      for(const key of ['amount','share','quality','note'])if(d[key]===prior[key]&&!q.includes(d[key]))delete d[key]
    }
    if(explicit)d.apply_id=explicit
    if(kind)d.kind=kind
    if(applicant)d.applicant=applicant
    if(projects.length===1)d.project_id=projects[0].id
    check(new Set(people.map(p=>p.name)).size<=1&&projects.length<=1,'请逐一指定审批对象及决定。')
  }else if(prior?.apply_id)d.apply_id=prior.apply_id
  else if(ctx.key)delete d.apply_id
  if(/驳回/.test(q))d.decision='驳回'
  else if(/同意|批准|审批通过|通过审批/.test(q))d.decision='同意'
  else if(prior?.decision)d.decision=prior.decision
  else if(!/质检|核价|分摊|个人承担/.test(q))delete d.decision
  if(ctx.key&&d.note&&!q.includes(d.note)&&d.note!==prior?.note)delete d.note
  if(prior?.apply_id&&d.apply_id!==prior.apply_id&&d.note===prior.note&&!q.includes(d.note))delete d.note
}

const moneyFields={finance:['received_amount','invoice_amount'],expense:['amount'],warehouse:['cost','amount'],review:['amount','share'],correct:['amount'],contract:['amount'],init:['budget','estimated_amount']}
export function validateBusiness(action,d,ctx){
  const {q,s,now,context}=ctx
  if(action==='review')bindExplicitReview(d,ctx)
  const keys=moneyFields[action]
  if(keys){
    const utterance=q.replace(requestId,' ')
    const price=ctx.selection?undefined:amountIn(utterance,context?.missing?.some(k=>keys.includes(k)))
    const field=action==='finance'&&d.action==='开票'?'invoice_amount':action==='warehouse'?(d.action_type==='入库'?'cost':'amount'):
      action==='init'?(d.project_type==='内部项目'?'budget':'estimated_amount'):
      action==='review'&&/承担|分摊|负担/.test(q)?'share':keys[0]
    if(price!=null&&!(action==='warehouse'&&!['入库','维修'].includes(d.action_type)))d[field]=price
    for(const key of keys)if(d[key]!=null&&d[key]!==''&&typeof d[key]==='string')d[key]=normalizeAmount(d[key])
  }
  if(action==='leave'&&!ctx.selection){
    const {dates,hours}=resolveDateTime(q,day(now))
    const target=dates[0]?.date
    if(target&&d.start_dt)d.start_dt=target+d.start_dt.slice(10)
    if(target&&d.end_dt&&(!d.start_dt||hours.length===2||dates.length>1||/一天|上午|下午|半天/.test(q)))
      d.end_dt=dates.at(-1).date+d.end_dt.slice(10)
    if(hours.length===2&&d.start_dt&&d.end_dt){
      d.start_dt=d.start_dt.slice(0,11)+hours[0]
      d.end_dt=d.end_dt.slice(0,11)+hours[1]
    }
    const minutes=statedMinutes(q)
    if(d.start_dt&&d.end_dt&&minutes!==null){
      const actual=splitLeave(d.start_dt,d.end_dt,s.config).minutes
      check(actual===minutes,'按工作日历计算为 '+actual+' 分钟，与口述的 '+minutes+' 分钟不一致，请核对起止时间。')
    }
  }
}
export function bindQuery(action,d,{q,now,selection,specialist,scope}){
  if(selection||specialist)return
  if(['flow','requestQuery','createReport','reportBuilder','exportSheet','billingReconcile'].includes(action)){
    const query=q.replace(requestId,' ')
    const clause=action==='exportSheet'?query.split(/[，。；,;]/).findLast(x=>/导出|清单|明细|表格/.test(x)):null
    const period=periodFor(clause&&/年|月|周|日|天|季度/.test(clause)?clause:query,day(now))
    if(Object.keys(period).length){
      for(const key of ['year','month','from','to'])delete d[key]
      Object.assign(d,period)
    }
  }
  if(action==='receivables'&&/逾期/.test(q)&&!/包含未逾期|是否逾期|逾期和|有无逾期/.test(q))d.overdue_only=true
  if(action==='exportSheet'&&/(?:已通过|审批中|已驳回|已撤回)/.test(q))d.status=q.match(/已通过|审批中|已驳回|已撤回/)[0]
  if(action==='flow'&&/回款|到账/.test(q)&&!/收支|支出|成本|费用|毛利|利润|开票/.test(q)&&!d.entry_type)d.entry_type='回款'
  if(action==='requestQuery'){
    const dept=scope?.users.map(x=>x.dept).filter(Boolean).sort((a,b)=>b.length-a.length).find(x=>q.includes(x))
    if(dept)d.dept=dept
  }
  if(action==='requestQuery'&&/已打款|已付款/.test(q)&&!/未打款/.test(q)){d.paid=true;d.kind='报销'}
}
export function verifyFacts(text,results){
  if(!text||!results.length)return true
  const evidence=results.map(r=>[r.reply_to_user,...(r.items||[]).map(i=>i.name+' '+i.text),...(r.chunks||[]).map(c=>c.content)].join('\n')).join('\n').replaceAll(',','')
  const numbers=s=>s.match(/\d+(?:\.\d+)?%?/g)||[]
  const observed=new Set(numbers(evidence).map(x=>x.endsWith('%')?x:String(Number(x))))
  for(const x of numbers(text.replaceAll(',',''))){
    if(!observed.has(x.endsWith('%')?x:String(Number(x))))return false
  }
  if(/\d\s*(万|亿|千)元|[一二三四五六七八九十百千万亿]+(?:元|万元|亿元|天年假)/.test(text)&&!evidence.includes(text))return false
  const states=text.match(/未逾期|已逾期|没有逾期|暂无逾期|尚未到账|已经?到账|已完工|已验收|已结项|已通过|已驳回|已批准|审批中|未签到|已签到|已签退|已开票|已核销/g)||[]
  if(states.some(x=>!evidence.includes(x)))return false
  // The value must belong to this metric. A correct number from another field is not evidence.
  if(results.some(r=>r.project||r.flow||r.diagnosis||r.staff||r.receivables||r.requestSummary)&&
      /(?:进度|逾期|到账|未收|待收|回款|利润|毛利|成本|预算|合同|报销|员工|考勤|人数|负责人|项目经理|元|%)/.test(text)&&
      (/\d/.test(text)||states.length)&&!evidence.includes(text))return false
  return true
}
