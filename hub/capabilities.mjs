import {insights} from './insights.mjs'
import {B,H,P,W,I,allowed} from './core.mjs'
import {catalog,isDraft} from './agent-planner.mjs'
import {canAct} from './business.mjs'

// Navigation, help and the chat toolbar share this presentation of the tools.
// The actual authority still comes from catalog, view, and apply on the server.
const sections=[
  ['home','工作概览',[
    ['impactPreview','影响预演','如果批准我的加班申请，调休会增加多少？'],
    ['dataSource','数据来源','核对项目的数据来源'],
    ['changeSummary','变化分析','所有项目自上次查看后有什么变化？'],
    ['managementBrief','管理汇报','生成本月管理汇报 PPT'],
    ['brief','今日简报','今天有哪些事要处理？'],
    ['bulletin','工作报告','查看项目周报'],
    ['createReport','生成汇报文件','生成所有项目的进度汇报 PPT'],
    ['exportSheet','导出报表','导出考勤月报']]],
  ['agenda','工作清单',[
    ['workAgenda','我的工作清单','查看我的工作清单'],
    ['subscription','提醒设置','开启我的签到提醒']]],
  ['assignments','协作任务',[
    ['taskQuery','查协作任务','查看我负责的任务'],
    ['taskCreate','交办任务','我要交办任务'],
    ['taskUpdate','更新任务','接收任务'],
    ['taskVerify','核验任务','核验通过任务']]],
  ['approval','审批中心',[
    ['todo','待我审批','我的待办'],
    ['personal','我的申请','我的申请进度'],
    ['requestQuery','审批记录','最近有哪些被驳回的申请？'],
    ['review','处理审批','审批我的待办'],
    ['withdraw','撤回申请','撤回我的请假申请']]],
  ['messages','消息中心',[['messageQuery','站内通知','我的最新消息']]],
  ['attendance','考勤请假',[
    ['myClock','我的打卡','查看我今天的打卡记录'],
    ['staff','考勤记录','查询我本月的考勤'],
    ['balance','假期余额','我的年假还剩多少？'],
    ['checkin','上班签到','我要签到'],
    ['checkin','下班签退','我要签退'],
    ['leave','请假','明天下午请事假，家里有事'],
    ['attendance','补签与加班','申请加班，昨天，原因是现场联调'],
    ['calendar','工作日历与围栏','把午休改成 11:45 到 13:15'],
    ['departure','离职设备清点','发起员工离职设备清点']]],
  ['crm','客户管理',[
    ['customers','客户与跟进','客户列表'],
    ['customer','客户建档','新增客户'],
    ['follow','记录跟进','新增客户跟进纪要']]],
  ['projects','项目管理',[
    ['goalPlan','结项核查与处理计划','整理所有即将结项的项目，生成处理计划'],
    ['projectInfo','项目进展与成员','我参与了哪些项目？'],
    ['risks','结项检查','检查项目结项条件'],
    ['init','客户项目立项','给客户新建项目'],
    ['init','内部项目立项','新建内部项目，项目名是办公网络升级，预算3万元'],
    ['contract','签订合同','提交项目合同'],
    ['schedule','排期与分工','安排项目排期'],
    ['progress','现场汇报','汇报项目进度'],
    ['accept','发起验收','提交项目验收单'],
    ['terminate','终止项目','终止项目，原因是客户取消']]],
  ['finance','财务管理',[
    ['expense','费用报销','提交费用报销'],
    ['flow','收支与成本','查看全公司总收支和资金流水'],
    ['paymentStatus','回款情况','查询项目回款情况'],
    ['receivables','应收与催收记录','有哪些逾期款项？'],
    ['finance','核销、开票、催收与减免','登记项目首款核销'],
    ['correct','财务初审校正','校正报销发票'],
    ['payout','报销打款登记','登记报销打款凭证']]],
  ['warehouse','仓库管理',[
    ['inventory','设备、库存与余料','查看我的设备'],
    ['warehouse','物资流转','领用设备']]],
  ['knowledge','知识库',[
    ['policyQuery','制度与条款','知识库有哪些制度文档？'],
    ['policy','发布制度','发布考勤请假制度']]],
  ['organization','组织管理',[
    ['handoverCheck','交接检查','检查有没有无人负责的业务'],
    ['organization','入职、调岗、代理与交接','办理员工入职']]],
  ['audit','操作日志',[['auditQuery','操作审计','查看最近的操作日志']]]
]
for(const [name,[label,,page,example]] of Object.entries(insights))sections.find(x=>x[0]===page)[2].push([name,label,example])
const linked=new Set(['taskUpdate','taskVerify','review','withdraw','payout','correct','finance'])
export function capabilities(u,scope){
  const tools=new Map(catalog(u,scope).map(t=>[t.function.name,t.function.parameters.properties]))
  const groups=[]
  for(const [page,title,entries] of sections){
    const items=[]
    for(let [name,label,example] of entries){
      if(!tools.has(name))continue
      if(name==='staff'&&allowed(u,B,H)){label='员工与考勤';example='查询全员签到情况'}
      if(name==='finance'&&!allowed(u,H)){label='记录催收';example='登记项目尾款催收记录'}
      if(name==='warehouse'){
        label=tools.get(name).action_type.enum.join('、')
        example=allowed(u,W)?'耗材入库':allowed(u,I,P)?'领用设备':'核销赔偿'
      }
      if(name==='projectInfo'&&allowed(u,B,H,W))example='所有项目的进度和负责人'
      if(name==='init'&&label.startsWith('客户')){
        const c=scope.customers.find(c=>c.owner===u.id)
        example=c?'给'+c.company+'添加一个项目，叫现场改造二期':'新建客户项目，项目名是现场改造二期'
      }
      const defaults=name==='init'?{project_type:label.startsWith('内部')?'内部项目':'客户项目'}:
        name==='checkin'?{kind:label.slice(-2)}:undefined
      items.push({name,label,example,defaults,write:isDraft(name),form:isDraft(name)&&!linked.has(name)})
    }
    if(items.length)groups.push({page,title,items})
  }
  return groups
}

export function capabilityHelp(q,u,getScope){
  const text=q.trim().replace(/[？！。!?]+$/,'').replace(/^(?:请问|帮我|请帮我)/,'')
  if(/^(?:我|当前身份)?(?:能否|能不能|可以|有权限|能|如何|怎么)(?:发起|申请|办理)?(?:立项|新建项目|添加项目|创建项目)(?:吗|么)?$/.test(text)){
    if(!canAct(u,'init'))return {intent:'blocked',permission_passed:false,reply_to_user:'当前身份不能发起立项。可以请销售、人事财务、项目经理或老板发起。'}
    const scope=getScope()
    const independent=scope.users.some(v=>!v.disabled&&v.id!==u.id&&allowed(v,B))
    const reply=independent?'你可以发起客户项目或内部项目。告诉我项目名、关联公司和项目经理，内部项目无需客户。点击确认后由老板审批。':
      '你有立项权限，但目前没有独立审批人。立项不能自审，请配置另一位老板，或请财务、销售或项目经理发起。'
    return {intent:'capabilities',permission_passed:true,link:'projects',reply_to_user:reply,
      suggestions:independent?['新建客户项目','新建内部项目']:[]}
  }
  const general=/^(?:(?:请问|告诉我|工作台|办公助手)?(?:你|我|当前身份|这里|现在)?(?:都|可以|能|能够|支持|有){0,3}(?:做什么|办什么|办理什么|哪些功能|哪些业务|哪些操作|帮我做什么)|功能列表|全部功能|办公工具|帮助)$/.test(text)
  if(text==='查看协作任务')return
  const section=sections.find(([,title])=>[title,title.replace(/管理|中心/,'')].some(k=>
    ['打开','进入','前往','查看'].some(v=>text===v+k)||
    ['有哪些功能','能做什么','可以做什么','能办什么','有哪些操作','支持哪些业务','的功能'].some(v=>text===k+v)))
  const specific=!!section
  if(!general&&!specific)return
  const groups=capabilities(u,getScope())
  const selected=specific?groups.find(g=>g.page===section[0]):null
  if(specific&&!selected)return {intent:'blocked',permission_passed:false,reply_to_user:'当前身份没有这个栏目的访问权限。'}
  const lines=selected?[selected.title+'可以办理或查询的事项',selected.items.map(v=>v.label).join('、')]:
    ['你可以直接说出要办的事。',...groups.map(g=>g.title+' · '+g.items.map(v=>v.label).join('、'))]
  return {intent:'capabilities',permission_passed:true,link:selected?.page,
    suggestions:selected?.items.map(x=>x.example),reply_to_user:lines.join('\n')+'\n查询会直接返回结果，办理业务需核对确认卡后再提交。'}
}
