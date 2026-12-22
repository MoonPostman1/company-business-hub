import {insights,projectWarnings} from './insights.mjs'
import {B,H,W,S,allowed,permit,day,dayMS,nextDay,yuan,lookup,date,visible} from './core.mjs'
import {interval} from './business-input.mjs'
import {reportScope,sheetColumns} from './work-reports.mjs'
import {findInventory} from './agent-queries.mjs'
import {employeeQuery} from './employee-query.mjs'
import {view,visibleAsset} from './business.mjs'
import {outstanding} from './projects.mjs'
import {diagnoseClosure} from './agent-closure.mjs'
import {tripInput} from './oa/trip-input.js'
import {labels} from './oa/trip.js'

export const toolNames={
  organization:'核对员工和组织变更',handoverCheck:'核对交接事项与责任人',
  impactPreview:'业务影响预演',dataSource:'核对数据来源',changeSummary:'上次查看后的变化',managementBrief:'公司管理汇报',
  ...Object.fromEntries(Object.entries(insights).map(([k,[label]])=>[k,label])),
  goalPlan:'结项核查与处理计划',workAgenda:'本人工作清单与当前预警',subscription:'设置提醒规则、免打扰或稍后提醒',
  taskQuery:'查协作任务',taskCreate:'交办任务',taskUpdate:'更新任务进展',taskVerify:'核验与管理任务',
  requestQuery:'查询单据及审批轨迹',messageQuery:'查询本人消息',auditQuery:'读取脱敏审计日志',
  staff:'实时核对员工与考勤记录',brief:'整理今日简报',
  projectInfo:'核对项目进度和设备',paymentStatus:'核对应收及回款',flow:'核算项目收支',risks:'检查结项条件',todo:'查看待审批单据',
  balance:'计算假期余额',personal:'查询我的申请',inventory:'查看设备和库存',receivables:'检查待收款',
  customers:'检索客户',policyQuery:'查找有效条款',bulletin:'读取站内报告',myClock:'核对今日考勤',
  travel:'整理出差资料',oa:'核对差旅业务',createReport:'核对汇报数据',exportSheet:'选择报表',help:'确认需求',
  init:'核对项目类型、客户与项目经理',expense:'核对报销材料',checkin:'获取打卡信息',attendance:'核对班次',
  leave:'整理请假时段',customer:'检查客户信息',warehouse:'核对物资流转',progress:'整理进度',
  contract:'核对合同信息',accept:'核对验收信息',finance:'查找应收节点',schedule:'整理排期',
  withdraw:'核对撤回条件',review:'核对审批权限',correct:'核对票据校正',payout:'核对报销打款',
  follow:'核对客户跟进',terminate:'核对终止条件',departure:'清点离职设备',calendar:'核对考勤设置',policy:'核对制度版本与分块'
}
export const readTools=['handoverCheck','impactPreview','dataSource','changeSummary','managementBrief','goalPlan','workAgenda','taskQuery','requestQuery','messageQuery','auditQuery','projectInfo','paymentStatus','flow','risks','todo','balance','personal','inventory','receivables','customers','policyQuery','bulletin','myClock']
export const projectTools=['projectInfo','paymentStatus','flow','risks']
export function chooseProject(s,u,q){
  const available=s.projects.filter(p=>visible(p,u))
  const hits=available.filter(p=>q.toUpperCase().includes(p.id.toUpperCase())||q.includes(p.name))
  if(hits.length)return hits
  const full=available.filter(p=>p.name.split(' · ').some(w=>w.length>=2&&q.includes(w)))
  if(full.length)return full
  // Do not turn generic terms (项目、实施、公司) into implied object IDs.
  return available.filter(p=>{
    const org=p.name.split(' · ')[0]
    return org.length>=4&&/智造|物流|精密|医疗|科技|集团|电子|电气|能源|软件|实业/.test(org)&&q.includes(org.slice(0,2))
  })
}
export function inventoryMatches(s,u,q){
  return findInventory([...s.assets.filter(a=>visibleAsset(s,u,a)),...s.stock],q)
}
const item=(name,text,id)=>({name,text,id})
export function otherTool(a,d,{s,u,q,now,isDemo,context}){
  const today=day(now)
  const result=(text,extra={})=>({reply_to_user:text,...extra})
  if(a==='help')return result('我可以查询项目进度、审批和假期，也能帮你准备申请。说出要办的事和对象就可以，比如“我明天想请一天调休”。')
  if(a==='staff')return employeeQuery(d,{s,u,q,now})
  if(a==='myClock'){
    const rows=s.clock.filter(x=>x.uid===u.id&&x.date===today)
    const times=['签到','签退'].map(kind=>{
      const c=rows.find(x=>x.kind===kind)
      return kind+' '+(c?c.stamp.slice(-5)+' · '+c.status:'暂无记录')
    })
    return result(u.name+' · '+today+'，'+times.join('，')+'。',{link:'attendance'})
  }
  if(a==='personal'||a==='withdraw'){
    const all=view(s,u.id,now).requests.filter(r=>r.by===u.id).sort((x,y)=>y.at-x.at)
    const filtered=all.filter(x=>(!d.apply_id||x.id===d.apply_id)&&(d.kind?x.kind===d.kind:
      !['请假','报销','加班','补签','立项','验收','合同'].some(k=>q.includes(k))||q.includes(x.kind)))
    if(a==='withdraw'){
      const candidates=filtered.filter(r=>r.status==='审批中'&&['请假','补签','报销','加班'].includes(r.kind))
      if(!d.apply_id)return result(candidates.length?'请点选要撤回的本人申请。':'未找到可撤回的在审请假、补签、加班或报销单。',{
        choices:candidates.map(x=>({name:x.kind+' · '+(x.data.reason||x.data.date||x.data.type||'申请')+' · '+x.id.slice(0,8),id:x.id})),
        missing_slots:candidates.length?['apply_id']:[],link:'approval'})
      const r=lookup(candidates,d.apply_id,'在审申请')
      return result('请核对要撤回的单据。',{form:'withdraw',need_human_confirm:true,fields:{apply_id:r.id}})
    }
    const rows=filtered.slice(0,6).map(r=>item(r.kind+' · '+(r.data.reason||r.data.name||r.id.slice(0,8)),r.paid?'已核销':(r.waiting?'待'+r.waiting+'审批':r.status),r.id))
    return result(rows.length?'最近的申请如下。':'暂时找不到符合条件的本人申请。',{items:rows,itemAction:'request',link:'approval'})
  }
  if(a==='paymentStatus'){
    const p=lookup(s.projects,d.project_id,'项目')
    permit(allowed(u,B,H)||allowed(u,S)&&p.owner===u.id)
    if(p.project_type==='内部项目')return result(p.name+' 为内部项目，不生成收款计划。',{link:'projects'})
    const total=p.plan.reduce((sum,b)=>sum+outstanding(b),0)
    const paid=p.plan.reduce((sum,b)=>sum+b.received,0)
    const bills=p.plan.filter(b=>outstanding(b)>0)
    const items=bills.map(b=>item(b.name+' · '+yuan(outstanding(b)),!b.due?'待确定到期日':b.due+(b.due<today?' 已逾期':' 到期')))
    const late=bills.filter(b=>b.due&&b.due<today)
    const owner=s.users.find(v=>v.id===p.owner&&!v.disabled)?.name||'未分配'
    const details=p.plan.length?['合同 '+yuan(p.contract)+'，累计到账 '+yuan(paid)+'，负责销售 '+owner+'。',
      ...late.map(b=>b.name+'逾期 '+(Date.parse(today)-Date.parse(b.due))/dayMS+' 天，待收 '+yuan(outstanding(b))+'。')]:[]
    return result([p.name+' · '+(p.plan.length?'实收 '+yuan(paid)+'，待收 '+yuan(total)+'。':'还未建立收款计划。'),...details].join('\n'),{items,link:'projects'})
  }
  if(a==='risks')return diagnoseClosure(s,view(s,u.id,now),d.project_id,today,projectWarnings)
  if(a==='exportSheet'){
    const kind=d.kind||(/盘点|库存|仓库/.test(q)?'stock':/考勤|打卡/.test(q)?'attendance':/报销/.test(q)?'expenses':/资金|财务|现金流|项目/.test(q)?'finance':null)
    if(!kind)return result('想导出考勤月报、报销明细、项目资金流向还是仓库盘点表？',{missing_slots:['report']})
    if(kind==='finance')permit(allowed(u,H,B))
    if(kind==='stock')permit(allowed(u,H,B,W))
    const visible=view(s,u.id,now)
    const options=reportScope(d,visible)
    const columns=sheetColumns(kind,d.columns,q)
    if(columns)options.columns=columns
    if(kind==='expenses'){
      if(d.scope==='mine'||/我(?:的|自己|本人)/.test(q))options.applicant=u.id
      else if(d.applicant)options.applicant=d.applicant
      const departments=visible.users.map(x=>x.dept).filter(Boolean).sort((a,b)=>b.length-a.length)
      const dept=departments.find(x=>q.includes(x))||d.dept
      if(dept)options.dept=dept
      if(d.paid!=null)options.paid=d.paid
      if(d.scope==='unpaid'||/待打款|待付款/.test(q))Object.assign(options,{status:'已通过',paid:false})
      else if(/已打款|已付款/.test(q))options.paid=true
      else if(/未打款|未付款/.test(q))options.paid=false
    }
    if(d.project_id)options.project_id=d.project_id
    if(kind==='attendance'&&!options.month&&!options.year&&!options.from)options.month=today.slice(0,7)
    const range=interval(options)
    if(kind==='attendance'&&(!options.month||d.project_id||d.project_ids))return result('考勤月报按人员统计，请指定单个月份。')
    if(kind==='stock'&&(range||d.project_id||d.project_ids))return result('盘点表只提供当前库存快照。按项目可查询设备和余料。')
    const label=({attendance:'考勤月报',expenses:'报销明细',finance:'项目资金流向',stock:'仓库盘点表'})[kind]
    const targets=options.project_ids||options.project_id
    return result('可下载权限范围内的'+(targets?targets+' · ':'')+(range?range.label+' ':'')+label+(columns?'，仅包含'+columns.replaceAll(',','、'):'')+'。',{download:{kind,...options}})
  }
  if(a==='travel'||a==='oa'){
    if(!isDemo)return result('企业账本没有绑定课堂 OA。请使用公司授权的差旅流程。')
    if(a==='oa')return result('请在本工作台切换到已绑定的个人身份，再查询差旅单据或季度数据。本次未提交。',{oa:{command:q}})
    let fields
    try{
      const previous=context?.action==='travel'?context.fields:null
      fields=tripInput(q,previous,today)?.input||previous||{}
    }catch(e){return result('出差信息需要核对。'+e.message,{oa:{command:q}})}
    const missing=['destination','start_date','end_date','transport_mode','purpose'].filter(k=>!fields[k])
    if(missing.length)return result('还需要'+missing.map(k=>labels[k]).join('、')+'。可以直接补充，我会保留已填内容。',{fields,missing_slots:missing})
    date(fields.start_date);date(fields.end_date)
    if(fields.start_date<=today||fields.end_date<fields.start_date)return result('出发日期须晚于今天，返回日期不能早于出发日期。请修改日期。',{fields,missing_slots:['start_date','end_date']})
    const lines=Object.entries(labels).filter(([k])=>fields[k]).map(([k,title])=>title+'：'+fields[k])
    return result('已整理好出差草稿。绑定个人身份后可在本工作台复核预算和审批链，当前还未提交。',{fields,oa:{command:'新建出差申请｜'+lines.join('｜'),lines}})
  }
}
