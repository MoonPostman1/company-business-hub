import {orgOps} from './organization.mjs'
import {alertRules,frequencies} from './attention.mjs'
import {proofTypes,taskUpdates,taskReviews} from './tasks.mjs'
import {canInspect,insights} from './insights.mjs'
import {B,H,S,W,P,I,allowed} from './core.mjs'
import {canAct} from './business.mjs'
import {topics} from './work-reports.mjs'
import {chatModels} from './chat-models.mjs'
import {toolNames,readTools,projectTools} from './agent-tools.mjs'
import {requestKinds,entryTypes,isOverview} from './agent-queries.mjs'

const daily=/今日简报|今天.{0,8}(?:要做什么|要处理|有哪些事|工作安排|注意什么|先做什么|有什么事|该做什么|工作简报)|工作简报|工作摘要|早上好/
const diagnosis=/诊断|结项|卡在哪|卡在什么|为什么没结|还缺什么|风险|复盘|项目概况|项目全貌/
const money=/回款|毛利|利润|资金|成本|收支|赚了|待收|尾款|还差多少钱|支出/
const assets=/设备|在途|资产|归库|进度|项目状态/
export const isBrief=q=>daily.test(q)
export const isDiagnosis=q=>diagnosis.test(q)
export function validatePermission(u,name){
  if(name==='managementBrief'||name==='handoverCheck')return allowed(u,B,H)
  if(Object.hasOwn(insights,name))return canInspect(u,name)
  if(name==='auditQuery')return allowed(u,B)
  if(['staff','exportSheet','createReport','brief','oa','travel'].includes(name))return true
  if(name==='flow')return allowed(u,B,H)
  if(name==='receivables'||name==='paymentStatus')return allowed(u,B,H,S)
  if(name==='customers')return allowed(u,B,S)
  return readTools.includes(name)||canAct(u,name)
}
export const accessible=validatePermission
// An explicit request for restricted data must reach the permission check.
// Additional steps are limited to data the user is allowed to see.
export function localPlan(route,ctx){
  const {q,u}=ctx,a=route.action
  if(ctx.selection)return [a,...(ctx.selection.remaining||[])]
  if(['impactPreview','dataSource','changeSummary','managementBrief'].includes(a))return [a]
  if(a==='brief')return ['todo','myClock',...(allowed(u,B,H,S)?['receivables']:['balance','personal'])]
  if(!readTools.includes(a)||isOverview(a,route.fields))return [a]
  const plan=new Set([a])
  if(projectTools.includes(a)){
    if(a==='risks')plan.add('projectInfo')
    if(assets.test(q))plan.add('projectInfo')
    const managerCosts=a==='projectInfo'&&allowed(u,P)&&/成本/.test(q)&&!/毛利|利润|现金流|资金|收支|回款/.test(q)
    if(a!=='paymentStatus'&&!managerCosts&&(money.test(q)||a==='risks'&&accessible(u,'flow'))){
      const limited=!accessible(u,'flow')&&allowed(u,S)&&!/利润|成本|资金|收支|毛利|赚|支出|现金流/.test(q)
      plan.add(limited?'paymentStatus':'flow')
    }
    if(diagnosis.test(q))plan.add('risks')
  }
  if(/我的待办|待审批|待我审批/.test(q))plan.add('todo')
  if(/还剩|余额|剩余|剩多少|还有多少/.test(q)&&/调休|年假/.test(q))plan.add('balance')
  return [...plan]
}

const str=description=>({type:'string',description})
const one=(...values)=>({type:'string',enum:values})
const flag=description=>({type:'boolean',description})
const numeric=description=>({anyOf:[{type:'number'},{type:'string'}],description})
const date=str('北京时间 YYYY-MM-DD'),dt=str('北京时间 YYYY-MM-DDTHH:mm')
const project_id=str('可见项目编号或用户提供的项目名')
const amount=numeric('人民币元，最多两位小数'),reason=str('用户提供的事由'),note=str('说明或记录')
const attachment=str('仅限本次本人已上传的附件编号，缺少时省略，不传文件或编码')
const invoice_no=str('发票号码，保留前导零'),voucher=str('凭证或流水编号')
const query=str('本次检索的原始问题或关键词')
const limit={type:'integer',minimum:1,maximum:50,description:'显示最近多少条，默认 20，汇总按全部匹配记录计算'}
const all_projects=flag('跨全部可见项目汇总，询问总数、排名或对比时启用')
const customer_name=str('客户姓名'),phone=str('客户手机，已脱敏时省略')
const personal={kind:str('申请类别，如请假或报销'),apply_id:str('本人申请编号')}
const request={apply_id:str('单据编号，不知道时省略并按申请人、项目筛选'),applicant:str('申请人姓名或工号'),project_id}
const dates={type:'array',items:date,maxItems:366,description:'要增加的日期，未指定则保留原配置'}
const punch=one('签到','签退')
const task_id=str('任务编号 TK-，只用用户原文或查询到的本人任务。未指定则省略')
const assignee=str('用户明确指定的负责人姓名或工号')
const assignment={assignee,project_id,title:str('交给这位负责人的事项'),due:str('截止日 YYYY-MM-DD 或带时间 YYYY-MM-DDTHH:mm'),
  requirement:str('用户要求交付的结果'),criterion:one(...proofTypes),asset_sn:str('归库设备编号或名称'),bill_id:str('催收或到账期次'),depends_on:str('需先核验的任务编号，或上一项')}
const labels={
  handoverCheck:'人事或老板核对正式交接事项及无人负责的业务，未指定员工时查全公司缺口。',
  organization:'人事和老板发起员工入职、调岗、停用、代理或工作交接。操作对象、日期与权限只采纳本机明确输入。',
  impactPreview:'只读测算审批、终止、实施排期或替补影响。假设语气必须使用本工具，不发起审批、变更或交办。',
  dataSource:'追溯项目、审批单的来源和计算依据，按当前权限核对原始记录。',
  changeSummary:'与本人上次查看同范围的基准对比，列出项目变化。',
  managementBrief:'汇总公司实收、支出、应收、逾期、审批、设备和项目进度，支持输出管理层汇报。',
  goalPlan:'筛选临近结项的项目，核对验收、回款、审批、资产与异常事项，列出可交办建议和相关任务进度，不提交任何变更。',
  taskQuery:'查已确认交办或接收的任务、期限、进展、阻塞、延期与核验记录。私人草稿另查 findMyWork',
  taskCreate:'交办正式任务，多个负责人分别填写 assignments。不会代办回款、归库或审批，只生成一张待确认清单',
  taskUpdate:'接收或推进本人负责的任务，反馈、申请延期或转交、提交结果核验',
  taskVerify:'交办人核验结果、退回、处理延期或转交、取消、催办。只用本人明确决定',
  createReport:'按权限生成汇报文件。综合核对项目进度、设备与回款时，选择项目综合并提供 project_id。单项可选项目、经营、应收或物资。仅提供下载。',
  review:'同意或驳回当前待我审批的单据，含归库质检、赔偿核价和维修分摊。不得猜测决定或报价',
  correct:'财务初审校正报销，只传需要修改的字段和修改说明 note',
  payout:'财务登记已通过报销的打款凭证',
  follow:'为本人名下客户记录跟进纪要',terminate:'老板终止项目，须提供原因',
  calendar:'更新午休、增补假日或补班、设置或关闭围栏，只传用户要求变更的值',
  departure:'发起在职员工离职设备交接清点',policy:'发布制度新版本。已上传的文件由服务器读取正文和元数据',
  brief:'生成今日简报，汇总待办、打卡及权限内的应收或假期',
  staff:'查询在职员工、考勤或概况，普通员工仅查本人。日期起止均含当日',
  paymentStatus:'查本人可见项目的回款和应收，不含成本及利润',
  projectInfo:'列出或对比可见项目，按阶段、本人参与筛选。单项目查成员、负责人、排期、客户、设备及现场进度汇报',
  risks:'诊断项目结项障碍和下一步',
  flow:'查单项目或全公司财务总览、公共费用、项目毛利对比及逐笔流水。按指定期间统计收支与流水，未指定时返回累计值',
  personal:'查询本人申请进度或编号',withdraw:'仅预览撤回本人在审申请，未指定时列出候选',
  receivables:'查应收与逾期、待激活尾款、开票及催收记录',
  inventory:'按物资名称、项目、状态、责任人查设备、库存或耗材领用及可退余料台账',
  policyQuery:'查制度条文、在用版本目录或实际考勤配置。制度无依据必须拒答',
  requestQuery:'查询权限内单据、审批历史和驳回意见，按人、项目、状态筛选。已通过待打款报销用 unpaid',
  messageQuery:'查询本人收到的站内通知与日报、周报、月报原文',
  auditQuery:'仅老板可查已完成操作的脱敏审计日志，可按经办人、操作和关键词过滤',
  balance:'查询调休、年假与补签余额',todo:'待本人审批的单据',myClock:'只查询本人今日打卡情况',
  checkin:'本人现在签到、签退或打卡。即使缺少定位也要调用，浏览器随后获取位置。外勤传项目，不能代签',
  attendance:'申请补签或加班。忘记签到或签退应补签，不用现场定位',
  bulletin:'查看权限内的日报、月报、周报',exportSheet:'生成有权限下载的 Excel 报表入口',
  customers:'查询客户列表、履约信用、跟进纪要与关联项目，立项可先按姓名、单位或电话查客户编号',
  init:'客户项目或内部项目立项。可直接按客户姓名或公司匹配，禁止猜测编号。内部项目无需客户。合同金额仅为拟签约金额，单位元',
  expense:'仅在用户要新办中台报销时准备草稿。查询报销金额请用查询工具',
  travel:'整理出差行程交接草稿',oa:'展示个人 OA 交接入口，不执行操作'
}
// Schemas describe optional inputs. A partial draft is useful; required slots
// and all business constraints are checked by the server, never by the model.
export const draftSchemas={
  organization:{operation:one(...orgOps),target_user_id:str('员工工号或姓名'),employee_name:str('新员工姓名'),dept:str('部门'),
    roles:{type:'array',items:one(B,H,S,W,P,I),maxItems:6},successor_id:str('接手人工号或姓名'),from:date,to:date,delegation_id:str('代理记录编号'),reason},
  subscription:{scope:one('personal','company'),operation:one('规则','免打扰','稍后提醒','恢复提醒'),rule:one(...Object.keys(alertRules)),
    enabled:flag('接收站内预警'),frequency:one(...frequencies,'跟随公司'),not_before:str('每天最早通知时间 HH:mm'),quiet_start:str('免打扰开始 HH:mm'),quiet_end:str('免打扰结束 HH:mm'),
    until:dt,event_id:str('由本人工作清单确定'),threshold:numeric('公司规则阈值'),recipients:{type:'array',items:str('原有接收范围'),maxItems:6}},
  taskCreate:{...assignment,assignments:{type:'array',items:{type:'object',properties:assignment,additionalProperties:false},minItems:1,maxItems:8}},
  taskUpdate:{task_id,operation:one(...taskUpdates),note,new_due:assignment.due,target_user_id:assignee},
  taskVerify:{task_id,operation:one(...taskReviews),note,assignee,project_id,target_user_id:assignee},
  review:{...request,kind:one(...requestKinds),decision:one('同意','驳回'),note,
    quality:one('合格','正常损耗可修','正常损耗报废','人为损坏可修','人为损坏不可修','遗失'),amount,share:numeric('维修费个人承担金额，元')},
  payout:{...request,voucher},
  correct:{...request,invoice_no,invoice_code:str('发票代码'),invoice_title:str('发票抬头'),tax_id:str('税号'),amount,date,reason,note},
  follow:{customer_id:str('客户编号'),customer_name,company_name:str('客户单位'),note,next_contact:date,opportunity_stage:one('初步接触','需求确认','报价','洽谈','成交','暂停')},
  terminate:{project_id,reason},departure:{target_user_id:str('离职员工工号或姓名')},
  calendar:{lunch_start:str('HH:mm'),lunch_end:str('HH:mm'),holidays:dates,workdays:dates,
    lat:numeric('围栏中心纬度'),lng:numeric('围栏中心经度'),radius:numeric('半径，米'),clear_fence:flag('明确要求关闭围栏')},
  policy:{title:str('制度名'),policy_category:one('考勤请假','财务报销','仓库管理','常见问题','经验案例'),version:str('版本号'),effective:date,content:str('用户提供的制度原文'),attachment},
  leave:{leave_type:one('年假','事假','病假','调休','孕产假'),start_dt:dt,end_dt:dt,reason,attachment,description:note},
  attendance:{apply_type:one('补签','加班'),target_date:date,kind:punch,clock_time:str('HH:mm'),project_id,reason},
  checkin:{kind:punch,project_id,attachment,description:note},
  customer:{name:customer_name,phone,company_name:str('单位名称'),entity_type:one('公司','个人'),address:str('客户地址'),attachment},
  init:{project_type:one('客户项目','内部项目'),customer_id:str('客户编号'),customer_name,company_name:str('客户公司名称'),phone,
    project_name:str('新项目名称'),manager:str('用户指定的项目经理工号或姓名'),estimated_amount:numeric('拟合同金额，元'),budget:numeric('内部项目预算，元'),remark:note},
  expense:{project_id,cost_center:one('指定项目','公司公共费用'),type:one('差旅','办公','招待','其他'),amount,date,reason,invoice_no,
    invoice_title:str('发票抬头'),invoice_code:str('发票代码'),tax_id:str('税号'),attachment},
  warehouse:{min_stock:numeric('耗材入库时可指定安全库存'),due:date,action_type:one('入库','拿取','归库','转交','维修','遗失','修复','核销赔偿'),project_id,
    asset_sn:str('设备 SN 或名称'),sku:str('耗材 SKU 或名称'),name:str('物资名称'),qty:numeric('正整数数量'),cost:numeric('入库单价，元'),
    target_user_id:str('接收人工号或姓名'),amount,cause:one('正常损耗','人为损坏'),reason,note,voucher,attachment,description:note},
  progress:{project_id,percent:numeric('完成百分比，0 至 100'),note,attachment,description:note},
  contract:{project_id,amount,days:numeric('账期天数'),tail_percent:numeric('尾款百分比，1 至 100'),first_due:date,attachment},
  schedule:{project_id,start:date,end:date,members:{type:'array',items:str('实施人员姓名或工号'),maxItems:100}},
  accept:{project_id,date,attachment},
  finance:{project_id,bill_id:str('应收节点编号或首款、尾款'),action:one('核销','开票','减免','催收'),received_amount:amount,invoice_amount:numeric('本次开票金额，省略为剩余可开金额'),voucher,invoice_no,note,reason},
  withdraw:personal
}
export const isDraft=name=>Object.hasOwn(draftSchemas,name)
export function catalog(u,scope){
  const admin=allowed(u,B,H)
  const period={year:str('YYYY'),month:str('YYYY-MM'),from:date,to:date}
  const project_ids={type:'array',items:project_id,maxItems:30,description:'只汇总这些项目'}
  const schemas={
    handoverCheck:{target_user_id:str('员工姓名或工号')},
    impactPreview:{scenario:one('审批','提前终止','人员排期','请假替补'),project_id,apply_id:str('单据编号'),kind:str('原单类型'),employee_id:str('工号或姓名'),from:date,to:date,days:numeric('工作日天数'),amount,bill_id:str('首款或尾款')},
    dataSource:{...admin?period:{},project_id,apply_id:str('单据编号'),subject:one('进度','设备',...admin||allowed(u,S)?['应收','催收']:[],...admin?['成本','流水','管理']:[])},
    changeSummary:{project_id},managementBrief:{...period,format:one('pptx','docx','xlsx')},
    goalPlan:{project_id,project_ids,format:one('pptx','docx','xlsx'),all_projects:flag('在执行范围内查全部待结项项目')},
    workAgenda:{rule:one(...Object.keys(alertRules)),settings:flag('查看提醒设置'),scope:one('personal',...allowed(u,B)?['company']:[]),alerts_only:flag('只看预警'),snoozed_only:flag('只看稍后提醒'),limit},
    taskQuery:{task_id,assignee,project_id,query,scope:one('all','issued','received'),status:one('待接收','已接收','处理中','阻塞','待核验','已完成','已取消'),
      overdue_only:flag('仅逾期'),no_feedback:flag('无反馈'),change:one('延期','转交'),open_only:flag('未结束'),pending_only:flag('等待当前用户处理'),from:date,to:date,limit},
    comparePeriods:{project_id,project_ids,...period,previous_from:date,previous_to:date},
    billingReconcile:{project_id,...period,status:one('已收未开','已开未收','全部')},
    businessHealth:{project_id,...period},riskScan:{project_id,limit},priorityWork:{limit},findMyWork:{kind:str('草稿工具名'),...period},
    employeeWorkload:{project_id,employee_id:str('实施人员姓名或编号'),from:date,to:date},
    conflictCheck:{project_id,employee_id:str('待核对实施人员姓名或编号'),from:date,to:date},
    inventoryAlert:{project_id,overdue_only:flag('仅查借用超期设备'),min_stock:numeric('查询用的库存预警数量')},projectTimeline:{project_id,...period},
    customerOpportunity:{customer_id:str('客户编号')},reminderHistory:{project_id,type:one('回款','设备','任务'),holder:str('接收人姓名或工号'),from:date,to:date,pending_only:flag('暂无跟进')},
    reminderDraft:{project_id,type:one('回款','设备'),holder:str('负责人姓名或工号'),asset_sn:str('具体设备编号或名称'),overdue_only:flag('仅催办已超过归还日的设备'),unfollowed_only:flag('近七日无催收记录')},
    reportBuilder:{topic:one(...topics(u)),format:one('pptx','docx','xlsx'),project_id,project_ids,...period,overdue_only:flag('只汇报逾期节点')},
    projectInfo:{project_id,project_ids,...period,event:one('验收','结项'),all_projects,project_type:one('客户项目','内部项目'),stage_filter:str('阶段名称或编号，如在建、实施中、待验收、已结项'),
      mine:flag('只查我负责或参与的项目'),include_progress:flag('查最近五条现场进度汇报，单项目默认包含')},
    paymentStatus:{project_id},flow:{project_id,project_ids:{type:'array',items:project_id,maxItems:30,description:'仅汇总明确选择的多个项目'},include_assets:flag('同时列出项目在途设备'),all_projects,include_entries:flag('列出最近 20 条流水'),entry_type:one(...entryTypes),
      public_only:flag('查看公司公共费用流水'),...period},risks:{project_id},
    staff:{employee_id:str('工号'),employee_name:str('员工姓名'),dept:str('在职部门'),from:date,to:date,
      filter:one('已签到','未签到','未签退','缺签','迟到','早退','外勤','请假','加班'),profile:flag('同时查询概况')},
    requestQuery:{...period,dept:str('申请人所在部门'),paid:flag('是否已打款'),apply_id:str('申请单编号'),kind:one(...requestKinds),status:one('审批中','已通过','已驳回','已撤回'),
      scope:one('all','todo','mine','unpaid'),applicant:str('申请人姓名或工号'),project_id,limit},
    messageQuery:{type:str('通知类型，如审批、归库、催收或考勤日报'),query,limit},
    auditQuery:{actor:str('经办人姓名或工号'),action:str('操作名称或代码，如请假、review'),query,limit},
    customers:{query,customer_name,phone,list_all:flag('列出全部可见客户'),overdue_only:flag('仅列出有逾期记录的客户')},
    inventory:{query:str('仅填具体物资名、SKU 或设备编号。按项目或责任人列出设备时省略 query'),category:one('all','assets','stock','alloc'),status:str('设备状态，如在库、外借、待质检、维修中'),
      project_id,holder:str('责任人姓名或工号'),mine:flag('只查本人持有的设备与耗材领用记录')},
    receivables:{project_id,bill_id:str('具体应收期次编号，查本期时包含已结清节点'),overdue_only:flag('只查已逾期'),tail_only:flag('仅尾款'),include_pending_tail:flag('包含待验收激活的尾款'),unbilled_only:flag('只查待开票节点')},
    policyQuery:{query,experience:flag('查经审核的经验案例，仅供参考'),history:flag('查看本人可见的历史版本，旧版不再生效'),list_docs:flag('列出生效制度与版本'),include_attendance_config:flag('查考勤日历、午休与围栏半径')},
    bulletin:{type:one('项目周报',...admin?['考勤日报','考勤月报','资金月报']:[])},
    createReport:{topic:one(...topics(u)),format:one('pptx','docx','xlsx'),project_id,project_ids,...period,overdue_only:flag('仅逾期')},
    exportSheet:{kind:one('attendance','expenses',...admin?['finance']:[],...allowed(u,B,H,W)?['stock']:[]),month:period.month,...admin?{project_id,project_ids,...period,columns:{type:'array',items:str('用户指定的导出列名，如申请人、日期、金额')},dept:str('申请人部门'),paid:flag('是否已打款')}:{}},
    personal,brief:{},balance:{},todo:{},myClock:{},travel:{},oa:{},...draftSchemas
  }
  if(!allowed(u,B)){
    const {threshold,recipients,...self}=schemas.subscription
    schemas.subscription={...self,scope:one('personal')}
  }
  if(!allowed(u,B,S)){
    schemas.init={...schemas.init}
    delete schemas.init.phone
  }
  if(!allowed(u,H))schemas.finance={project_id,bill_id:schemas.finance.bill_id,action:one('催收'),note}
  const actions=[...allowed(u,P,I)?['拿取','归库','转交','维修','遗失']:[],
    ...allowed(u,W)?['入库','修复']:[],...allowed(u,H)?['核销赔偿']:[]]
  schemas.warehouse={...schemas.warehouse,action_type:one(...actions)}
  if(!allowed(u,W)){delete schemas.warehouse.cost;delete schemas.warehouse.min_stock}
  if(scope?.organization?.manageDirectory===false)delete schemas.organization
  if(scope&&!scope.requests.some(r=>r.canReview))delete schemas.review
  return Object.entries(schemas).filter(([name])=>accessible(u,name)).map(([name,properties])=>({
    type:'function',function:{name,description:(labels[name]||toolNames[name])+(insights[name]?'。例如'+insights[name][3]:'')+(isDraft(name)?'。只预览，缺什么就追问。':''),
      parameters:{type:'object',properties,additionalProperties:false}}
  }))
}

export function argumentsFor(schema,raw){
  const input=typeof raw==='string'?JSON.parse(raw||'{}'):raw
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('工具参数须为对象')
  const fields={}
  for(const [k,spec] of Object.entries(schema)){
    if(!Object.hasOwn(input,k))continue
    let v=input[k]
    if(typeof v==='string')v=v.trim()
    if(v==null||v==='')continue
    if(spec.type==='array'){
      if(typeof v==='string'&&['holidays','workdays'].includes(k))v=v.split(/[，,、\s]+/)
      if(!Array.isArray(v)||v.length>spec.maxItems||v.length<(spec.minItems||0))throw Error('列表格式有误')
      if(spec.items.type==='object')v=v.map(row=>argumentsFor(spec.items.properties,row))
      else{
        if(v.some(x=>typeof x!=='string'||!x.trim()||x.length>100))throw Error('列表格式有误')
        v=v.map(x=>x.trim())
      }
    }else if(spec.type==='boolean'){
      if(v==='true'||v==='false')v=v==='true'
      if(typeof v!=='boolean')throw Error('布尔参数有误')
    }else{
      if(typeof v==='number'&&Number.isFinite(v)&&!spec.anyOf)v=String(v)
      if(!(typeof v==='string'&&v.length<=1200||spec.anyOf&&Number.isFinite(v)))throw Error('参数格式有误')
    }
    fields[k]=v
  }
  return fields
}

export async function modelPlan({key,provider='deepseek',budget,signal,meter},messages,tools,finalOnly){
  const done=meter?.model(provider)
  let usage
  try{
    const message=await completion({key,provider,budget,signal},messages,tools,finalOnly,value=>{usage=value})
    done?.(usage)
    return message
  }catch(error){done?.(usage,error);throw error}
}
async function completion({key,provider,budget,signal},messages,tools,finalOnly,record){
  const {model,url}=chatModels[provider]
  const response=await fetch(url,{method:'POST',redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(18000)]):AbortSignal.timeout(18000),
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
    body:JSON.stringify({model,messages,tools,tool_choice:finalOnly?'none':'auto',stream:false,max_tokens:1500,
      ...(provider==='deepseek'?{thinking:{type:'disabled'}}:{})})})
  if(!response.ok)throw Object.assign(Error('模型请求失败'),{status:response.status})
  const data=await response.json(),message=data.choices?.[0]?.message
  record(data.usage)
  budget?.charge(data.usage?.total_tokens,{messages,tools},message)
  if(!message||typeof message.content!=='string'&&!Array.isArray(message.tool_calls))throw Object.assign(Error('模型响应无效'),{code:'BAD_MODEL_RESPONSE'})
  return message
}
export function failureNotice(err,hasResults,provider='deepseek'){
  // Only known codes are public. The provider response and request headers
  // must never end up in chat history, error messages or downloaded files.
  const service=provider==='aihubmix'?'AIHubMix':'DeepSeek'
  const cause=({401:'密钥验证失败，请切换模型或更新本机密钥',402:'模型账户余额不足',
    403:'没有模型访问权限',429:'请求过于频繁，请稍后再试'})[err.status]
  let why
  if(err.status)why=service+'（HTTP '+err.status+'）'+(cause||(err.status>=500?'服务暂时不可用':'未接受本次请求'))
  else if(err.code==='HARNESS_UNAVAILABLE')why='DeepSeek Harness 未能启动，请检查本机运行组件'
  else if(err.name==='TimeoutError')why=service+' 请求超时'
  else if(err.code==='BAD_MODEL_RESPONSE'||err instanceof SyntaxError)why=service+' 返回的数据格式异常'
  else if(err.cause?.code||err.message==='fetch failed')why='无法连接 '+service+'，请检查网络'
  else why='本机助手未能完成本轮任务'
  return why+(hasResults?'，已保留本轮工具结果并在本地汇总。':'，已用本地工具处理。')
}
