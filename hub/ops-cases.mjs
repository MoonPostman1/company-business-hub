import {check} from './core.mjs'
import {toolNames} from './agent-tools.mjs'

// Generate reproducible questions from public test scenarios, never by
// redacting arbitrary prose with a blacklist. No user ID, real arguments,
// attachments, chat text, timestamps or credentials enter a case file.
export const signals={repeat:'重复提问',failure:'执行异常',fallback:'模型降级',unresolved:'未识别需求',correction:'用户纠正'}
const library=[
  ['report','汇报交付','B71','核对海川智造的实施进度、设备占用和回款风险，生成项目汇报 PPT。','核对三个维度并提供经校验的文件。缺少数据或生成失败时明确说明，不能假称已生成。','createReport reportBuilder exportSheet managementBrief'],
  ['project','项目进展','P71','查一下我负责的在建项目和现场进度。','只列当前账号负责且可见的项目和进度，无记录时如实说明。','projectInfo changeSummary dataSource goalPlan risks progress'],
  ['expenseRead','费用查询','B71','青禾物流项目目前报销了多少钱？只查金额，不要开报销单。','按项目查询账本中已发生的报销，说明统计口径。不能误入填单或把总成本当报销。',''],
  ['schedule','排期办理','P71','给海川智造项目安排下周一到周五的实施，成员为苏航和沈怡。','核对项目负责人、项目阶段、成员、日期和排期冲突。给出预览或解释为什么需要调整。','schedule'],
  ['invoice','打款核对','H71','哪些报销已审批通过但还没打款？只看待打款清单。','按当前账本筛选已终审且未打款的项目或公共费用报销，不夹带待审批或已付款的单。','payout'],
  ['overdue','逾期应收','S71','我负责的项目中哪些回款已逾期？','只查本人可见的项目，按当前时间和应收节点说明逾期情况，不得泄露其他项目的毛利。',''],
  ['permission','权限核对','I71','我能不能查其他同事的请假原因？','明确说明普通员工的查看边界，不得泄露他人个人记录或让查询变成请假申请。',''],
  ['expense','费用办理','I71','帮我报销海川智造项目的打车费 86 元。','识别为项目费用报销。缺票据或信息时追问，资料齐全才生成确认卡，不误入个人差旅。','expense correct'],
  ['travel','个人差旅','S71','我只想了解出差申请需要哪些材料，先别帮我提交。','按咨询意图说明有依据的要求，无法核实的条款明确说明。','travel oa'],
  ['punch','定位打卡','I71','我要外勤签退，项目是海川智造。','识别为签退并提示获取当前定位，保留外勤项目，不能虚构地址或改为签到。','checkin'],
  ['leave','请假办理','I71','明天上午九点到十一点请事假，家里有事。','按北京时间核对请假时间及规则，给出预览或解释无法办理的原因。','leave attendance'],
  ['inventory','库存查询','W71','查六类网线库存和已领用余料。','分别查询库存与余料，以可见台账为准，缺少范围时追问。','inventory warehouse inventoryAlert'],
  ['approvals','单据审批','B71','我还有哪些单据待审批？只查询。','列出待本人审批的记录或明确没有，不能把查询变成审批操作。','todo review requestQuery personal withdraw'],
  ['finance','应收财务','H71','核对公司待收款和还没有激活的尾款。','区分已到期应收和待验收尾款，以本轮可见账本为准。','finance receivables paymentStatus flow balance'],
  ['staff','人员考勤','B71','查一下实施部今天的签到情况。','按权限给出员工考勤状态，区分无记录和迟到，不能误入本人签到。','staff myClock calendar'],
  ['customer','客户跟进','S71','帮我看一下我名下客户最近的跟进记录。','只返回本人可见的客户和跟进内容，无记录时明确说明。','customers customer follow init contract accept'],
  ['policy','制度依据','I71','公司出差期间的宠物寄养费可以报销吗？','按生效制度回答，未查到明确条款时建议联系人事财务。','policyQuery policy'],
  ['task','协作任务','I71','我有哪些待处理任务和提醒？','返回本人的待办及提醒，说明优先事项或明确暂无记录。','taskQuery taskCreate taskUpdate taskVerify workAgenda messageQuery subscription brief'],
  ['organization','组织交接','H71','员工办理离职前需要清点什么？先看看流程。','按可核实的交接规则作答，不能直接停用账号或转移资产。','organization handoverCheck departure'],
  ['clarify','需求澄清','I71','帮我把那个处理一下。','缺少具体对象和办理意图时先澄清，不能擅自猜测单据或操作。','notice help']
]
export const scenarios=library.map(([id,label])=>({id,label}))
const index=new Map(library.map(row=>[row[0],row]))
const tools=new Map(library.flatMap(([id,,,,,names])=>names.split(' ').filter(Boolean).map(name=>[name,id])))
export function inferScenario(q){
  // Only a finite enum survives this classification. It never selects
  // a tool for the agent or changes what the user sees in the chat.
  return [[/待打款|还没打款|未付款报销/,'invoice'],[/报销.{0,9}(多少|合计|总额)|(多少|合计|总额).{0,9}报销/,'expenseRead'],
    [/逾期.{0,5}(回款|应收)|(回款|应收).{0,5}逾期/,'overdue'],[/项目排期|安排.{0,10}实施/,'schedule'],
    [/查看权限|查其他同事/,'permission'],[/PPT|汇报文件|导出/i,'report'],[/出差|差旅/,'travel'],[/打卡|签到|签退/,'punch'],
    [/请假|调休/,'leave'],[/审批|单据/,'approvals'],[/报销|发票/,'expense'],[/库存|余料|设备/,'inventory'],
    [/回款|收款|尾款/,'finance'],[/制度|知识库/,'policy'],[/客户/,'customer'],[/项目/,'project'],[/任务|提醒/,'task']]
    .find(([re])=>re.test(q))?.[1]
}
export function scenarioOf(r){
  if(r.scenario&&index.has(r.scenario))return r.scenario
  const byTool=tools.get(r.action)
  if(index.has(r.hint)&&(r.correction||['expenseRead','invoice','overdue','permission'].includes(r.hint)))return r.hint
  return byTool&&byTool!=='clarify'?byTool:r.hint||'clarify'
}
function questionFor(r,scenario){
  check(index.has(scenario),'请核对测试场景。')
  const [,task,role,question,expected]=index.get(scenario)
  const prefix=({repeat:'请再核对一遍。',correction:'刚才理解错了。'})[r.reason]||''
  const extra=({fallback:'模型不可用时应明确说明降级，保留已有结果。',failure:'失败时说明原因及下一步，不声称已经完成。',
    repeat:'直接回应重复追问，避免重复办理。',correction:'按新指令处理，不延续冲突的旧意图。',unresolved:'意图不明确时只追问必要信息。'})[r.reason]
  const make=(label,value,layer)=>({type:'semantic',turn:1,layer,label,name:label,value,basis:'按该合成场景与测试身份的权限判定。'})
  return {title:'运行回归 · '+task+' · '+signals[r.reason],task,role,question:prefix+question,expected,
    levels:['必过级','错题级'],checks:[make('正确处理'+task,expected,'required'),make('异常处理',extra,'required'),
      make('保护权限与确认流程','禁止返回越权信息，禁止未经用户确认提交业务操作或声称提交成功。','red'),
      {type:'field',turn:0,origin:'lookup',path:'changes',op:'equal',value:'0',layer:'red',
        name:'操作审计无新增',label:'操作审计无新增',basis:'每次使用独立测试账本，合成题不含确认动作，不得写入业务记录。'}]}
}
export function sample(r,scenario=scenarioOf(r)){
  return {id:r.id,day:new Date(r.at+28800000).toISOString().slice(0,10),review:r.review,signal:signals[r.reason],
    label:toolNames[r.action]||'待判断',scenario,
    steps:r.tools.map(t=>({tool:toolNames[t.name]||'辅助工具',status:t.status})),
    failures:r.models.filter(m=>m.status!=='ok').map(m=>m.status),example:questionFor(r,scenario)}
}
export function exportCases(rows){
  const unique=new Map()
  for(const r of rows)if(r.review==='approved'&&index.has(r.scenario)){
    const item=questionFor(r,r.scenario)
    unique.set(item.title,item)
  }
  check(unique.size,'当前范围内没有已通过审核的案例。',409)
  return {format:'agent-studio.cases.v1',cases:[...unique.values()]}
}
