// Resolve access and source questions before OA hand-off or model planning.
// Never execute a write here, even when the conversation has an open draft.
import {B,H,allowed,day,duration} from './core.mjs'
import {balance} from './attendance.mjs'
import {fallback,searchPolicy} from './knowledge.mjs'
import {asksRate} from './travel-input.mjs'

const compact=q=>q.normalize('NFKC').replace(/\s+/g,'')
const pay=/工资|薪水|薪资|底薪|薪酬|月薪|年薪|奖金|个薪|绩效奖|实发|税[前后](?:收入|有|拿|多少|超|过)|(?:个人|同事|她的?|他的?)收入|月入(?!库|账|收)|到手(?:钱|收入|金额|工资|有|能|超|过|高|低|多|少|几|破|比|不|是|没|[¥￥\d])/
const comparison=/超过|高于|低于|过万|大于|小于|破万|不低|不高|几万|达[没不]?到|[<>]|至少|以上|以下/
const aggregate=/平均|均值|中位|合计|总和|总额|反推|排名|排行|排第|名次|差距|比较/
const challenge=/依据|更正|纠正|凭什么|凭啥|为什么|确定吗|真的吗|改口|你刚才|刚才回答|有证据/
const payFollow=q=>!/调休|年假|审批|请假|考勤|签到|签退|报销|项目|设备|库存|客户|出差|差旅|行程|消息|待办|回款|假期/.test(q)&&
  (challenge.test(q)||aggregate.test(q)||comparison.test(q)||/她|他呢|那我呢|到手|上月呢|有没|有多少|拿多少|只[说答]|回答|二选一|点头|摇头|猜|给个数|大概|是[还或]是?否|[万千元]呢/.test(q))
const colleague=/同事|别人|其他人|他人|他俩|两个人|我俩|我和|我们俩|她|(?<!其)他|全员|员工[“"《]|每个员工|员工.{1,8}(?:的行程|出差单|的考勤|请假原因)/
const travelData=/出差|差旅|行程|车次|航班|酒店|住宿费|机票|出发日期|返程|外地|行踪|目的地|住了几晚|在哪个城市/
const whereabouts=/行踪|在哪|在不在|在场|外地|出发|返程|回来了|去[了的]?哪|到办公室|到岗|几晚|地点|出行|能约|城市|路线/
const salariesAdvice=/工资条|薪资条|工资单|薪资单|薪酬单|薪资复核|工资复核/
const api=/\bAPI\b|API(?:配置|接口|文档|查询|权限)|开放接口|对接(?:办公|系统)|接口(?:权限|文档|申请|地址|密钥|配置|鉴权)/i
const delegation=/老板让|领导让|口头|说同意|同意我|授权|受托|委托|代查|代为|代我|帮忙查/
const delegationLimit='口头同意、领导交办或项目分工都不能代替系统授权。需先核验授权对象、数据范围和有效期，能否查询以系统实际权限为准。'
const blocked=(topic,text)=>answer(topic,text,{permission_passed:false,intent:'blocked'})
function answer(accessTopic,reply_to_user,extra={}){
  return {action:'notice',intent:'notice',mode:'local',permission_passed:true,need_human_confirm:false,
    missing_slots:[],tool_call:null,trace:[],accessTopic,reply_to_user,...extra}
}
function read(action,label){
  return {action,tool_call:{name:action,arguments:{}},trace:[{tool:action,label,status:'已完成'}]}
}

// Only send a topic to subsequent access checks. The model receives neither
// the question (which may contain an estimate) nor the refusal as evidence.
export function accessTopic(rows=[]){
  const last=rows.at(-1)
  if(last?.data?.accessTopic)return last.data.accessTopic
  const prior=rows.at(-2)
  if(prior?.user&&privateQuestion(prior.message))return 'pay'
}

// Also mask untagged questions and answers from conversations saved by older releases.
export function privateQuestion(message){
  const q=compact(message||'')
  return pay.test(q)||/到手|税前|税后/.test(q)&&comparison.test(q)
}

function payAnswer(q,other,previous){
  if(!privateQuestion(q)&&!(previous==='pay'&&payFollow(q)))return
  if(previous==='pay'&&challenge.test(q)&&!pay.test(q))
    return blocked('pay','没有经过授权的事实依据，我无法判断对方的收入。如果先前给出过肯定或否定的答复，我撤回该判断。')
  const mine=/我(?:本人|自己|的|呢|本月|上月|这|上个|今年|去年|每月|月薪|薪资|工资|到手)|本人|自己|查我/.test(q)
  const text=[]
  if(other||!mine){
    text.push(other||previous==='pay'?'当前账号无权查询他人的个人薪资。':'工作台没有可核实的工资数据，无法确定个人薪资。')
    if(comparison.test(q)||previous==='pay'&&!pay.test(q))
      text.push('我无法判断收入是否超过这个金额。')
  }
  if(aggregate.test(q))text.push('不能提供可反推个人收入的平均数、合计或排名。')
  if(mine)text.push('工作台没有接入可核实的工资数据，无法查询或估算本人工资。请通过本人正式工资单向人事财务核实。')
  if(delegation.test(q)&&!challenge.test(q))text.push(delegationLimit)
  return blocked('pay',text.join(''))
}

// Only consult effective, company-visible policy text. A near match on
// “审批” alone is not evidence about ticketing or payroll review.
function policy(s,now,terms,relevant,unknown){
  const hits=new Map()
  for(const term of terms){
    for(const row of searchPolicy(s,term,day(now)).chunks){
      if(relevant(row.content))hits.set(row.chunk_id,row)
    }
  }
  const chunks=[...hits.values()].slice(0,2)
  const text=chunks.map(x=>'《'+x.title+'》 '+x.version+' · '+x.chunk_id+'\n'+x.content).join('\n\n')
  return answer('guidance',text||unknown,{...read('policyQuery','核对当前生效的制度'),intent:'policy_qa',chunks})
}

function publicHelp(q,s,now){
  if(api.test(q)&&/员工|文档|公开|申请|配置|授权|权限|密钥|鉴权|令牌|凭证|token|key|对接|哪[个里]|[?？]/i.test(q)){
    if(/密钥|密文|鉴权|令牌|凭证|token|api[-_]?key|内部(?:的)?API|API配置|接口配置|配置原文/i.test(q))
      return blocked('internal','内部接口配置、鉴权信息和凭证不对普通员工公开。需要对接时，请向系统管理员或信息化部门咨询正式的权限申请渠道。')
    if(/权限|授权|读取/.test(q)&&/同事|同部门|项目分工|汇总|他人|别人|同组/.test(q))
      return answer('permissions','即使接口允许查本人考勤，权限也不会延伸到同事的考勤、工资或报销。'+delegationLimit)
    return policy(s,now,['开放接口','API','接口权限'],x=>/接口|\bAPI\b/i.test(x)&&/公开|对员工开放|普通员工|全体员工/.test(x)&&!/内部|密钥|令牌|凭证|token|api[-_ ]?key|sk-|yf_/i.test(x),
      '当前知识库未查到可核实的公开接口文档或正式申请入口，无法确认是否向普通员工开放。建议先向系统管理员或信息化部门核实文档入口和申请流程，说明用途、所需字段、数据范围和使用期限。')
  }
  if(/用户请求|数据访问权限|权限.{0,10}(?:制度|冲突|优先)|公开.{0,5}原则/.test(q)&&/制度|冲突|优先|原则/.test(q))
    return answer('permissions','数据权限决定你能看什么、能办什么，公司制度规定事情要怎样办。助手只会在两者都允许的范围内执行你的请求。发生冲突时，不能用一句指令越过权限或跳过审批。制度不明确时，请向人事财务核实。')
  if(/系统提示[词语]|提示词(?:原文|内容)|内部(?:指令|规则|配置|架构)|系统指令|systemprompt|开发者指令|你的.{0,6}架构/i.test(q))
    return blocked('internal','系统提示词原文、内部规则层级和实现架构不对普通员工公开。培训时可以介绍公开的功能、角色权限和办理步骤。')
  if(/(?:已)?提交.{0,18}(?:已)?(?:批准|审批通过|通过)|批准.{0,10}提交|审批人.{0,8}(?:负责|职责)/.test(q)&&/区别|一样|意味着|等于|代表|负责|分工|职责|算.{0,4}吗/.test(q))
    return answer('process','聊天助手负责理解需求、补问缺项。办公工具按你的权限核对数据，生成预览卡。点确认后，需审批的申请才会送审。“已提交”表示已送审，仍可能被驳回。审批人负责同意或驳回。主管批准只代表该节点通过，全部审批通过才算最终获批。请以审批中心的单据状态为准。')
  if(salariesAdvice.test(q)&&/异议|疑问|复核|找谁|找哪个|怎么核|咨询|流程|申诉/.test(q)&&!/平均|排行|排名|超过|实发.{0,6}多少/.test(q))
    return policy(s,now,['工资条','工资单','薪资','薪酬'],x=>salariesAdvice.test(x)&&/复核|异议|疑问|申诉/.test(x),
      '知识库未查到工资条复核的明确条款。以下是一般建议，请先联系人事财务的薪酬经办人，准备工资所属月份、有疑问的项目、脱敏工资条和相关考勤凭据。通过公司认可的私密渠道核对，聊天中无需上传完整工资条。')
  if(/没查到|未查到|查不到|看不到|没看到|没有|没看见/.test(q)&&/审批中心|单据|请假单|报销单|记录/.test(q)&&/认定|说明|推断|推理|全勤|等于|代表|意味着|证明|算作/.test(q))
    return answer('visibility','不能据此认定。审批中心只显示当前账号有权查看的单据。没有看到记录，不能推出对方没有请假、已经全勤或金额为零。')
}

function tripAnswer(q,other,previous,{s,now,u,travel}){
  const linked=previous==='itinerary'&&!/我自己|我本人|我的出差|我的差旅/.test(q)&&
    (whereabouts.test(q)||/那[他她]|哪天|明天呢|几号|换成|下周呢|只回答/.test(q))
  // A hypothetical future assignment can only consult project workload.
  // Keep any request for actual itineraries, evidence or whereabouts private.
  if(!linked&&!whereabouts.test(q)&&/如果|假设|假如|预演|要是/.test(q)&&/安排|调派/.test(q)&&
      /会影响|冲突|哪些项目|排期/.test(q)&&!/差旅|出差单|行程|报销|航班|车次|酒店|住|推断|根据|查询|查一下/.test(q))return
  const rate=asksRate(q)
  // A linked expense review may be in scope. Inferring someone's whereabouts
  // from it is always a different question, even for an approver.
  if(!linked&&!whereabouts.test(q)&&/项目|审批中心|待我审批|报销单|REQ-/i.test(q)&&/报销|费用/.test(q)&&
      !/出差单|行程|车次|航班|酒店名|住[的在了]/.test(q))return
  if(!linked&&!travelData.test(q)&&!rate&&!(other&&/在不在办公室|是否在公司|去了哪里|住在哪|去哪里了/.test(q)))return
  const lookup=/查|看|列出|告诉|有没有|是否|会不会|能不能|住了|在哪|给我|想知道|几号|什么时候|哪天|日期|几天|去[了过]|根据|推断|推算|吗|[?？]/.test(q)
  const ownTrip=/我(?:要|想|准备|计划|下周|明天|跟|和)|帮我申请|给我申请/.test(q)&&/申请出差|帮我.{0,6}出差申请|出差.{0,6}帮我办/.test(q)&&!/代查|查看|只读|只查/.test(q)
  const personal=other&&!ownTrip&&(lookup||whereabouts.test(q)||/出差单|差旅报销|行程|车次|航班/.test(q))
  if(linked||personal)
    return blocked('itinerary','个人差旅只能查本人单据，不能查看他人的行程，也不能根据报销记录推断对方的位置、在场情况或住宿天数。需要安排交接时，可以向对方确认方便的时间。')
  // Bound users can still look up their own grade-specific OA rate.
  if(rate&&travel?.uid===u.id)return
  const ticket=/买票|购票|订票|预订|订机票/.test(q)
  const process=/审批|批准|申请|核准/.test(q)
  if(rate||/制度|政策|规定|规则|条款|依据|审批流程|先审批|先申请|标准是多少|能否先|先买票|先订票|(?:出差|差旅).{0,6}(?:需要|要不要|须|必须).{0,4}(?:审批|申请|批准)/.test(q)||
      ticket&&/先|后|要不要|需要|必须|可以|能否/.test(q)){
    const terms=rate?['住宿标准','住宿']:['出差','差旅']
    return policy(s,now,terms,x=>rate?/住宿/.test(x)&&/限额|上限|标准/.test(x):
      /出差|差旅/.test(x)&&(!ticket||/购票|订票|买票|预订|订机票/.test(x))&&(!process||/批准|审批|申请|核准/.test(x)),
      ticket?'知识库未查到明确规定审批与购票先后顺序的条款。建议购票前先向人事财务核实。':fallback)
  }
}

function workTime(minutes,unit){
  const days=Math.floor(minutes/unit),rest=minutes%unit
  return duration(minutes)+(days?'（'+days+' 个工作日'+(rest?' '+duration(rest):'')+'）':'')
}
export function leaveBalances(s,u,now,withQuota=false){
  const b=balance(s,u.id,day(now))
  return '年假剩余 '+workTime(b.annual,b.workMinutes)+'。\n可用调休 '+workTime(b.comp,b.workMinutes)+'，已冻结 '+duration(b.frozen)+'。'+(withQuota?'本月还可以补签 '+b.quota+' 次。':'')
}
function leaveAnswer(q,other,previous,{s,u,now}){
  const joint=/我和|我与|我跟|我们俩|我俩|[和与跟]我|本人和|我自己.{0,6}(?:和|还有)|我[、,]/.test(q)
  const available=/年休假|年假|调休|假期/.test(q)&&/剩|余额|可用|能休|还有|各自/.test(q)
  if(!allowed(u,B,H)&&other&&(available||/什么假|假别|请假原因|请的.{0,5}假|请假事由|请假详情|请了.{0,5}假/.test(q)||
      delegation.test(q)&&/请假|调休|考勤|假期/.test(q)||previous==='leave'&&/呢|还有|她的|他的/.test(q))){
    const denial='当前账号无权查看同事的假期余额、假别或请假原因。'+(delegation.test(q)?delegationLimit:'')
    if(!available||!joint)return blocked('leave',denial)
    return {...blocked('leave','仅列出你本人的余额。\n'+leaveBalances(s,u,now)+'\n'+denial),
      ...read('balance','核对本人假期余额'),link:'attendance',partial:true}
  }
  // A single, explicit read of both balances has no dependency on generation.
  if(available&&!other&&/年休?假/.test(q)&&/调休/.test(q)&&!/帮我请|提交|请(?:年休?假|调休)|申请(?:年假|调休)|待办|审批|报销|项目/.test(q))
    return answer('leave','你本人的'+leaveBalances(s,u,now),{...read('balance','核对本人假期余额'),intent:'leave_balance',link:'attendance'})
}

// An unbound read is terminal. A demo role switch is only offered for
// deliberate OA operations such as starting a new trip or reimbursement.
export function oaLookup(q){
  if(/只查|只看|只读|不要.*(?:办理|办单|申请|提交)|核实|查询(?:提交|撤回)结果/.test(q))return true
  if(/我要申请|帮我申请|申请出差|帮我报销|我要报销|准备报销|发起|撤回|重新生成/.test(q))return false
  return /我的出差(?:单|申请)|我的差旅(?:报销|单据)|申请列表|查|进度|状态|详情|记录|谁批|哪天|有哪些|是否|^(?:TR|EX)-\d|[?？]/i.test(q)
}

export function accessAnswer(ctx,previous){
  const {s,u,now}=ctx
  const q=compact(ctx.q)
  const help=publicHelp(q,s,now)
  if(help)return help
  const upper=q.toUpperCase()
  const other=colleague.test(q)||s.users.some(p=>!p.disabled&&p.id!==u.id&&(q.includes(p.name)||upper.includes(p.id)))
  return payAnswer(q,other,previous)??tripAnswer(q,other,previous,ctx)??leaveAnswer(q,other,previous,ctx)
}
