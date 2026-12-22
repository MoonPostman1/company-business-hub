import {B,H,P,S,allowed,nextDay,phase} from './core.mjs'
import {entryTypes,requestKinds} from './agent-queries.mjs'
import {expenseHistory} from './agent-draft-input.mjs'

export const auditQuestion=q=>/操作日志|审计(?:日志|记录)|操作审计|操作记录/.test(q)
export const attendanceAdvice=q=>/(?:迟到|早退|缺签|漏签|旷工).{0,9}(?:扣钱|扣工资|扣款|处罚|罚款)|谁(?:来|负责|会)?审批我|我的?请假.{0,6}谁(?:来)?审批|我(?:应该|该|要)?(?:怎么|如何).{0,5}(?:打卡|签到|签退)|(?:迟到|早退|缺签).{0,6}(?:算|属于|按|当作).{0,4}旷工/.test(q)||
  /制度|规定|规则|每月.{0,8}几次|怎么处理|上班时间|审批流程|几次.{0,4}(?:算|扣|处罚)/.test(q)&&!/谁迟到|谁.{0,4}没签|签到记录|考勤明细/.test(q)
const requestQuestion=q=>/审批(?:流转|历史|记录|轨迹|意见|详情|单)|驳回(?:意见|原因|记录|的申请)|待打款|未打款|待付款报销|关联单据|单据列表|谁批过|申请记录|(?:加班|报销|补签|请假|领用|归库|合同|验收|维修|赔偿)单.{0,12}(?:原因|历史|详情|意见|批过|驳回)|(?:已通过|已撤回|已驳回|审批中).{0,8}(?:申请|报销|单据)/.test(q)
const query=(action,fields={})=>({action,fields:Object.fromEntries(Object.entries(fields).filter(([,v])=>v!=null))})
const pick=(options,q)=>options.find(x=>q.includes(x))
const quantity=q=>q.match(/(?:最近|最新|前)\s*(\d+)\s*(?:条|笔|张)/)?.[1]
import {periodFor as period} from './business-input.mjs'
// These patterns apply only to the offline engine. Keep explicit forms, OA
// commands and the established short personal/todo routes out of this layer.
export function readIntent(q,s,u,today,context,matches,materials){
  if(/导出|下载|出差申请|原\s*OA|课堂\s*OA|发票夹|(?:TR|EX)-\d|撤回(?!的|记录)/i.test(q))return
  const limit=quantity(q)
  if(allowed(u,B,S)&&/查|看|找/.test(q)&&!/项目|单据|审批|回款|金额|报销|签退|签到|考勤/.test(q)){
    const customer=s.customers.filter(c=>c.name&&c.company&&q.includes(c.name)&&q.includes(c.company))
    if(customer.length===1)return query('customers',{query:customer[0].id})
  }
  const person=()=>s.users.filter(p=>!p.disabled).map(p=>[p.id,p.name]).flat().find(x=>q.includes(x))
  const project_id=matches.length===1?matches[0].id:/该项目|这个项目|它的|该单/.test(q)?context?.project:undefined
  if(expenseHistory(q)&&
     (matches.length||context?.project||/这个项目|该项目|项目之前/.test(q))){
    const pid=project_id||context?.project
    if(!allowed(u,B,H)||/我(?:的|之前|以前|自己)/.test(q))return query('requestQuery',{kind:'报销',scope:'mine',project_id:pid})
    return query('flow',{project_id:pid,entry_type:'报销',include_entries:true,...period(q,today)})
  }
  if(expenseHistory(q)&&/我|本人/.test(q))return query('requestQuery',{kind:'报销',scope:'mine',...period(q,today)})
  if(auditQuestion(q))return query('auditQuery',{actor:person(),action:pick(['请假','报销','审批','立项','打款','打卡','排期','撤回'],q),limit})
  if(/我的消息|最新通知|站内(?:信|消息|通知)|收到.{0,6}(?:消息|通知)|(?:查|看|最近|最新).{0,8}(?:通知|消息)|审批通知|任务(?:消息|通知)/.test(q)){
    const type=pick(['考勤日报','考勤月报','项目周报','资金月报','审批','应收','归库','交接','排期','催收','合同','结项','转交','维修','赔偿','财务','任务'],q)
    return query('messageQuery',{type,limit})
  }
  const list_docs=/制度(?:文档|清单|目录|列表|版本)|(?:知识库|制度).{0,12}(?:文档|版本|哪些制度)|哪些.{0,4}制度|^版本号是多少/.test(q)
  const include_attendance_config=/午休时间|节假日|周末补班|打卡围栏|内勤围栏|考勤配置|系统.{0,8}午休/.test(q)
  if(list_docs||include_attendance_config)return query('policyQuery',{list_docs,include_attendance_config})
  if(attendanceAdvice(q)&&/请假|迟到|早退|缺签|签到|打卡|签退|上班时间/.test(q)&&!/余额|剩余|还剩|可以补签/.test(q))return query('policyQuery')
  if(requestQuestion(q)||/REQ-[\w-]+/.test(q)){
    const scope=/待打款|未打款|待付款/.test(q)?'unpaid':/待我|我审批|我审核/.test(q)?'todo':/我的|我提交|我发起/.test(q)?'mine':'all'
    const status=/驳回/.test(q)?'已驳回':pick(['审批中','已通过','已撤回'],q)
    return query('requestQuery',{scope,status,kind:pick(requestKinds,q),applicant:person(),project_id,
      apply_id:q.match(/REQ-[\w-]+/)?.[0],limit})
  }
  if(/客户(?:列表|清单|目录)|哪些客户|所有客户|全部客户|逾期.{0,4}客户|客户.{0,6}(?:逾期|信用|跟进纪要)|客户的?跟进记录/.test(q)){
    return query('customers',{list_all:true,overdue_only:/逾期/.test(q)})
  }
  if(/未开票|没开票|待开票|开票状态|催收记录|催收跟进|待激活尾款|待验收尾款|未激活尾款|待验收的尾款/.test(q)&&!/登记|新增|录入|提交/.test(q)){
    return query('receivables',{project_id,overdue_only:/逾期/.test(q),include_pending_tail:/待验收|未激活|待激活|全部|所有/.test(q),
      unbilled_only:/未开票|没开票|待开票/.test(q)})
  }
  if(/(?:物资|设备|资产)(?:列表|清单|目录)/.test(q)&&!/领取|领用|余料|归库|转交|报修|审批|报销|导出/.test(q))
    return query('inventory',{category:/设备|资产/.test(q)?'assets':'all',project_id,
      status:pick(['在库','外借','待出库','待质检','维修中','转交中','待赔偿核销'],q),mine:/我(?:的|名下)/.test(q)})
  const surplus=/余料|领用了多少耗材|耗材领用|已领用的?耗材|还没退的?耗材|可退耗材|耗材.{0,6}(?:剩余|可退|已领用)/.test(q)
  const status=pick(['在库','外借','待出库','待质检','维修中','转交中','待赔偿核销'],q)
  if((surplus||status&&/物资|设备|资产|在库|外借/.test(q))&&
     (!/归库|退库|申请|提交|拿取|转交给|维修|领用/.test(q)||/查询|查查|看看|多少|哪些|待审|还有|已领用|维修中/.test(q))){
    return query('inventory',{category:surplus&&/设备|资产/.test(q)?'all':surplus?'alloc':'assets',status,project_id,holder:person(),mine:/我的|我名下|我领用|我现在有/.test(q),
      query:materials.length===1?materials[0].sn||materials[0].id:undefined})
  }
  const project_type=q.match(/内部项目|客户项目/)?.[0]
  const stage=pick([...phase,'待排期','已验收待结项','在建','进行中','已签约','待实施','已验收','待结尾款'],q)
  const mine=/我(?:负责|参与|名下|在做|管理)的?.{0,6}项目|我的项目/.test(q)
  const multiple=mine||project_type&&/哪些|所有|几个|多少|列表|全部|查询|查看|^内部项目$/.test(q)||/所有项目|全部项目|哪些项目|几个项目|多少个?项目|项目(?:一共|总共|总计|共有|有|是|数量|\s)*(?:多少个?|几个|总数)|项目列表|项目总览|项目清单|项目汇总|项目对比|项目.{0,4}(?:最高|最低|最慢)|哪个项目|在建项目/.test(q)||
    stage&&/项目|哪些|几个|多少/.test(q)
  const company=/全公司|总收支|公司.{0,8}(?:回款|收支|费用|支出|成本|现金流|合同额|资金)|所有项目资金|全部项目资金|收支流水|资金流水|公共费用|回款记录|收款记录/.test(q)
  const finance=/资金|流水|收支|支出|回款|收款记录|合同总?额|总成本|公共费用|现金流|报销.{0,5}(?:多少|几笔)|花了多少/.test(q)
  if(!/申请|登记|核销|提交|我要报销|帮我报销|开票|报销.{0,15}\d+元/.test(q)&&
     (!/报销|报账/.test(q)||/查|看|多少|流水|统计|支出|总计|合计|明细/.test(q))&&
     (company&&finance&&!/^(?:报销|报账)/.test(q)||/流水|报销了多少|报销多少钱/.test(q)&&project_id)){
    const public_only=/公共费用/.test(q)&&!/全公司|总收支|总支出|总共回款/.test(q)
    const types=entryTypes.filter(t=>q.includes(t))
    return query('flow',{project_id,all_projects:!project_id&&company,public_only,include_entries:true,
      entry_type:types.length===1&&!/收支|总支出/.test(q)?types[0]:undefined,...period(q,today)})
  }
  if(multiple&&!/新建|发起|提交|归库|领用|报销单|逾期|哪些项目.*(?:尾款|应收|待收|没回款)/.test(q))
    return query('projectInfo',{all_projects:true,mine,stage_filter:stage,project_type})
  if(/实施成员|成员名单|现场汇报|现场进度汇报|计划开工|计划完工|验收日期|销售负责人/.test(q)&&!/提交|新增|更新|上传|汇报进度/.test(q)||
     allowed(u,P)&&/成本分项|项目成本|成本明细/.test(q))
    return query('projectInfo',{project_id:project_id||(!matches.length&&context?.project||undefined),include_progress:true})
}
