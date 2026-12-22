import {B,H,S,W,allowed,visible} from './core.mjs'
import {chooseProject,inventoryMatches} from './agent-tools.mjs'
import {expenseReason,fillLocalDraft,inspectionEvidence} from './agent-draft-input.mjs'
import {reportRequest} from './work-reports.mjs'

const read=(action,fields={})=>({action,fields})
const write=(action,fields)=>({action,fields,draft:true})
const plural=/全公司|公司总|所有|全部|各个?项目|项目总览|哪些项目|项目列表|总体|整体/
import {knowledgeRequest} from './knowledge.mjs'
function policy(q){
  if(/谁(?:来|负责|会)?审批(?:我|员工)|(?:我的?|员工)请假.{0,6}谁(?:来)?审批/.test(q)&&
    !/REQ-|这[张笔个次]|那[张笔个次]|现在|当前|进度|到哪|到谁|谁批过|谁批了|昨天|今天|最近|上次|上周/.test(q))return true
  if(/(?:能|可以|可不可以|能不能|允许)(?:申请)?报销(?:吗|么|[？?]|$)/.test(q)&&!/这张|这笔|发票|单据|REQ-/.test(q))return true
  return /(?:几点|什么时间|什么时候).{0,6}(?:迟到|早退|上班|下班)|(?:上班|下班|迟到|早退).{0,6}几点/.test(q)&&
    !/今天|昨天|到的|记录|签到了|签退了|[我他她]几点|谁/.test(q)
}

// After planning, check explicit scope and required evidence. An intermediate
// customer/project lookup does not by itself complete an application.
export function evidenceFor({s,u,q,context,binding,attachment,selection,expectedAction,interruption}){
  if(selection||expectedAction||reportRequest(q))return
  if(!attachment&&!interruption&&allowed(u,W)&&/设备归库/.test(q)&&/同意|批准/.test(q)&&
      !/不同意|驳回|不批准|不要|怎么|如何|是否|[?？]/.test(q)){
    const fields={}
    fillLocalDraft('review',fields,{s,u,q,dates:[]})
    inspectionEvidence(fields,{q})
    return write('review',fields)
  }
  if(!attachment&&!interruption&&context?.action==='review'&&context.fields?.apply_id&&
    context.fields.quality&&context.missing?.some(k=>k==='note'||k==='amount')&&
    !/查询|查看|审批|同意|驳回|归库|REQ-|报销|请假|打卡|签到|签退|[？?]/.test(q)){
    const fields={...context.fields}
    inspectionEvidence(fields,{q,context})
    if(fields.amount!==context.fields.amount||fields.note!==context.fields.note)return write('review',fields)
  }
  if(!attachment&&/我(?:的|提交的|发起的)?请假(?:单|申请|记录)/.test(q)&&
    /到谁|在哪|到哪|进度|状态|谁批过|谁批了|当前.{0,6}审批|现在.{0,6}审批/.test(q)&&!/REQ-|撤回|制度|请假流程/.test(q))
    return read('requestQuery',{scope:'mine',kind:'请假'})
  const knowledge=!attachment&&knowledgeRequest(q)
  if(knowledge)return read('policyQuery',knowledge)
  if(!attachment&&policy(q))return read('policyQuery',{query:q})
  const matches=chooseProject(s,u,q)
  const pid=matches.length===1?matches[0].id:undefined
  const linked=binding?.project_id||context?.project
  if(!interruption&&!/不要|先不|不用|别给|暂不|不想|取消|能否|能不能|怎么|如何|是否|可以.*吗|流程|规定/.test(q)){
    if((attachment?.kind==='invoice'||/公司公共|公共费用/.test(q))&&/报销|报账/.test(q)&&
       !/多少|查询|查看|记录|流水|统计|明细|进度|审批|驳回|待付款|待打款|已报销/.test(q)){
      const fields=/公司公共|公共费用/.test(q)?{cost_center:'公司公共费用'}:pid?{cost_center:'指定项目',project_id:pid}:{}
      if(/住宿|酒店|打车|出租车|交通|差旅|网约车|机票|高铁/.test(q))fields.type='差旅'
      if(expenseReason(q))fields.reason=expenseReason(q)
      return write('expense',fields)
    }
    if(!attachment&&/退还|退回|退库|归库|(^|我要|帮我|请|把|想|余料)退/.test(q)&&
       !/查|能退|可退|还有|多少|审批|同意|驳回|记录|待退|退了|已退|未退|质检|申请单/.test(q)){
      const items=inventoryMatches(s,u,q)
      const qty=q.match(/(\d+)\s*(?:米|件|个|套|卷|根|箱|包|条)/)?.[1]
      if(items.length===1&&!items[0].sn&&qty){
        const fields={action_type:'归库',sku:items[0].id,qty}
        const project=pid||(!matches.length&&(binding?.project_id||(/本项目|该项目|这个项目/.test(q)&&linked)))
        if(project)fields.project_id=project
        return write('warehouse',fields)
      }
    }
  }
  if(attachment||/登记|核销|减免申请|录入|新增|审批|提交|发起|导出|催收记录|简报|结项/.test(q))return
  const bound=pid||(!matches.length&&/它的|这个项目|该项目|本项目|刚才/.test(q)&&linked)
  if(bound&&/负责人|谁负责|项目经理/.test(q)&&/设备/.test(q)&&!/收支|回款|应收|利润|成本/.test(q))
    return {...read('projectInfo',{project_id:bound}),equipment:true}
  if(bound&&allowed(u,B,H)&&/报销.{0,4}多少(?:钱|元|费用)?[？?。!！]?$/.test(q)&&
      !/我的|我自己|月|年|天|本周|上周|能报|可报|上限|标准|之前|明细|几笔|退回|成本|利润|预算/.test(q))
    return {...read('flow',{project_id:bound}),expenseTotal:true}
  if(!matches.length&&!linked&&!plural.test(q)&&/项目/.test(q)&&/设备/.test(q)&&/回款|收款/.test(q))
    return {...read('projectInfo'),choose:true}
  if(!matches.length&&/我(?:名下|的).{0,12}应收/.test(q)&&allowed(u,S)&&!/未开票|逾期|已到期|到期日/.test(q))
    return read('receivables',{include_pending_tail:true})
  if(/逾期.{0,5}尾款|尾款.{0,5}逾期/.test(q)&&!/是否|有没有|风险/.test(q))
    return read('receivables',{overdue_only:true,tail_only:true,...pid&&{project_id:pid}})
  if(!matches.length&&/(?:哪些|查|列出|看看|有几).{0,10}(?:待打款|待付款|未打款)/.test(q)&&/报销/.test(q)&&!/我|他|申请人/.test(q))
    return read('requestQuery',{scope:'unpaid',kind:'报销'})
  if(!matches.length&&/领用|余料|外借/.test(q)&&/查|多少|哪些|还有/.test(q)){
    const people=s.users.filter(person=>!person.disabled&&(q.includes(person.id)||q.includes(person.name)))
    const items=inventoryMatches(s,u,q)
    if(people.length===1&&items.length===1){
      const m=items[0]
      return read('inventory',{holder:people[0].id,query:m.sn||m.id,category:m.sn?'assets':'alloc',...m.sn&&/外借/.test(q)&&{status:'外借'}})
    }
  }
  if(!allowed(u,B,H))return
  const range=q.match(/\b(P\d+)\s*(?:至|到|[-~—–～])\s*(P\d+)\b/i)
  const previous=context?.remaining?.includes('flow')||context?.action==='flow'&&context.fields?.project_ids?.length
  const follow=previous&&(range||/^(?:那|再|改成|改为|只)?(?:看|查)?(?:全部|所有)(?:项目)?[呢吧。？?！!]*$/.test(q))
  if(!follow&&!/收支|待收|已收|实收|回款|合同总额|应收|到账|总支出|收款/.test(q))return
  const include_assets=/设备/.test(q)||!!(follow&&(context.remaining?.includes('flow')||context.fields.include_assets))
  if(range){
    const [low,high]=range.slice(1).map(id=>id.toUpperCase()).sort()
    const ids=s.projects.filter(p=>visible(p,u)&&p.id>=low&&p.id<=high).map(p=>p.id)
    if(ids.includes(low)&&ids.includes(high))return read('flow',{project_ids:ids,include_assets})
    return {...read('flow'),choose:true}
  }
  if(matches.length>1&&!plural.test(q))return read('flow',{project_ids:matches.map(p=>p.id),include_assets})
  if(!matches.length&&plural.test(q)&&(follow||/待收|实收|回款|收支|总支出|合同总额/.test(q))&&
     !/项目进度|毛利|排名|最高|最低|本月|上月|今年|去年|\d+年|公共费用/.test(q))
    return read('flow',{all_projects:true,include_assets,include_entries:/流水/.test(q)})
}

function groundedTask(evidence,fields,q){
  // The model can extract relevant text, never invent recipients, deadlines,
  // a second assignment or a transition that the sender did not request.
  const trusted=structuredClone(evidence.fields)
  const quoted=value=>typeof value==='string'&&value.trim().length>=2&&q.includes(value)
  if(evidence.action==='taskQuery'){
    if(!trusted.query&&quoted(fields.query)&&!/任务|待办|交办|接收|反馈|截止|核验/.test(fields.query))trusted.query=fields.query
  }else if(evidence.action==='taskCreate'){
    const rows=trusted.assignments||[trusted],suggestions=fields.assignments||[fields]
    if(rows.length===suggestions.length)rows.forEach((row,i)=>{
      const proposed=suggestions[i]
      if(!row.requirement&&quoted(proposed.requirement)&&
        (rows.length===1||row.title?.includes(proposed.requirement)))row.requirement=proposed.requirement
      if(!row.title&&quoted(proposed.title)&&rows.length===1)row.title=proposed.title
    })
  }else if(!trusted.note&&quoted(fields.note)&&/说明|反馈|进度|原因|因为|结果/.test(q)){
    trusted.note=fields.note
  }
  return trusted
}
export function constrainFields(action,fields,evidence,q=''){
  if(evidence?.equipment&&action==='inventory')return {project_id:evidence.fields.project_id,category:'assets'}
  if(!evidence||action!==evidence.action)return fields
  if(evidence.fromPlan)return structuredClone(evidence.fields)
  if(evidence.task)return groundedTask(evidence,fields,q)
  if(action==='review'||action==='subscription')return {...evidence.fields}
  if(action==='requestQuery')return {...evidence.fields,...fields.limit&&{limit:fields.limit}}
  if(!evidence.draft)return {...evidence.fields}
  if(action==='warehouse'){
    delete fields.asset_sn
    delete fields.project_id
  }
  if(action==='expense'&&evidence.fields.cost_center==='公司公共费用')delete fields.project_id
  return {...fields,...evidence.fields}
}
