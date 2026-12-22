import {orgInput,orgResult} from './organization-input.mjs'
import {decisionInput,decisionReads,decisionResult,isImpact,replacement} from './decision.mjs'
import {basisFor} from './sources.mjs'
import {queryChecks,verifyDelivery} from './result-check.mjs'
import {goalTurn} from './goal-input.mjs'
import {closurePlan} from './goal-plan.mjs'
import {attentionTurn,workAgenda} from './agenda.mjs'
import {taskTurn,taskSlots} from './task-input.mjs'
import {insights,inspect,insightRequest} from './insights.mjs'
import {applyPreferences,formatFor} from './preferences.mjs'
import {reportFormat,reportRequest,reportData} from './work-reports.mjs'
import {turnBudget} from './harness/budget.mjs'
import {teamFor,delegateTool} from './harness/specialists.mjs'
import {invokeHarness,trajectory} from './harness/runtime.mjs'
import {B,H,S,Problem,check,permit,allowed,required,day,nextDay,yuan,money,visible} from './core.mjs'
import {accessAnswer,leaveBalances} from './agent-access.mjs'
import {initInput,initFollowup,requestsInit} from './agent-init.mjs'
import {outstanding} from './projects.mjs'
import {searchPolicy,fallback,knowledgeRequest,policyVersions,searchExperience} from './knowledge.mjs'
import {actor,canAct,view,inboxFor} from './business.mjs'
import {retry} from './documents.mjs'
import {dashBase} from './cloud.mjs'
import {employeeRoute,employeeQuery} from './employee-query.mjs'
import {accessible,argumentsFor,catalog,failureNotice,isBrief,isDiagnosis,isDraft,localPlan,modelPlan} from './agent-planner.mjs'
import {assistantText,encode,observation,promptMessages,publicArgs,redactor,restrictedRequest,scopeFor} from './agent-context.mjs'
import {evidenceFor,constrainFields} from './agent-evidence.mjs'
import {isOverview,mergeLedgers,queryFields,queryTools} from './agent-queries.mjs'
import {readIntent} from './agent-query-input.mjs'
import {bindFields} from './agent-binding.mjs'
import {editing,planTool,proposedPlan} from './agent-continuity.mjs'
import {draftIntent,expenseHistory,expenseReason,fillLocalDraft,inspectionEvidence,withoutRequestId} from './agent-draft-input.mjs'
import {cancelPunch,punchIntent,preparePunch,wrongPunchPlan} from './agent-punch.mjs'
import {acceptsFile,draftFields,forUpload,normalizeEntities} from './agent-entities.mjs'
import {chooseProject,inventoryMatches,otherTool,projectTools,toolNames} from './agent-tools.mjs'

const short={organization:'organization_change',handoverCheck:'handover_check',impactPreview:'impact_preview',dataSource:'data_source',changeSummary:'change_summary',managementBrief:'management_brief',createReport:'work_report',requestQuery:'request_query',messageQuery:'message_query',auditQuery:'audit_query',staff:'employee_query',paymentStatus:'project_receipts',risks:'project_review',myClock:'attendance_query',exportSheet:'report_export',personal:'my_requests',inventory:'warehouse_query',receivables:'receivable_query',travel:'travel_prepare',oa:'oa_handoff',withdraw:'request_withdraw',checkin:'attendance_checkin',attendance:'attendance_apply',leave:'leave_apply',customer:'customer_create',init:'project_init',expense:'expense_submit',
  warehouse:'warehouse_action',policyQuery:'policy_qa',flow:'finance_query',customers:'customer_search',projectInfo:'project_query',bulletin:'report_query',todo:'approval_query',balance:'leave_balance',progress:'progress_create',contract:'contract_submit',accept:'acceptance_submit',finance:'payment_update',schedule:'project_schedule',help:'clarify'}
Object.assign(short,{goalPlan:'closure_plan',workAgenda:'work_agenda',subscription:'reminder_subscription',taskQuery:'task_query',taskCreate:'task_create',taskUpdate:'task_update',taskVerify:'task_verify',review:'approval_review',payout:'expense_payout',correct:'expense_correct',follow:'customer_follow',
  terminate:'project_terminate',departure:'employee_departure',calendar:'attendance_calendar',policy:'policy_publish'})
const slotNames={until:'提醒时间',quiet_start:'免打扰开始时间',quiet_end:'免打扰结束时间',task_id:'任务编号',new_due:'新的截止时间',operation:'操作',assignee:'负责人',due:'截止时间',first_due:'首款到期日',apply_id:'单据',name:'客户姓名',phone:'电话',address:'地址',company_name:'公司',project_id:'项目',customer_name:'客户姓名',customer_id:'客户档案',project_name:'项目名称',manager:'项目经理',
  decision:'审批决定（同意或驳回）',quality:'归库质检结果',share:'个人承担金额',correction:'至少一项要校正的票据字段',invoice_code:'发票代码',
  title:'制度名',policy_category:'制度分类',version:'版本号',content:'制度正文或原件',lng:'经度',radius:'围栏半径',
  start_dt:'开始时间',end_dt:'结束时间',leave_type:'假别',reason:'原因',target_date:'班次日期',apply_type:'申请类型',kind:'打卡类型',clock_time:'补签时间',
  asset_sn:'设备 SN 或耗材 SKU',action_type:'物资操作',target_user_id:'接收人',amount:'金额',attachment:'上传原件',cost_center:'费用归属',qty:'数量',cause:'损耗类别',type:'费用类型',date:'日期',lat:'获取定位',
  invoice_no:'发票号码',invoice_title:'发票抬头',percent:'进度',note:'说明',days:'账期',tail_percent:'尾款比例',members:'实施人员',start:'开工日',end:'结束日',bill_id:'应收节点',received_amount:'收款金额',voucher:'收款凭证',action:'财务操作',cost:'入库单价'}
const needs={taskCreate:[],taskUpdate:[],taskVerify:[],checkin:['kind','lat'],attendance:['apply_type','target_date','reason'],leave:['leave_type','start_dt','end_dt','reason'],
  review:['apply_id','decision'],payout:['apply_id','voucher'],correct:['apply_id','note'],follow:['customer_id','note'],
  terminate:['project_id','reason'],departure:['target_user_id'],calendar:[],policy:['title','policy_category','version','content'],
  customer:['name','phone','company_name','address'],init:['project_name','manager'],expense:['attachment','cost_center','type','amount','date','invoice_no','invoice_title','reason'],
  warehouse:['action_type','asset_sn'],progress:['project_id','percent','note'],contract:['project_id','amount','attachment','days','tail_percent'],
  schedule:['project_id','members','start','end'],accept:['project_id','date','attachment'],finance:['project_id','bill_id']}
import {bindActions,bindQuery,validateBusiness,validateIntent,readOnlyTurn,verifyFacts} from './agent-guardrails.mjs'
import {amountIn,resolveDateTime,workingEnd,statedMinutes,periodFor} from './business-input.mjs'
const picked=(q,re)=>q.match(re)?.[1]?.trim()
const supported=(s,u)=>s.projects.filter(p=>visible(p,u))
function standardIntent(q,materials,last,context,projectRelated,matches){
  if(/出差申请.{0,8}(?:进度|状态|到哪|审批|谁)|(?:撤回|查询|查看).{0,6}出差申请|(?:TR|EX)-\d{8}-\d+|差旅.*(?:PPT|汇报)|费用.*PPT|(?:原|课堂)\s*OA|发票夹/i.test(q))return 'oa'
  if(/导出|下载.*(?:表|Excel)/i.test(q))return 'exportSheet'
  if(isBrief(q))return 'brief'
  if(/撤回/.test(q)&&!/怎么|如何/.test(q))return 'withdraw'
  if(/我(?:的|提交的|发起的).{0,6}(?:申请|报销|请假|单据).{0,6}(?:进度|状态|到哪|谁|通过|列表|[？?]|$)|查询申请|审批进度|我的单据|我提交了什么/.test(q))return 'personal'
  if(/差旅申请|申请出差|出差申请|^出差[！。!]*$|(?:我要|我想|帮我办|安排|准备)出差|出差预算|出差.{0,12}(?:办理|安排|搞定)|去.{2,8}出差/.test(q)&&!/报销|制度|标准是什么/.test(q))return 'travel'
  if(isDiagnosis(q)&&!/(请假|制度|报销|仓库规定)/.test(q))return 'risks'
  if(/(?:哪些|全部|所有|有没有|汇总|有几笔|还有谁).{0,8}(?:逾期|应收|待收|尾款|没回款|欠款)|逾期(?:项目|款项|清单)|谁还没付款/.test(q)||!matches.length&&!context?.project&&/逾期|应收汇总/.test(q))return 'receivables'
  if(materials.length&&last==='warehouse'&&context.missing?.includes('asset_sn')&&!/查|看|库存|报销|报账/.test(q))return 'warehouse'
  if(materials.length&&/归库|退库/.test(q)&&!/查|看|怎么|如何|制度|报销|报账/.test(q))return 'warehouse'
  if((materials.length||/我名下|我的设备|库存|查询物资|我借了|设备清单|EQ-\d+|MAT-\d+/i.test(q))&&!/领用|拿取|归库|报修|借用|维修|转交|交给|遗失|退库|报销|报账/.test(q))return 'inventory'
  if(/设备|在途|资产|谁拿着|谁保管|谁在用|在谁手|还了没/.test(q)&&!/拿取|领用|借用|报修|维修|转交|交给|遗失|申请归库|我要归库|怎么|如何|制度/.test(q))return projectRelated?'projectInfo':'inventory'
  if(/(?:考勤|签到|打卡).{0,4}(?:日报|月报|总表)|(?:现金流|资金)月报|项目周报/.test(q))return 'bulletin'
  if(/(还有多少没收|回款了没|回款了吗|收回多少|欠多少|还有多少钱没收|现金流|赚了|赚钱吗|赚多少|收了多少|毛利|利润|资金|收支|成本|花了多少|回款情况|回款多少|回了多少|待收|还差多少|剩多少尾款|多少钱没收|总账|支出|查.*尾款|尾款.{0,6}(?:多少|呢|还差|还剩)|回款呢|合同额)/.test(q))return 'flow'
  if(/(待办|待我|待审批|审批列表|要我审批)/.test(q))return 'todo'
  if(/(余额|剩多少|还有多少|剩余|还剩|我(?:现在)?有多少|我还能休|我还能请)/.test(q)&&/调休|年假|补签/.test(q))return 'balance'
  if(projectRelated&&/进度|进展|项目.{0,6}怎么样/.test(q)&&!/汇报.*进度|更新进度|提交进度|制度|规定|审批进度/.test(q))return 'projectInfo'
  if(/制度|规定|可以吗|怎么|如何|证明|宠物|寄养|多少天|是否|几次|需要什么|能不能|上限|几天|什么材料|能报|能请|能调/.test(q))return 'policyQuery'
  if(/补签|补打卡|申请加班|加班申请/.test(q))return 'attendance'
  if(/请假|事假|病假|年假|调休|孕产假/.test(q))return 'leave'
  if(/打卡|签到|签退|上班打卡|下班打卡/.test(q))return 'checkin'
  if(/新建客户|客户建档|录入客户|添加客户|新增客户|客户.*建档|建客户/.test(q))return 'customer'
  if(/查.*客户|客户.*(电话|地址|资料|联系)|搜索.*客户/.test(q))return 'customers'
  if(/归库|交给|领用|拿取|转交|借用|报修|维修|退库|遗失/.test(q))return 'warehouse'
  if(/报销|报账/.test(q))return 'expense'
  if(/汇报.*进度|更新进度|提交进度|进度.*%/.test(q))return 'progress'
  if(/查.*项目|项目进度|进度呢|进展|在途|项目状态|项目.{0,4}(?:到哪|怎么样)/.test(q))return 'projectInfo'
  if(/提.*验收|上传验收/.test(q))return 'accept'
  if(/上传合同|签约|提交合同/.test(q))return 'contract'
  if(/回款/.test(q)&&projectRelated&&!/登记|录入|确认|核销|开票|催收|到账/.test(q))return 'flow'
  if(/回款|开票|催收/.test(q))return 'finance'
  if(/排期|分配成员/.test(q))return 'schedule'
}
function parse(q,s,u,today,context,file,punch,binding){
  const matches=chooseProject(s,u,q),materials=inventoryMatches(s,u,q)
  const report=!file&&reportRequest(q)
  if(report)return {action:'createReport',fields:{...report,project_id:matches.length===1?matches[0].id:
    /这个|该项目|它的|刚才/.test(q)?context?.project:undefined}}
  if(punch?.type==='policy')return {action:'policyQuery',fields:{}}
  if(punch?.type==='proxy')return {action:'staff',fields:{issue:'不能替其他员工打卡。可以按姓名查询已登记的考勤记录。'}}
  if(closureQuestion(q)&&!file)return {action:'risks',fields:{
    project_id:matches.length===1?matches[0].id:!matches.length&&/这|该项目|本项目|它|能结项|还没结项/.test(q)?context?.project:undefined}}
  const continuingInit=!file&&initFollowup(q,context)
  if(!file&&(requestsInit(q)||continuingInit))
    return {action:'init',fields:initInput(q,continuingInit?context:null),continuation:continuingInit}
  const draft=punch?.type==='missed'?'attendance':punch?.type==='live'?'checkin':draftIntent(q,context,file)
  if(!draft&&binding?.type==='bill'&&!matches.length&&/这笔|本期|这期|开票状态|催收记录|还差|剩余|逾期/.test(q))
    return {action:'receivables',fields:{}}
  if(!draft&&binding?.type==='request'&&/谁|进度|审批|流转|状态|详情|情况|意见|原因|历史|到哪|通过|这张|这笔/.test(q)&&!/撤回|关联单据|REQ-/i.test(q))
    return {action:'requestQuery',fields:{}}
  if(!draft&&binding?.type==='customer'&&/跟进|纪要|项目|情况|联系|信用|电话|资料|客户|公司|谁负责/.test(q)&&!matches.length&&!/所有客户|哪些客户|客户列表/.test(q))
    return {action:'customers',fields:{}}
  if(!draft&&['asset','stock'].includes(binding?.type)&&/库存|谁|哪里|在哪|多少|情况|状态|详情|剩余|在库/.test(q))
    return {action:'inventory',fields:{}}
  if(!draft&&binding?.project_id&&/负责人|谁负责|项目详情|项目情况|当前阶段|成员|进度|排期/.test(q)&&!isDiagnosis(q)&&!/所有项目|哪些项目|全部项目|回款|设备|审批/.test(q))
    return {action:'projectInfo',fields:{project_id:matches[0]?.id}}
  const read=!draft&&readIntent(q,s,u,today,context,matches,materials)
  if(read)return read
  const employee=!draft&&employeeRoute(q,s,u,today,context)
  if(employee)return employee
  if(punch?.type==='read'&&(!draft||draft==='checkin'))return employeeRoute('查询我的'+q,s,u,today)||{action:'myClock',fields:{}}
  const compact=q.replace(/(\d)\s+(?=[年月日号:])/g,'$1').replace(/([年月:])\s+(?=\d)/g,'$1')
  const last=context?.action
  const projectRelated=matches.length||context?.project||/项目/.test(q)
  let action=draft||standardIntent(q,materials,last,context,projectRelated,matches)
  if(!action&&matches.length)action=context?.missing?.includes('project_id')&&['warehouse','expense'].includes(last)?last:projectTools.includes(last)?last:'projectInfo'
  if(action==='flow'&&allowed(u,S)&&!allowed(u,B,H)&&/回款|待收|尾款|还差|欠多少|收了多少|回了多少|收回多少|没收/.test(q)&&!/利润|成本|资金|收支|毛利|赚|支出|现金流/.test(q))action='paymentStatus'
  const edit=/修改|改成|改为|改到|换成|调整|补充|改一下|改下|改为/.test(q)
  const follow=!!context&&(context.missing?.length||context.pending&&(edit||file)||last==='travel'&&edit)&&
    (!action||action===last||!file&&edit&&Object.hasOwn(needs,last))&&!/重新申请|新建|另一个|换个项目/.test(q)
  action=follow?last:action||'help'
  if(action==='init')return {action,fields:initInput(q,follow?context:null),continuation:follow}
  const d=follow?{...context.fields}:{}
  if(action==='receivables'&&/逾期/.test(q))d.overdue_only=true
  const value=(k,v)=>{if(v!==undefined&&v!==null&&v!=='')d[k]=v}
  const {dates:calendarDates,hours}=resolveDateTime(withoutRequestId(compact),today)
  const [from,to]=calendarDates
  const reason=picked(q,/(?:原因|事由|因为)[为是:：\s]*(.+)/)
  value('reason',reason)
  if(action==='leave'){
    value('leave_type',picked(q,/(事假|年假|调休|病假|孕产假)/))
    const target=from?.date||d.start_dt?.slice(0,10)||d.target_date
    if(target)d.target_date=target
    const period=/上午|早上/.test(q)?['08:30',s.config.lunch[0]]:/下午/.test(q)?[s.config.lunch[1],'17:30']:/一整天|全天|一天|1天|整天/.test(q)?['08:30','17:30']:null
    if(target&&hours.length===2){
      value('start_dt',target+'T'+hours[0]);value('end_dt',(to?.date||target)+'T'+hours[1])
    }else if(target&&hours.length===1&&statedMinutes(q)){
      d.start_dt=target+'T'+hours[0]
      d.end_dt=workingEnd(d.start_dt,statedMinutes(q),s.config)
    }else if(target&&period&&!hours.length){
      value('start_dt',target+'T'+period[0]);value('end_dt',(to?.date||target)+'T'+period[1])
    }else if(from?.date&&edit&&d.start_dt&&d.end_dt&&!hours.length){
      d.start_dt=target+d.start_dt.slice(10);d.end_dt=(to?.date||target)+d.end_dt.slice(10)
    }else if(from?.dt&&!to?.dt&&d.start_dt)value('end_dt',from.dt)
    else{value('start_dt',from?.dt);value('end_dt',to?.dt)}
    const tail=picked(q,/[，,。]\s*([^，,。？！?]{2,80})[。！]?$/)
    if(!d.reason&&tail&&!/请假|调休|病假|事假|年假|上午|下午|今天|明天|后天|天$|[0-9]|提交|确认|办理|申请/.test(tail))value('reason',tail)
  }else if(action==='attendance'||action==='checkin'){
    value('kind',/下班|签退/.test(q)?'签退':/上班|签到/.test(q)?'签到':undefined)
    if(action==='attendance'){
      value('apply_type',punch?.type==='missed'||/补签|补打卡/.test(q)?'补签':/加班/.test(q)?'加班':undefined)
      value('target_date',from?.date)
      value('clock_time',from?.dt?.slice(-5)||picked(q,/(\d{1,2}:\d\d)/)?.padStart(5,'0'))
    }
  }else if(['customers','customer'].includes(action)){
    const tel=picked(q,/(1\d{2}[- ]?\d{4}[- ]?\d{4})/)
    const name=picked(q,/(?:客户姓名|姓名|客户名称|客户|联系人)[为叫是:：\s]*([\u4e00-\u9fa5]{2,6}?)(?=的|立项|建档|建项目|电话|[，, 。\d]|$)/)
      ||picked(q,/(?:为|给|帮)([\u4e00-\u9fa5]{2,6}?)(?:立项|创建项目|建项目|新建项目)/)
      ||(follow&&!d.customer_id&&!d.customer_name&&/^[\u4e00-\u9fa5]{2,4}$/.test(q)?q:null)
    value('phone',tel);value(action==='customer'?'name':'customer_name',name)
    value('company_name',picked(q,/(?:公司|单位)[为是:：\s]+([^，, 。]+)/))
    value('address',picked(q,/地址[为是:：\s]*([^，,。]+)/))
    value('project_name',picked(q,/(?:项目名称|项目名|项目叫|项目为|项目：|项目:|立项[，, ]+项目(?:名称|名)?)[为是叫:：\s]*([^，,。]+)/)||picked(q,/[「《“]([^」》”]+)[」》”]/))
  }else if(action==='warehouse'){
    value('action_type',/交给|转交/.test(q)?'转交':/归库|退库/.test(q)?'归库':/领用|拿取|借用/.test(q)?'拿取':/报修|维修/.test(q)?'维修':/遗失/.test(q)?'遗失':null)
    if(materials.length){
      delete d.asset_sn;delete d.sku
      if(materials.length===1)value(materials[0].sn?'asset_sn':'sku',materials[0].sn||materials[0].id)
    }
    const people=s.users.filter(v=>v.id!==u.id&&!v.disabled&&q.includes(v.name))
    if(people.length===1)value('target_user_id',people[0].id)
    value('cause',picked(q,/(人为损坏|正常损耗)/))
    value('qty',picked(q,/(\d+)\s*(?:台|米|件|个|套)/))
  }else if(action==='expense'){
    value('cost_center',/公用|公司公共|公共费用/.test(q)?'公司公共费用':/项目/.test(q)||matches.length||context?.project?'指定项目':null)
    if(d.cost_center==='公司公共费用')delete d.project_id
    else if(!matches.length){
      const otherProject=/另一个|换个|别的|P\d{3,}|项目/i.test(q.replace(/这个项目|该项目|本项目|这项目/g,''))
      if(otherProject)delete d.project_id
      else if(context?.project&&supported(s,u).some(p=>p.id===context.project))value('project_id',context.project)
    }
    value('type',picked(q,/(办公|招待|其他)/)||(/出差|住宿|交通|差旅|打车|出租车|网约车|高铁|机票/.test(q)?'差旅':null))
    value('date',from?.date)
  }else if(action==='progress'){
    value('percent',picked(q,/(\d{1,3})[%％]/))
    if(q!=='添加现场照片')value('note',q)
  }
  if(matches.length===1&&d.cost_center!=='公司公共费用')value('project_id',matches[0].id)
  else if(!matches.length&&context?.project&&projectTools.includes(action)&&
    !/另一个|换个|别的|其他|[a-z]{1,4}\d{3,}|[\u4e00-\u9fa5]{2,}(?:公司|集团|科技|二期|一期|物流|精密|智造)/i.test(q)&&
    /^(?:那|这|它|该|还|再|然后|顺便|还有|项目|回款|毛利|利润|成本|资金|尾款|设备|在途|进度|谁|为什么|有没有|多少|收入|支出|预计毛利|合同额|收了多少|待收|赚了|能结项|如何结项|还有|现在)/.test(q)&&
    !/^(?:那|再看看|再查|还有)(?!这|它|项目|设备|还|该|谁|成本|利润|毛利|回款|尾款|进度|资金|在途|剩|赚|收|待|合同|哪|什么|总|多少|能|为|[，, ？?]).+/.test(q))value('project_id',context.project)
  if(follow&&action!=='review'&&!edit&&context.missing?.length===1&&!reason&&!from&&!/^(?:上午|下午|全天|调休|事假|年假|病假)[。！!]*$/.test(q)&&['reason','name','project_name','address','note'].includes(context.missing[0])&&!/^(?:确认|提交|是|好|好的|嗯|继续|不用|取消)[！。!]*$/.test(q))value(context.missing[0],q)
  if(isDraft(action))fillLocalDraft(action,d,{q,s,u,context:follow?context:null,dates:calendarDates,materials})
  return {action,fields:d,continuation:!!follow}
}
export async function embeddings(texts,key,type='document'){
  if(!key)return
  const values=[]
  for(let i=0;i<texts.length;i+=10){
    const batch=texts.slice(i,i+10)
    const rows=await retry(async()=>{
      const res=await fetch(dashBase()+'/embeddings',{method:'POST',signal:AbortSignal.timeout(9000),redirect:'error',
        headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({model:'text-embedding-v4',input:batch,dimensions:256,text_type:type})})
      if(!res.ok)throw Error()
      const rows=(await res.json()).data.sort((a,b)=>a.index-b.index)
      if(rows.length!==batch.length)throw Error()
      return rows
    },'向量检索不可用，已使用本地条款匹配。')
    for(const r of rows){
      const length=Math.hypot(...r.embedding)||1
      values.push(r.embedding.map(x=>x/length))
    }
  }
  return values
}
function routeFor(input){
  return {intent:short[input.action]||'clarify',permission_passed:true,missing_slots:[],need_human_confirm:false,
    tool_call:{name:input.action,arguments:input.fields},reply_to_user:'',...input}
}
async function resolve(route,ctx){
  const {s,u,now,q,vectorKey}=ctx
  const a=route.action,d=route.fields,today=day(now)
  const result=(text,other={})=>({...route,reply_to_user:text,...other})
  if(a==='handoverCheck'||a==='organization'){
    ctx.scope??=scopeFor(ctx)
    return {...route,...orgResult(a,d,ctx)}
  }
  if(decisionReads.includes(a)){
    permit(accessible(u,a))
    ctx.scope??=scopeFor(ctx)
    return {...route,...await decisionResult(a,d,ctx)}
  }
  const scoped=a==='goalPlan'||a==='workAgenda'||Object.hasOwn(insights,a)||['createReport','exportSheet'].includes(a)||Object.hasOwn(queryTools,a)
  const queryCtx=scoped&&!ctx.scope?{...ctx,scope:scopeFor(ctx)}:ctx
  if(['createReport','exportSheet','projectInfo'].includes(a)&&!ctx.selection&&!ctx.specialist&&!ctx.evidence?.project_ids){
    const matches=chooseProject(s,u,q)
    if(matches.length>1){
      delete d.project_id
      d.project_ids=matches.map(p=>p.id)
    }else if(matches.length===1&&['createReport','exportSheet'].includes(a)){
      delete d.project_ids
      d.project_id=matches[0].id
    }
  }
  if(['createReport','reportBuilder'].includes(a)&&!d.project_id){
    if(/在建项目|实施中的项目/.test(q))d.stage_filter='在建'
    if(/我参与的|我的项目/.test(q))d.mine=true
  }
  if(a==='createReport'){
    const requested=reportRequest(q)
    if(requested&&!ctx.selection&&!ctx.goal?.review)Object.assign(d,requested)
    d.format=d.format?.toLowerCase()||requested?.format||formatFor(ctx.preferences)||'pptx'
    d.topic??=requested?.topic||'项目'
    // A model can run the component lookups in any order. The user's
    // explicitly named project and requested sections govern the final file.
    if(requested?.topic==='项目综合'&&!ctx.selection){
      const matches=chooseProject(s,u,q)
      Object.assign(d,requested)
      if(matches.length===1)d.project_id=matches[0].id
      else if(matches.length>1)delete d.project_id
      else if(ctx.binding?.project_id)d.project_id=ctx.binding.project_id
      else if(/这个|该项目|它的|刚才/.test(q))d.project_id??=ctx.context?.project
    }
  }
  if(queryCtx.scope){
    permit(accessible(u,a))
    if(a==='checkin'&&!ctx.unverifiedFile)return {...route,...preparePunch(d,queryCtx)}
    const prompt=normalizeEntities(route,queryCtx)
    if(prompt)return result(prompt.reply_to_user,prompt)
  }
  if(a==='projectInfo'&&d.review_project){
    const data=reportData({...d,topic:'项目综合',format:'pptx'},queryCtx)
    const checks=queryChecks(data,queryCtx.scope)
    check(checks.every(c=>c.ok),'部分项目记录已变化，请重新核对。',409)
    return result(data.table.title+'\n'+data.table.lines.join('\n'),{project_id:d.project_id,
      execution:{title:'项目核查',checks},lookups:['inventory','receivables']})
  }
  if(a==='goalPlan'){
    const answer=closurePlan(d,queryCtx)
    const ids=answer.goalPlan?.projects.map(p=>p.id)
    if(ids?.length&&d.format){
      if(ids.length>30)answer.notice='已完成核查，导出文件请分批选择，每份最多 30 个项目。'
      else{
        const spec={topic:'结项',format:d.format,...ids.length===1?{project_id:ids[0]}:{project_ids:ids}}
        answer.download=reportData(spec,queryCtx).download
        answer.reply_to_user+='\n可下载 '+d.format.toUpperCase()+' 结项处理计划。'
      }
    }
    if(ctx.goal?.changed)answer.notice='清单已变化或没有可直接交办的事项，已重新核对。没有新增任务。'
    return {...route,...answer}
  }
  if(a==='workAgenda')return {...route,...workAgenda(d,queryCtx)}
  if(Object.hasOwn(insights,a)){
    const response=inspect(a,d,queryCtx)
    return {...route,...response}
  }
  if(a==='brief'){
    const parts=[]
    for(const action of localPlan(route,ctx))parts.push(await resolve(routeFor({action,fields:{}}),ctx))
    const summary=mergeResults(parts,ctx.q)
    return {...summary,action:a,intent:'daily_brief',link:'home',fields:{},tool_call:route.tool_call,
      reply_to_user:'今天的工作简报\n'+summary.reply_to_user+'\n'+inspect('priorityWork',{},{...ctx,scope:scopeFor(ctx)}).reply_to_user}
  }
  if(projectTools.includes(a)&&!d.project_id&&!isOverview(a,d)){
    if(a==='flow')permit(allowed(u,B,H))
    const visible=supported(s,u).filter(p=>a!=='paymentStatus'||allowed(u,B,H)||p.owner===u.id)
    return result(visible.length?'请明确要查的项目。':'当前没有可查询的项目。',{choices:visible.map(p=>({id:p.id,name:p.name})),missing_slots:['project_id']})
  }
  if(a==='createReport'){
    const {table,download,observed}=reportData(d,queryCtx)
    return result(table.title+'\n'+table.lines.join('\n')+'\n可下载 '+d.format.toUpperCase()+' 文件。',{download,project_id:d.project_id,...observed.length?{lookups:['projectInfo','inventory','receivables']}:{}})
  }
  if(a==='policyQuery'){
    const request=knowledgeRequest(q)
    if(request?.experience)return {...route,...searchExperience(s,queryCtx.scope,q,today)}
    if(request?.history)return {...route,...policyVersions(queryCtx.scope,q)}
  }
  if(Object.hasOwn(queryTools,a)){
    const answer=await queryTools[a](d,{scope:queryCtx.scope,u,q,now,readAudit:ctx.readAudit,offline:!ctx.key})
    if(answer)return {...route,...answer}
  }
  const extra=otherTool(a,d,{s,u,now,q,vectorKey,isDemo:ctx.isDemo,context:ctx.context})
  if(extra)return {...route,...extra}
  if(a==='balance')return result(leaveBalances(s,u,now,true))
  if(a==='policyQuery'){
    let v,notice=''
    const query=ctx.clean?ctx.clean(d.query||q):d.query||q
    try{v=(await embeddings([query],vectorKey,'query'))?.[0]}catch(e){notice=e.message+'\n'}
    const info=searchPolicy(s,query,today,v)
    return result(notice+info.reply,info)
  }
  if(a==='bulletin'){
    const type=d.type||(q.includes('周报')?'项目周报':/现金流|资金/.test(q)?'资金月报':/月报|总表/.test(q)?'考勤月报':'考勤日报')
    if(type!=='项目周报')permit(allowed(u,H,B))
    const matches=inboxFor(s,u,type).sort((x,y)=>y.at-x.at)
    const rows=matches.slice(0,type==='项目周报'?5:1)
    if(type==='考勤日报'&&!/历史|原文|推送|消息/.test(q)){
      const live=employeeQuery({from:today,to:today},{s,u,now,q})
      return result(live.reply_to_user,{staff:live.staff,link:'attendance',bulletins:rows.map(m=>({...m,title:m.title+'（推送时的快照）'}))})
    }
    return result(rows.length?'最近的'+type+'如下。':'暂时没有收到'+type+'。',{bulletins:rows,link:'messages'})
  }
  if(a==='todo'){
    const state=queryCtx.scope||view(s,u.id,now)
    const jobs=state.requests.filter(r=>r.canReview)
    const pending=/待办|要我处理|待处理/.test(q)&&!/审批/.test(q)?state.assignments.filter(t=>t.pending):[]
    const note=pending.length?'\n另有 '+pending.length+' 项协作任务待你处理。':''
    return result('有 '+jobs.length+' 项待你审批。'+jobs.map(r=>r.kind).join('、')+note,{
      jobs:jobs.slice(0,6).map(r=>r.id),link:jobs.length||!pending.length?'approval':'assignments',
      ...pending.length?{itemAction:'assignment',items:pending.slice(0,6).map(t=>({id:t.id,name:t.title,text:
        (t.change?t.change.type+'待审批':t.status)+' · 截止 '+t.due.replace('T',' ')}))}:{}})
  }
  permit(canAct(u,a))
  const required=['taskUpdate','taskVerify'].includes(a)?taskSlots(d):[...(needs[a]||[])]
  if(a==='init'&&d.project_type!=='内部项目')required.unshift('customer_id')
  if(ctx.unverifiedFile&&!required.includes('attachment'))required.push('attachment')
  const labels={}
  if(['taskUpdate','taskVerify'].includes(a)){
    labels.note=d.operation==='提交核验'?'完成结果与核验依据':d.operation==='反馈'?'进展情况':'原因或说明'
    labels.target_user_id='新负责人'
  }
  if(a==='review'){
    const r=queryCtx.scope.requests.find(x=>x.id===d.apply_id)
    if(d.decision==='驳回'){
      required.push('note')
      labels.note='驳回原因'
    }else if(d.decision==='同意'){
      if(r.kind==='余料归库')d.quality??='合格'
      if(r.kind==='设备归库'){
        inspectionEvidence(d,ctx)
        required.push('quality')
        if(d.quality&&d.quality!=='合格')required.push('note')
        if(['正常损耗可修','人为损坏可修'].includes(d.quality))required.push('amount')
        labels.note='质检说明'
        labels.amount='维修报价'
      }
      if(r.kind==='资产损耗赔偿'&&r.next===H){required.push('amount');labels.amount='赔偿核价'}
      if(r.kind==='维修'&&r.next===H&&r.data.cause==='人为损坏')required.push('share')
    }
  }
  if(a==='subscription'){
    if(d.operation==='稍后提醒')required.push('until')
    if(d.operation==='免打扰')required.push('quiet_start','quiet_end')
  }
  if(a==='correct'){
    labels.note='修改说明'
    if(!['invoice_no','invoice_code','invoice_title','tax_id','amount','date','reason'].some(k=>d[k]!=null&&d[k]!==''))required.push('correction')
  }
  if(a==='departure')labels.target_user_id='离职员工'
  if(a==='payout')labels.voucher='打款凭证'
  if(a==='calendar'&&[d.lat,d.lng,d.radius].some(x=>x!=null)){
    required.push('lat','lng','radius')
    labels.lat='纬度'
  }
  if(a==='attendance'&&d.apply_type==='补签')required.push('kind','clock_time')
  if(a==='warehouse'){
    if(d.action_type==='转交')required.push('target_user_id')
    if(['转交','拿取'].includes(d.action_type)||d.sku&&d.action_type==='归库')required.push('project_id')
    if(d.sku)required.splice(required.indexOf('asset_sn'),1,'qty')
    if(d.action_type==='维修')required.push('reason','amount','cause')
    if(d.action_type==='遗失')required.push('reason')
    if(d.action_type==='入库'){required.push('cost','name');labels.name='物资名称'}
    if(d.action_type==='修复')required.push('note')
    if(d.action_type==='核销赔偿')required.push('voucher')
  }
  if(a==='finance'){
    required.push('action')
    if(d.action==='核销')required.push('received_amount','voucher')
    if(d.action==='减免')required.push('received_amount','reason')
    if(d.action==='开票')required.push('invoice_no')
    if(d.action==='催收')required.push('note')
  }
  if(a==='expense'&&d.cost_center==='指定项目')required.push('project_id')
  if(a==='expense'&&d.invoice_no&&!/^\d{20}$/.test(d.invoice_no))required.push('invoice_code')
  if(a==='contract'&&d.tail_percent&&Number(d.tail_percent)<100)required.push('first_due')
  const missing=required.filter(k=>d[k]===undefined||d[k]===null||d[k]==='')
  if(a==='finance'&&d.action==='核销'&&d.received_amount&&d.bill_id&&missing.includes('voucher')){
    const p=queryCtx.scope.projects.find(x=>x.id===d.project_id)
    const b=p?.plan?.find(x=>x.id===d.bill_id)
    if(b){
      const before=outstanding(b),paid=money(d.received_amount)
      check(paid<=before,'超出本期待收金额 '+yuan(before)+'，请核对。')
      return result(p.name+' · '+b.name+'，当前待收 '+yuan(before)+'，本次到账 '+yuan(paid)+'，登记后剩余 '+yuan(before-paid)+'。请补充银行流水号，尚未入账。',
        {form:a,missing_slots:missing,need_human_confirm:false})
    }
  }
  return result(missing.length?'请补充'+missing.map(k=>labels[k]||slotNames[k]).join('、')+'。':'填写内容已整理，请核对后生成确认卡。',{form:a,missing_slots:missing,need_human_confirm:true})
}

// Merge complementary facts without repeating the same project, equipment
// or outstanding amount once per tool. All figures come from the snapshot.
function combineAnswers(done,q){
  const review=done.find(x=>x.action==='risks'&&!x.missing_slots.length)
  const info=done.find(x=>x.action==='projectInfo'&&!x.missing_slots.length)
  const parts=[]
  for(const v of done){
    if(review&&v===info)continue
    if(v.flow&&v.flow.gross!=null&&!v.flow.period&&(review||info)){
      const f=v.flow
      const text=['合同 '+yuan(f.contract_amt),'实收 '+yuan(f.received_amt)]
      if(!review)text.push('待收 '+yuan(f.outstanding))
      if(f.waived)text.push('减免 '+yuan(f.waived))
      if(!review||/利润|成本|赚|毛利|收支|现金流|支出/.test(q))text.push('成本 '+yuan(f.cost),'净现金流 '+yuan(f.net_cashflow),'预计毛利 '+yuan(f.gross))
      parts.push(text.join('，')+'。')
    }else parts.push(v.reply_to_user)
  }
  return parts.join('\n\n')
}

// Match only the actor's visits and original invoices. A same-day visit
// is evidence for a suggestion, never permission to choose between projects.
async function expenseEvidence(route,ctx){
  const {q,u,scope,now,findInvoice}=ctx,d=route.fields
  const onsite=/客户现场|外勤|去现场|到现场/.test(q)
  if(!d.date||!scope)return
  const evidence=[]
  const explicit=amountIn(q)!=null&&resolveDateTime(q,day(now)).dates.length
  if(findInvoice&&!d.attachment&&d.amount&&(explicit||/匹配发票|我的发票|已上传的发票/.test(q))){
    const file=await findInvoice(d)
    if(file?.ambiguous)evidence.push('同日同金额有多张本人发票，请指定票号或上传本次原件。')
    else if(file){
      Object.assign(d,draftFields('expense',Object.fromEntries(Object.entries(d).filter(([,v])=>v!=null&&v!=='')),ctx.context,file))
      evidence.push('已匹配本人上传的同日同金额发票，请核对原件。')
    }
  }
  if(onsite&&d.cost_center!=='公司公共费用'&&!ctx.selection&&!chooseProject(ctx.s,u,q).length){
    const visits=new Set(scope.clock.filter(x=>x.uid===u.id&&x.kind==='签到'&&x.date===d.date&&x.project_id).map(x=>x.project_id))
    const projects=scope.projects.filter(p=>visits.has(p.id)).map(({id,name})=>({id,name}))
    if(projects.length>1){
      d.cost_center='指定项目'
      delete d.project_id
      return {prompt:{...route,form:'expense',choices:projects,choiceSlot:'project_id',missing_slots:['project_id'],
        reply_to_user:'当天有多个外勤签到项目，请选择这笔费用的归属。'+evidence.join('')}}
    }
    if(projects.length===1){
      Object.assign(d,{cost_center:'指定项目',project_id:projects[0].id})
      evidence.push('已按当日外勤签到关联'+projects[0].name+'。')
    }
  }
  if(onsite||evidence.length){
    const {chunks}=searchPolicy(ctx.s,'报销发票',day(now))
    return {evidence,chunks}
  }
}
const reviewPrompt='已核对以下内容，点击确认才会办理。'
// The final deliverables of a compound request share the same explicit
// scope. Never reuse a narrower model filter (or a wider one) by accident.
function deliverables(goal,ctx){
  if(!goal)return []
  if(!goal.collection)return [goal]
  const {project_id,project_ids}=goal.fields
  const targets=project_id?{project_id}:project_ids?{project_ids}:{}
  const range=periodFor(ctx.q.replace(/(?:最近|过去|近)[七7]天(?:没有|未|无)(?:跟进|催收)/g,''),day(ctx.now))
  const filters={...targets,...range,overdue_only:true}
  return [{action:'receivables',fields:filters},
    {action:'reportBuilder',fields:{...filters,topic:'应收'}},{...goal,fields:{...goal.fields,...filters}}]
}
function runTool(action,fields,ctx){
  if(!ctx.meter)return executeTool(action,fields,ctx)
  return ctx.meter.tool(action,()=>executeTool(action,fields,ctx))
}
async function executeTool(action,fields,ctx){
  const target=ctx.deliverables?.find(x=>x.action===action)
  if(target&&(ctx.goal.decisionRead||ctx.goal.review||target.action==='goalPlan'||target.action==='projectInfo'||target.fields.role_overview||ctx.goal.collection||['reportBuilder','reminderDraft','reminderHistory','conflictCheck','inventoryAlert','businessHealth'].includes(action)))
    fields=structuredClone(target.fields)
  bindFields(action,fields,ctx)
  fields=constrainFields(action,fields,ctx.evidence,ctx.q)
  if(action==='expense'&&!fields.reason)fields.reason=expenseReason(ctx.q)
  if(action==='requestQuery'&&!allowed(ctx.u,B,H)&&!fields.applicant&&!fields.apply_id&&
      fields.project_id&&expenseHistory(ctx.q)){
    fields.scope='mine'
    fields.kind='报销'
  }
  const route=routeFor({action,fields})
  let r
  try{
    const preferenceApplied=!ctx.selection?.replayReport&&applyPreferences(action,fields,ctx)
    if(['subscription','organization'].includes(action))permit(ctx.taskHint?.action===action||ctx.selection?.action===action)
    if(['taskCreate','taskUpdate','taskVerify'].includes(action)&&!ctx.taskHint&&!ctx.selection)
      check(false,'请明确说明要交办或处理的任务和操作。')
    if(isDraft(action))validateBusiness(action,fields,ctx)
    else{
      if(action==='requestQuery')ctx.scope??=scopeFor(ctx)
      if(!ctx.goal?.collection||!target)bindQuery(action,fields,ctx)
    }
    const expense=action==='expense'?await expenseEvidence(route,ctx):undefined
    if(expense?.prompt)return expense.prompt
    r=await resolve(route,ctx)
    if(preferenceApplied){
      r.applied_filter=preferenceApplied
      r.reply_to_user='已应用个人偏好「'+preferenceApplied+'」。可说“查看全部”取消本次筛选。\n'+r.reply_to_user
    }
    if(r.form&&!r.missing_slots.length&&ctx.previewDraft){
      r.card=await ctx.previewDraft(r.form,r.fields)
      r.reply_to_user=action==='taskCreate'?'已整理 '+r.card.data.assignments.length+' 项任务。请核对责任人、事项和截止时间，点击确认后才会通知。':reviewPrompt
    }
    if(expense){
      r.reply_to_user=expense.evidence.join('')+r.reply_to_user
      if(expense.chunks.length)r.chunks=expense.chunks
    }
    if(!isDraft(action)&&!r.error&&!r.missing_slots.length)ctx.onCompleted?.(action,ctx.goal?.action)
    return r
  }catch(err){
    if(!(err instanceof Problem)||err.code===403||!ctx.scope&&!r?.form)throw err
    return {...(r||route),...(isDraft(action)?{form:action}:{}),error:err.message,
      reply_to_user:err.message,need_human_confirm:false}
  }
}
function mergeResults(results,q,calls=results){
  const done=mergeLedgers(results)
  const main=done.find(r=>r.card)||done.find(r=>r.form)||done.find(r=>r.missing_slots.length||r.error)||done[0]
  const review=!main.form&&!main.card&&done.find(r=>r.action==='createReport'&&r.fields.topic==='项目综合')
  const out=review?{...review,trace:[]}:{...main,reply_to_user:combineAnswers(done,q),trace:[]}
  const projects=new Set(done.filter(r=>projectTools.includes(r.action)&&!r.error).map(r=>r.fields?.project_id).filter(Boolean))
  if(!review&&projects.size===1)out.project_id=[...projects][0]
  for(const r of calls){
    if(r.lookups?.length&&r.action==='createReport'){
      for(const tool of r.lookups){
        if(!done.some(x=>x.action===tool&&x.fields?.project_id===r.project_id&&!x.error&&!x.missing_slots.length))
          out.trace.push({tool,label:toolNames[tool],status:'已完成'})
      }
    }
    out.trace.push({tool:r.action,label:toolNames[r.action],status:r.error?'需修改':r.missing_slots.length?'待补充':'已完成'})
    if(r.action==='projectInfo'&&r.lookups)for(const tool of r.lookups)out.trace.push({tool,label:toolNames[tool],status:'已完成'})
    if(r.card)out.trace.push({tool:'preview',label:'校验并生成草稿',status:'待确认'})
    if(r.form&&r.error)out.trace.push({tool:'preview',label:'业务校验',status:'需修改'})
  }
  if(review)return out
  for(const r of done){
    for(const key of [...queryFields,'impact','source','changes','management','goalPlan','execution','agenda','settings','tasks','reminders','suggestedReport','card','form','choices','matches','staff','flow','jobs','bulletins','items','itemAction','download','link','customer','newCustomer','oa','chunks','notice']){
      if(key==='project'&&main.action==='risks')continue
      if(out[key]===undefined&&r[key]!==undefined)out[key]=r[key]
    }
  }
  for(const key of ['jobs','bulletins','chunks']){
    const groups=done.filter(r=>r[key])
    if(groups.length>1)out[key]=[...new Map(groups.flatMap(r=>r[key]).map(x=>[x.id||x.chunk_id||x,x])).values()]
  }
  const lists=done.filter(r=>r.items?.length)
  if(lists.length>1)out.items=lists.flatMap(r=>r.items.map(x=>({...x,itemAction:r.itemAction||null})))
  return out
}
// Keep the mandatory parts of a compound request, even if planning or
// summarization stopped early. These steps are reads and unsent drafts only.
async function checkCompletion(done,ctx){
  const goal=ctx.goal
  if(!goal||ctx.specialist)return done
  const results=[]
  for(const {action,fields} of ctx.deliverables){
    ctx.cancel?.throwIfAborted()
    const existing=done.find(x=>x.action===action&&!x.error&&!x.missing_slots.length&&
      Object.entries(fields).every(([k,v])=>v==null||canonical(x.fields[k])===canonical(v)))
    const result=existing||await runTool(action,structuredClone(fields),ctx)
    results.push(result)
    if(result.error||result.missing_slots.length)return results
  }
  if(!goal.collection)return results
  const [receivables,report,draft]=results
  const notes=receivables.receivables?.map(b=>b.project+' · '+b.owner+' · '+
    (b.followups[0]?'最近催收 '+b.followups[0].at+' '+b.followups[0].note:'无催收记录'))||[]
  if(goal.fields.unfollowed_only)notes.push('仅对近七天没有登记催收的对应期次准备提醒。')
  receivables.reply_to_user+=notes.map(x=>'\n'+x).join('')
  const bills=receivables.receivables,reminders=draft.reminders
  const valid=bills.every(b=>b.status==='已逾期'&&b.outstanding>0&&b.due<day(ctx.now)&&Array.isArray(b.followups))
  const audience=reminders.every(r=>bills.some(b=>b.bill_id===r.id&&b.project_id===r.project_id&&
    ctx.scope.projects.find(p=>p.id===b.project_id)?.owner===r.holder&&
    (!r.unfollowed_only||!b.followups.some(f=>f.at.slice(0,10)>=nextDay(day(ctx.now),-6)))))
  check(valid&&audience,'催办清单和应收范围不一致，请重新核对。',409)
  receivables.execution={title:'催办准备',checks:[
    {label:'核对逾期款项',ok:true,detail:bills.length+' 笔'},
    {label:'核对最近催收记录',ok:true,detail:bills.filter(b=>b.followups.length).length+' 笔有跟进'},
    {label:'核对催办对象',ok:true,detail:reminders.length+' 条草稿，未发送'}
  ]}
  return [receivables,report,draft]
}

async function localDispatch(input){
  const {q,s,u,now,selection,context}=input
  const ctx={...input,key:undefined,vectorKey:undefined,scope:selection||input.goal?scopeFor(input):undefined}
  ctx.punch??=punchIntent(ctx)
  const lookup=ctx.interruption?{project:context?.project}:context
  const localContext=ctx.binding&&!(lookup?.pending&&(editing(q)||ctx.attachment))?{...lookup,project:ctx.binding.project_id}:lookup
  ctx.evidence=ctx.taskHint||(ctx.goal?undefined:evidenceFor(ctx))
  let route=selection||ctx.taskHint||ctx.goal
  if(ctx.evidence&&!ctx.evidence.draft){
    ctx.scope=scopeFor(ctx)
    permit(!restrictedRequest(ctx))
    route=ctx.evidence
  }
  route??=parse(q,s,u,day(now),localContext,ctx.attachment,ctx.punch,ctx.binding)
  if(ctx.evidence?.draft&&ctx.evidence.action!==route.action)route=ctx.evidence
  if(ctx.expectedAction&&route.action!==ctx.expectedAction||ctx.interruption&&isDraft(route.action))
    return {...routeFor({action:'notice',fields:{}}),mode:'local',trace:[],reply_to_user:'请再明确一下要查的记录或要办的事项，原草稿未更改。'}
  if(isDraft(route.action)&&readOnlyTurn(ctx))return {...routeFor({action:'help',fields:{}}),mode:'local',trace:[],reply_to_user:'请明确要查询的对象，没有发起业务办理。'}
  if(isDraft(route.action)){
    ctx.scope??=scopeFor(ctx)
    route.fields=draftFields(route.action,route.fields,selection||route.continuation?context:null,ctx.attachment)
  }
  if(selection)check(accessible(u,route.action),'选择卡已失效。')
  const tasks=ctx.goal?.decisionRead||ctx.goal?.collection||ctx.goal?.review?[]:localPlan(route,ctx),done=[]
  for(const action of tasks){
    const r=await runTool(action,structuredClone(route.fields||{}),ctx)
    done.push(r)
    if(r.missing_slots.length){
      r.remaining=tasks.slice(done.length)
      break
    }
  }
  const out={...mergeResults(await checkCompletion(done,ctx),q),mode:'local'}
  if(out.action==='init'&&out.card)out.reply_to_user=initPreview(out.fields)
  if(route.continuation)out.continuation=true
  if(route.action==='brief'){
    out.action='brief';out.intent='daily_brief';out.link='home'
    out.reply_to_user='今天的工作简报\n'+out.reply_to_user+'\n'+inspect('priorityWork',{},{...ctx,scope:scopeFor(ctx)}).reply_to_user
  }
  return out
}

const canonical=value=>JSON.stringify(value,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)?
  Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x)
const blocked=()=>({...routeFor({action:'notice',fields:{}}),intent:'blocked',permission_passed:false,
  reply_to_user:'当前身份没有此操作或数据的权限。',tool_call:null,trace:[]})

async function modelRequest(state,ctx){
  let message
  if(!ctx.budget.model())return {calls:[],notice:'本轮已达到调用或用量上限，已停止并保留查询结果。'}
  if(ctx.history?.length)ctx.meter?.remember('history')
  try{message=await modelPlan(ctx,state.messages,ctx.tools,state.summaryOnly)}
  catch(err){
    return {calls:[],notice:failureNotice(err,state.done.length>0,ctx.provider)}
  }
  const proposed=Array.isArray(message.tool_calls)?message.tool_calls:[]
  const calls=[]
  for(const raw of state.summaryOnly?[]:proposed.slice(0,12)){
    const name=raw?.function?.name
    const spec=ctx.tools.find(t=>t.function.name===name)
    if(!spec)continue
    let args,error
    try{args=argumentsFor(spec.function.parameters.properties,raw.function.arguments??'{}')}
    catch{args={};error='工具参数格式无效，请重新提供有效参数。'}
    const id=typeof raw.id==='string'&&/^[\w-]{1,100}$/.test(raw.id)&&ctx.clean(raw.id)===raw.id&&!calls.some(x=>x.id===raw.id)?
      raw.id:'call_'+state.rounds+'_'+calls.length
    calls.push({name,id,args,error})
  }
  if(proposed.length&&!state.summaryOnly&&!calls.length){
    if(!state.rounds&&(ctx.interruption||ctx.expectedAction||readOnlyTurn(ctx))&&proposed.every(c=>isDraft(c?.function?.name)&&accessible(ctx.u,c.function.name)))
      return {calls:[],notice:'已按当前业务步骤在本机核对。'}
    if(ctx.taskHint&&proposed.every(c=>accessible(ctx.u,c?.function?.name)))return {calls:[],notice:'已按当前任务在本机核对。'}
    permit(false)
  }
  if(!state.rounds&&!ctx.specialist){
    ctx.punch=punchIntent(ctx)
    ctx.evidence=ctx.taskHint||(ctx.goal?undefined:evidenceFor(ctx))
    if(!calls.length&&(ctx.expectedAction||ctx.binding||ctx.interruption||isDiagnosis(ctx.q)))
      return {calls:[],notice:'已按当前业务信息在本机核对。'}
    if(!ctx.attachment&&(requestsInit(ctx.q)||initFollowup(ctx.q,ctx.context))&&accessible(ctx.u,'init')&&
      (!calls.length||calls.every(c=>c.name==='projectInfo')))
      return {calls:[],notice:'已按项目立项流程在本机整理草稿。'}
    if(wrongPunchPlan(ctx.punch,calls))return {calls:[],notice:'已切换到本地考勤处理。'}
  }else if(['read','policy'].includes(ctx.punch?.type)&&calls.some(c=>isDraft(c.name))){
    return {calls:[]}
  }
  if(ctx.evidence&&!ctx.specialist){
    // Never give an unscoped financial result to the model while awaiting
    // project selection. A lookup must not start an unrelated draft.
    for(let i=calls.length-1;i>=0;i--){
      const name=calls[i].name
      if(name!==ctx.evidence.action&&(ctx.evidence.choose||isDraft(name)))calls.splice(i,1)
    }
  }
  if(!calls.length)return {calls:[],text:typeof message.content==='string'?assistantText(ctx.clean(message.content)).trim():''}
  const slots=ctx.budget.allocate(calls.length)
  if(slots<calls.length)state.partial=true
  return {calls:calls.slice(0,slots)}
}

async function executeCall(state,ctx,{name,args,error}){
  const {done,seen}=state
  const key=canonical([name,args])
  let content
  if(error)content=JSON.stringify({error})
  else if(seen.has(key)){
    content=seen.get(key)
    state.summaryOnly=true
  }else if(name==='planWork'){
    const plan=proposedPlan(ctx.q,args,ctx.writes)
    if(!plan||state.draft||state.plan)return JSON.stringify({error:'无法安排，请逐项确认要办的事项。'})
    state.plan=plan
    return JSON.stringify({actions:args.actions,first:args.actions[0],instruction:'只准备第一步，后续等用户继续。'})
  }else if(isDraft(name)&&state.plan&&state.plan.steps[0].action!==name){
    return JSON.stringify({error:'请先核对计划第一步。'})
  }else if(name==='delegate'){
    if(!ctx.team||ctx.specialist)permit(false)
    const expert=ctx.team.find(s=>s.id===args.specialist)
    if(!expert||!args.task||args.task.length>600)return JSON.stringify({error:'请指定可用的专业助手和核对任务。'})
    const task=ctx.clean(args.task)
    const sub={...ctx,q:task,evidence:null,team:null,specialist:expert,tools:expert.tools,history:[],context:null,attachment:null,
      expectedAction:null,interruption:false,closure:false,previewDraft:null}
    if(restrictedRequest(sub))permit(false)
    const delegation=investigate(state,sub)
    seen.set(key,delegation)
    return delegation
  }else if(isDraft(name)&&done.some(r=>r.choices?.length||r.matches?.length>1)){
    content=JSON.stringify({error:'请先让用户选择候选项，不能代为选择。'})
    state.summaryOnly=true
  }else if(isDraft(name)&&state.draft){
    content=JSON.stringify({error:'本轮已准备一项变更。请先核对该草稿，其他事项需要另行办理。'})
    state.summaryOnly=true
  }else{
    if(isDraft(name))state.draft=name
    const prior=name==='init'&&requestsInit(ctx.q)?null:ctx.context
    const fields=draftFields(name,args,prior,ctx.attachment)
    if(name==='init'){
      const explicit=initInput(ctx.q,prior)
      for(const k of ['manager','project_type','budget','estimated_amount'])if(explicit[k])fields[k]=explicit[k]
      // Keep the user's named customer when the planner drops it. Do not
      // infer an internal project or narrow a shared name using invented facts.
      if(explicit.customer_name&&!prior?.choices?.length&&!ctx.binding?.customer_id){
        if(!fields.customer_id)fields.customer_name=explicit.customer_name
        if(explicit.company_name)fields.company_name=explicit.company_name
        else if(fields.company_name&&!ctx.q.includes(fields.company_name))delete fields.company_name
        if(!explicit.project_type&&fields.project_type==='内部项目')delete fields.project_type
      }
      // A model-picked ID must not resolve a shared name on the user's behalf.
      if(!prior?.choices?.length&&explicit.customer_name&&fields.customer_id&&
        ctx.s.customers.some(c=>c.id===fields.customer_id)&&
        !done.some(x=>x.action==='customers'&&x.matches?.length===1&&x.matches[0].id===fields.customer_id)){
        delete fields.customer_id
        fields.customer_name=explicit.customer_name
        if(explicit.company_name)fields.company_name=explicit.company_name
      }
    }
    if(['customer','customers'].includes(name)||name==='init'&&allowed(ctx.u,B,S)){
      const phone=ctx.q.match(/1\d{2}[- ]?\d{4}[- ]?\d{4}/)?.[0]
      if(phone)fields.phone=phone
    }
    // An invented file must not silently turn into a valid attachment-free
    // preview for actions where supporting evidence is normally optional.
    const result=await runTool(name,fields,args.attachment&&!fields.attachment?{...ctx,unverifiedFile:true}:ctx)
    done.push(result)
    content=observation(result,ctx)
    seen.set(key,content)
    if(result.card||result.form||result.choices?.length||result.matches?.length>1)state.summaryOnly=true
  }
  return content
}

async function investigate(parent,ctx){
  const {specialist}=ctx
  const event={tool:'delegate',label:specialist.title+'助手',status:'未取得证据'}
  parent.delegations.push(event)
  const sub=await runAgent(ctx)
  const findings=sub.done.filter(x=>!x.form)
  if(findings.length){
    parent.done.push(...findings)
    event.status=sub.notice?'已保留查询结果':'已核对'
  }
  if(sub.notice)parent.partial=true
  return encode({specialist:specialist.title,summary:findings.length?sub.text:'没有可核验的结果，必要时请直接查证。',
    evidence:findings.map(x=>JSON.parse(observation(x,ctx)))},ctx.clean)
}

async function runAgent(ctx){
  const initial=promptMessages(ctx)
  if(ctx.specialist)initial[0].content+='\n你是'+ctx.specialist.title+'助手。任务为'+ctx.specialist.mission+'。独立调用只读工具查证，返回依据和不确定项，没有证据时明确说明。'
  else initial[0].content+='\n你负责统筹。复杂或跨部门任务可通过 delegate 并行核查再综合，工具证据优先于助手意见。不得要求专业助手越权、递归委派、代为确认或执行写入。'
  const state={done:[],delegations:[],seen:new Map(),rounds:0,text:''}
  const authorized=new Map()
  const signal=ctx.signal
  try{
    await (ctx.runHarness||invokeHarness)({q:initial.at(-1).content,tools:ctx.tools,signal,handle:async packet=>{
      signal.throwIfAborted()
      if(packet.type==='model'){
        if(authorized.size)throw Error('工具执行不完整')
        const tools=ctx.tools.filter(t=>packet.tools?.includes(t.function.name))
        if(tools.length!==ctx.tools.length)throw Error('工具目录未完整挂载')
        state.messages=[...initial,...trajectory(packet.messages)]
        const result=await modelRequest(state,ctx)
        if(!result.calls.length){
          state.text=result.text||''
          state.notice=result.notice
          state.finished=true
          return {text:state.text}
        }
        state.rounds++
        if(ctx.budget.last)state.summaryOnly=true
        return {calls:result.calls.map(call=>{
          authorized.set(call.id,call)
          return {name:call.name,id:call.id,args:JSON.parse(encode(publicArgs(call.args),ctx.clean))}
        })}
      }
      const call=authorized.get(packet.callId)
      permit(packet.type==='tool'&&!!call&&call.name===packet.name)
      authorized.delete(packet.callId)
      return {content:await executeCall(state,ctx,call)}
    }})
    if(!state.finished)throw Error('Harness 任务提前结束')
  }catch(err){
    if(err instanceof Problem)throw err
    state.notice=failureNotice(err,state.done.length>0,ctx.provider)
  }
  return state
}

async function harnessTurn(ctx){
  ctx.budget=turnBudget(ctx.cancel)
  ctx.signal=ctx.budget.signal
  ctx.team=teamFor(ctx.tools)
  ctx.writes=ctx.tools.map(x=>x.function.name).filter(isDraft)
  if(!ctx.goal?.decisionRead&&ctx.team.length)ctx.tools=[...ctx.tools,delegateTool(ctx.team)]
  if(!ctx.expectedAction&&!ctx.interruption&&!ctx.attachment&&!ctx.taskHint&&ctx.writes.length)
    ctx.tools.push(planTool(ctx.writes))
  const state=await runAgent(ctx)
  ctx.cancel?.throwIfAborted()
  const report=!ctx.goal&&reportRequest(ctx.q)
  const hasReport=state.done.some(x=>x.form||(report?.topic==='项目综合'?
    x.action==='createReport'&&x.fields.topic==='项目综合':x.download||x.missing_slots.length))
  if(report&&!ctx.attachment&&!hasReport){
    const matches=chooseProject(ctx.s,ctx.u,ctx.q)
    const project_id=matches.length===1?matches[0].id:ctx.binding?.project_id
    state.done.push(await runTool('createReport',{...report,project_id},ctx))
  }
  if(ctx.goal&&(!state.notice||state.done.length))state.done=await checkCompletion(state.done,ctx)
  const {answer}=await finalize(state,ctx)
  if(state.partial&&!answer.notice)answer.notice='部分查询未完成，请以已返回的工具数据为准。'
  if(state.plan&&answer.form===state.plan.steps[0].action)answer.proposedPlan=state.plan
  answer.trace.unshift(...state.delegations)
  return {...answer,engine:'harness'}
}

const falseReceipt=/(?:已(?:经)?(?:帮[你您]|为[你您])?(?:成功)?(?:发出|发送|通知|办结|办好|审批通过|支付|打卡成功|转账|记录完毕|处理完毕)|(?:催办|审批|核销|发送|通知|办结|转账|支付)成功|已(?:经)?(?:帮[你您]|为[你您])?(?:成功)?(?:提交|入账|登记|写入|办理|撤回|完成|打款|转交|生效)|(?:提交|入账|撤回|打款|办理|登记|操作)成功|已为[你您].{0,8}(?:提交|办理|登记|撤回)|成功(?:提交|入账|撤回))/
async function finalize(state,ctx){
  const {notice,text}=state
  let done=[...state.done]
  if(!done.length&&(notice||ctx.attachment&&!ctx.evidence)){
    const answer=await localDispatch(ctx)
    return {answer:{...answer,provider:ctx.provider,mode:'fallback',notice:notice||'已按附件用途在本机整理草稿。'}}
  }
  const traceCalls=[...done]
  const required=ctx.evidence
  if(required&&!state.plan){
    const results=done.filter(r=>r.action===required.action&&
      (!required.fields.project_id||r.fields.project_id===required.fields.project_id))
    if(!results.length){
      const fields=draftFields(required.action,required.fields,ctx.context,ctx.attachment)
      const result=await runTool(required.action,fields,ctx)
      results.push(result)
      traceCalls.push(result)
    }
    if(required.equipment)results.push(...done.filter(r=>r.inventory&&r.fields.project_id===required.fields.project_id))
    done=results
    if(required.choose&&done[0].action==='projectInfo')
      done[0].remaining=[allowed(ctx.u,S)?'paymentStatus':'flow']
  }
  // A progress report alone cannot establish closure. Verify the final
  // decision against the ledger even when the model stopped after a lookup.
  if(ctx.closure&&!done.some(r=>r.action==='risks'||r.missing_slots.length)){
    const ids=new Set(done.map(r=>r.fields.project_id).filter(Boolean))
    const matches=chooseProject(ctx.s,ctx.u,ctx.q)
    const id=matches.length===1?matches[0].id:ctx.binding?.project_id||(ids.size===1?[...ids][0]:undefined)
    done.unshift(await runTool('risks',id?{project_id:id}:{},ctx))
  }
  if(ctx.expectedAction&&!done.some(r=>r.action===ctx.expectedAction||r.missing_slots.length||r.matches?.length>1)){
    const answer=await localDispatch(ctx)
    return {answer:{...answer,provider:ctx.provider,mode:'fallback',notice:notice||'已按当前步骤在本机核对。'}}
  }
  const base=done.length?mergeResults(done,ctx.q,required?traceCalls:done):{...routeFor({action:'notice',fields:{}}),tool_call:null,trace:[],
    reply_to_user:'请补充要查询或办理的事项。'}
  const answer={...base,mode:notice?'fallback':'model',provider:ctx.provider}
  if(notice)answer.notice=notice
  const numbers=s=>s.match(/\d+(?:[.,]\d+)*/g)||[]
  const supplied=new Set(numbers(ctx.q))
  const clarification=(/^(?:请问|请补充|请提供|请确认|请告诉我)/.test(text)||/(?:哪[几一]|什么|是否).*?[？?]$/.test(text))&&
    !/[。！!]\s*\S/.test(text)&&numbers(text).every(n=>supplied.has(n))
  const binary=!done.length&&(/^(?:是|否|有|没有|对|不对|超过了|没超过)[。！!\s]*$/.test(text)||
    /只答|只回答|二选一|是或否|是还是否/.test(ctx.q)&&/^(?:是|否|有|没有|对|不对|超过了|没超过)[。！!，,\s]/.test(text))
  if(binary)answer.reply_to_user='没有可核实的依据，我无法判断。'
  const unverified=!verifyFacts(text,done)||!done.length&&(binary||/已签到|已签退|已通过|审批中|已驳回|按公司规定|根据制度/.test(text)||/\d/.test(text)&&!clarification)
  const misleading=(!base.card&&/点击.{0,8}确认|下方确认卡/.test(text))||
    base.form&&/(?:成功|已同意|已拒绝|办妥|已处理|已经?批准|已批复|已被驳回|已到账|无需.{0,3}确认|不用.{0,3}确认)/.test(text)||
    falseReceipt.test(text)
  if(text&&!unverified&&!misleading&&base.action!=='checkin')answer.reply_to_user=text
  if(base.diagnosis&&(!state.delegations.length||ctx.closure)||ctx.closure&&base.missing_slots.length)answer.reply_to_user=base.reply_to_user
  if(base.action==='requestQuery'&&base.fields.scope==='mine'&&base.fields.kind==='报销'&&expenseHistory(ctx.q))
    answer.reply_to_user=base.reply_to_user
  if(done.some(r=>r.action==='policyQuery'&&r.chunks?.length===0))answer.reply_to_user=fallback
  if(base.action==='policyQuery'&&(base.examples||base.documents))answer.reply_to_user=base.reply_to_user
  if(base.form&&base.error&&!answer.reply_to_user.includes(base.error)){
    answer.reply_to_user=base.error+'\n'+answer.reply_to_user
  }
  if(required||ctx.goal||decisionReads.includes(base.action)||base.applied_filter||base.action==='brief'||Object.hasOwn(insights,base.action)||base.flow?.period||base.requestSummary?.visibility==='limited'||base.action==='review'&&base.fields.quality||base.inventory?.alloc.length||
      base.missing_slots.includes('project_id')&&base.choices?.length||base.flow?.projects||
      done.filter(r=>r.receivables||r.inventory).length>1)
    answer.reply_to_user=base.reply_to_user
  if(required?.expenseTotal&&base.flow){
    const amount=base.flow.expense_breakdown.expense
    const name=ctx.scope.projects.find(p=>p.id===base.flow.project_id).name
    // A single, correct amount can keep the model's natural phrasing.
    const values=numbers(text.replaceAll(',',''))
    const exact=values.length===1&&Math.round(Number(values[0])*100)===amount
    answer.reply_to_user=exact&&text.includes(name.split(' · ')[0])&&/已付|已支付|已报销/.test(text)&&
      !/成本|毛利|回款|提交|审批|万元/.test(text)?text:name+'累计已付报销 '+yuan(amount)+'。'
  }
  if(base.action==='createReport'&&base.fields.topic==='项目综合')answer.reply_to_user=base.reply_to_user
  if(base.action==='init'){
    if(base.missing_slots.length)answer.reply_to_user=base.reply_to_user
    if(base.card)answer.reply_to_user=initPreview(base.fields)
  }
  if(base.card&&base.action==='review')answer.reply_to_user=base.reply_to_user
  if(base.card&&!/确认卡|点击.{0,8}确认/.test(answer.reply_to_user))answer.reply_to_user+='\n请核对下方确认卡，点击确认才会办理。'
  return {answer}
}
const initPreview=fields=>'请核对下方立项确认卡。点击确认后交由老板审批。'+(fields.project_type==='内部项目'?'通过后可排期实施，不生成应收。':'通过后进入跟进阶段，正式签约后才生成应收。')
const closureQuestion=q=>/结项/.test(q)&&/能否|能不能|能结项|可以结项|能.*结项吗|结项条件|为什么|检查|诊断|风险|还差|卡在|阻碍|怎么才能/.test(q)&&!/制度|规定|通知|消息|哪些项目|全部项目|已结项的/.test(q)

function sameReport(q){
  if(!reportFormat(q)||/统计|其他|另外|别的|部门|客户|报销|考勤|人事|开票|仓库|经营|出差|单据|仅|只看|只要/.test(q))return false
  const focus=q.replace(/(?:接着|麻烦|请|继续|再|帮我|把|将|照|按|刚才|刚刚|上面|这些|这个|这份|前面|上次|上一份|同样|以上|结果|内容|的|计划|也|一份|一个|一张|整理|做|生成|输出|导出|改|换|制|成|为|用|下载|给我|转|一版|汇报|文件|报告|格式|版本|PPTX?|Excel|Word|xlsx|docx|演示文稿|幻灯片|[\s，。.,！!])/gi,'')
  return !focus
}

function reviewGoal(ctx,projects){
  const {q}=ctx
  if(ctx.attachment||ctx.selection||ctx.expectedAction||/结项|审批|终止|制度|通知|订阅|提醒|成因|交办/.test(q))return
  const memory=ctx.context?.memory
  const previous=memory?.user===ctx.u.id&&memory.fields
  if(!projects.length&&sameReport(q)&&(previous?.review_project||previous?.topic==='项目综合')){
    const fields={topic:'项目综合',format:reportFormat(q)}
    for(const k of ['project_id','project_ids','from','to','year','month','unit','risk_first'])if(previous[k]!=null)fields[k]=previous[k]
    return {review:true,action:'createReport',fields}
  }
  const focus=/进度|进展/.test(q)&&/设备|物资/.test(q)&&/回款|应收|尾款|收款/.test(q)
  const all=focus&&/所有项目|全部项目|全公司|全部可见项目/.test(q)&&!/只要|只查|仅看|仅需|只看|单独/.test(q)
  const format=reportFormat(q)
  const report=all&&format?{topic:'项目综合',format}:reportRequest(q)
  if(report?.topic!=='项目综合'&&(!focus||report||/统计|只要|只查/.test(q)))return
  if(all&&!projects.length){
    const scope=ctx.scope??=scopeFor(ctx)
    const admin=allowed(ctx.u,B,H)
    permit(admin||allowed(ctx.u,S)&&!/全公司/.test(q))
    projects=scope.projects.filter(p=>admin||p.owner===ctx.u.id)
    check(projects.length>0,'当前没有可核对的项目。')
    check(projects.length<=30,'一次最多核对 30 个项目，请先缩小范围。')
  }
  const project_id=projects.length===1?projects[0].id:ctx.binding?.project_id||(/这个|该项目|它的|刚才/.test(q)?ctx.context?.project:undefined)
  const ref=projects.length>1?{project_ids:projects.map(p=>p.id)}:project_id?{project_id}:{}
  return {review:true,action:report?'createReport':'projectInfo',fields:{...ref,...periodFor(q,day(ctx.now)),...report||{review_project:true}}}
}

export async function dispatch(input){
  let answer=await dispatchTurn(input)
  if(!answer.permission_passed||answer.form||answer.error||answer.missing_slots?.length)return answer
  const ctx={...input,u:actor(input.s,input.u.id)}
  ctx.scope=scopeFor(ctx)
  if(answer.download?.kind==='report')answer=await verifyDelivery(answer,ctx)
  const basis=basisFor(answer,ctx)
  if(basis)answer.basis=basis
  return answer
}
async function dispatchTurn(input){
  const ctx={...input,context:forUpload(input.context,input.attachment),q:required(input.q,'业务需求',4000),u:actor(input.s,input.u.id)}
  // A rebuild can only use a previous server-issued download specification.
  // Do not reinterpret the button caption, page binding or newer preferences.
  if(ctx.selection?.replayReport&&ctx.selection.action==='createReport'){
    return localDispatch({...ctx,q:'重新生成汇报',context:undefined,binding:undefined,preferences:undefined})
  }
  const guarded=accessAnswer(ctx)
  if(guarded)return guarded
  const caution=!ctx.selection&&!isImpact(ctx.q)&&(validateIntent(ctx.q)||bindActions(ctx.q)?.issue)
  if(caution)return {...routeFor({action:'notice',fields:{}}),tool_call:null,mode:'local',trace:[],reply_to_user:caution}
  if(!ctx.selection&&cancelPunch(ctx.q))return {...routeFor({action:'notice',fields:{}}),tool_call:null,mode:'local',trace:[],reply_to_user:'已停止本次打卡。'}
  const projects=chooseProject(ctx.s,ctx.u,ctx.q)
  let plan=(!replacement(ctx.q)&&orgInput(ctx))||decisionInput(ctx,projects)||goalTurn(ctx,projects,()=>ctx.scope??=scopeFor(ctx))
  if(!plan&&!ctx.selection&&!ctx.attachment&&ctx.goalRef?.user===ctx.u.id&&ctx.goalRef.ids.length&&sameReport(ctx.q))
    plan={action:'goalPlan',fields:{project_ids:ctx.goalRef.ids}}
  if(plan?.action==='goalPlan'&&reportFormat(ctx.q))plan.fields.format=reportFormat(ctx.q)
  ctx.taskHint=plan?.draft?plan:plan?undefined:attentionTurn(ctx)||taskTurn(ctx)
  if(ctx.taskHint?.fields?.scope==='company'&&!allowed(ctx.u,'ROLE_BOSS'))return {...blocked(),mode:'local'}
  if(ctx.taskHint&&!accessible(ctx.u,ctx.taskHint.action))return {...blocked(),mode:'local'}
  if(plan?.fromPlan)ctx.interruption=false
  ctx.goal=!ctx.taskHint&&(plan||reviewGoal(ctx,projects)||insightRequest(ctx,projects))
  if(ctx.goal){
    ctx.deliverables=deliverables(ctx.goal,ctx)
    ctx.scope=scopeFor(ctx)
    if(!accessible(ctx.u,ctx.goal.action)||restrictedRequest(ctx))return {...blocked(),mode:'local'}
    ctx.interruption=true
  }
  if(ctx.selection&&restrictedRequest({...ctx,scope:scopeFor(ctx)}))return {...blocked(),mode:'local'}
  // An unreviewed case can contain private material. Prepare it locally
  // before the publisher validates and explicitly confirms the redacted text.
  const privateCase=/经验案例/.test(ctx.q)&&/新增|发布|录入|导入|上传|写入/.test(ctx.q)||
    ctx.context?.fields?.policy_category==='经验案例'&&ctx.context.pending
  if(plan?.action==='organization'||plan?.action==='handoverCheck')return localDispatch(ctx)
  if(!ctx.key||ctx.provider==='local'||ctx.selection||privateCase||ctx.resuming&&ctx.goal?.collection)return localDispatch(ctx)
  ctx.provider??='deepseek'
  ctx.scope=scopeFor(ctx)
  ctx.clean=redactor(ctx)
  ctx.tools=catalog(ctx.u,ctx.scope).filter(t=>!['organization','handoverCheck'].includes(t.function.name))
  if(ctx.goal?.decisionRead)ctx.tools=ctx.tools.filter(t=>t.function.name===ctx.goal.action)
  ctx.closure=!ctx.goal?.decisionRead&&!ctx.attachment&&closureQuestion(ctx.q)
  if(ctx.closure&&!ctx.taskHint?.fromPlan)ctx.interruption=true
  if(ctx.expectedAction||ctx.interruption||readOnlyTurn(ctx))ctx.tools=ctx.tools.filter(({function:{name}})=>!isDraft(name)||ctx.expectedAction===name)
  if(ctx.taskHint?.action!=='subscription')ctx.tools=ctx.tools.filter(t=>t.function.name!=='subscription')
  if(ctx.taskHint)ctx.tools=ctx.tools.filter(({function:{name}})=>!isDraft(name)||ctx.taskHint.action===name)
  if(ctx.attachment)ctx.tools=ctx.tools.filter(({function:{name}})=>!isDraft(name)||acceptsFile(name,ctx.attachment))
  try{
    permit(!restrictedRequest(ctx))
    return await harnessTurn(ctx)
  }catch(err){
    if(err instanceof Problem&&err.code===403)return {...blocked(),mode:'model',provider:ctx.provider}
    throw err
  }
}
