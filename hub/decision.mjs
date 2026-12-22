import {B,H,S,P,I,allowed,permit,check,day,cn,nextDay,dayMS,yuan,duration,internal,money,working} from './core.mjs'
import {interval,periodFor,amountIn} from './business-input.mjs'
import {outstanding,unsettled} from './projects.mjs'
import {balance} from './attendance.mjs'
import {workload} from './insights.mjs'
import {reportFormat,reportData} from './work-reports.mjs'
import {changes,managementTable,managementEvidence} from './management.mjs'
import {resolveEntity} from './agent-entities.mjs'
import {countValue} from './agenda.mjs'
import {sourceDetail} from './sources.mjs'

const ids=/\b(?:REQ-[\w-]+|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\b/gi
const kindOf=q=>['加班','报销','坏账减免','请假','立项','合同','验收','补签'].find(k=>q.includes(k))||(/减免|坏账/.test(q)?'坏账减免':undefined)
const textTime=t=>cn(t).replace('T',' ')
const substituteQuestion=/谁(?:能|可以|来|可|适合|有空).{0,6}(?:替|顶|代理|代班|接替|代岗)|(?:替补|代班|替班|替代|顶替)(?:人选|人员)|(?:有没有|有无)人(?:能|可)?.{0,3}(?:替|顶|代班)/
export const replacement=q=>substituteQuestion.test(q)&&/请.{0,8}假|休假|年假|调休|长假|排期/.test(q)
const hypothetical=/如果|假如|假设|要是|倘若|假使|预演|模拟一下|推演|试算|测算|预计会|会怎样|会怎么样|会发生什么|有什么后果|会影响|有何影响|会损失|会增加|能增加|之后会|会变成|能替代|能顶替/
export const isImpact=q=>(replacement(q)||hypothetical.test(q)&&/批准|同意|审批|通过|安排|调休|请假|减免|报销|加班|排期|提前结束|终止|替代|顶替|代班|调派|项目/.test(q))&&
  !/制度|规定|流程是什么|假设你|如果你是/.test(q)
const projectLink=(ctx,matches)=>matches.length===1?matches[0].id:matches.length?undefined:
  ctx.binding?.project_id||ctx.context?.project||ctx.context?.memory?.fields?.project_id
const previousRequest=({binding,context})=>binding?.apply_id||(binding?.type==='request'?binding.id:undefined)||context?.fields?.apply_id||
  (context?.memory?.requests?.length===1?context.memory.requests[0]:undefined)
const clean=d=>Object.fromEntries(Object.entries(d).filter(([,v])=>v!=null&&v!==''))
const missing=(key,text,choices=[])=>({reply_to_user:text,choices,missing_slots:[key],choiceSlot:key})
const choice=p=>({id:p.id,name:p.name})
const employee=v=>({id:v.id,name:v.name+' · '+v.dept+' · '+v.id})
const who=(scope,id)=>scope.users.find(x=>x.id===id)?.name||'未分配'
const explicitUsers=(q,s)=>{
  const ids=new Set(q.toUpperCase().match(/[A-Z0-9_-]+/g))
  return s.users.filter(v=>!v.disabled&&(q.includes(v.name)||ids.has(v.id.toUpperCase())))
}

export function decisionInput(ctx,matches){
  const {q,selection,expectedAction,context:c,now,s}=ctx
  if(selection||expectedAction||ctx.attachment)return
  const make=(action,fields)=>({action,decisionRead:true,fields:clean(fields)})
  const today=day(now)
  const project_id=projectLink(ctx,matches)
  const linked=ctx.binding?.project_id||(/该项目|刚才|这个项目|它的|上面|这个单/.test(q)?project_id:undefined)
  const tokens=q.match(ids)||[]
  const follow=c?.action==='impactPreview'&&c.missing?.length&&
    (matches.length||tokens.length||explicitUsers(q,s).length||/^(?:从|改成|改为|下周|明天|后天|本周|这周|20\d\d|今天|下月|下个|周[一二三四五六日])/.test(q))&&
    !/^(?:请?帮我|提交|登记|批准|同意|新建|创建|查询|看看|查看|准备)/.test(q)
  if(isImpact(q)||follow){
    if(tokens.length>1)return make('impactPreview',{scenario:'逐笔核对'})
    const prior=follow?c.fields:{},kind=kindOf(q)||prior.kind
    const schedule=/安排|排期|影响哪些项目|调派/.test(q)&&!/(?:提前|终止).{0,4}项目/.test(q)
    const substitute=replacement(q)||/替代|顶替|代班|替班|替补|接替|谁能.{0,6}替|谁能顶|谁能接手/.test(q)
    const scenario=substitute?'请假替补':/终止|提前结束|提前结项|结束项目/.test(q)?'提前终止':
      schedule?'人员排期':prior.scenario||'审批'
    const person=explicitUsers(q,s)
    if(new Set(person.map(v=>v.name)).size>1||matches.length>1)return make('impactPreview',{scenario:'逐笔核对'})
    const self=/我(?:的|自己|本人)(?:报销|加班|请假|申请)/.test(q)
    const stated=q.match(/(?:同意|批准|通过|审批|核准)\s*([\u4e00-\u9fa5]{2,5}|[A-Za-z]+\d+)的(?:请假|加班|补签|报销|立项|验收|设备|维修|合同)/)?.[1]
    const applicant=stated&&!/刚才|刚刚|提交|上面|这笔|这个|上一|那笔|项目|自己|本人/.test(stated)&&!matches.length?stated:undefined
    const apply_id=tokens[0]||(/这笔|这单|该单|这张|刚才|这份|这条|这项/.test(q)?previousRequest(ctx):undefined)
    const details={...prior,kind,scenario,apply_id:apply_id||prior.apply_id,
      employee_id:person.length===1?person[0].id:person[0]?.name||applicant||(self?ctx.u.id:prior.employee_id),
      project_id:matches.length===1?project_id:linked||prior.project_id}
    if(scenario==='提前终止')details.project_id=project_id
    if(scenario==='人员排期'||scenario==='请假替补'){
      const p=interval(periodFor(q,today))
      const span=q.match(/([一二两三四五六七八九十\d]+)\s*(?:个)?(?:工作)?天/)
      if(span)details.days=countValue(span[1])
      if(p){details.from=p.from;details.to=p.to}
    }else if(scenario==='审批'&&['坏账减免','报销'].includes(kind)){
      const amount=amountIn(q)
      if(amount!=null)details.amount=amount
      if(/首款|尾款/.test(q))details.bill_id=q.includes('尾款')?'尾款':'首款'
    }
    return make('impactPreview',details)
  }
  const report=/管理(?:汇报|简报|报告|周报|月报|驾驶舱)|经营管理报告|管理层.{0,8}(?:汇报|简报|报告)|经营决策简报/.test(q)
  const origin=/数据来源|依据|追溯|溯源|怎么算|怎么来的|怎么得出|怎么计算|从哪|怎么算出|核对原始记录/.test(q)
  if(origin&&!matches.length&&!tokens.length&&(report||c?.action==='managementBrief'||c?.fields?.subject==='管理')){
    const range=periodFor(q,today)
    const {from,to,year,month}=c?.fields||{}
    return make('dataSource',{subject:'管理',...Object.keys(range).length||/累计|全部时间|不限制/.test(q)?range:{from,to,year,month}})
  }
  if(report&&!origin||
      c?.action==='managementBrief'&&/^(?:再|把刚才的内容|帮我|请|整理|生成|导出|下载|转|换|做|成|一份|为|格式|\s)*(?:pptx?|word|excel|docx|xlsx)(?:格式|文件|版)?[。！!]*$/i.test(q)){
    const fmt=reportFormat(q)
    const range=periodFor(q,today)
    if(!Object.keys(range).length&&/管理[周月]报/.test(q))Object.assign(range,periodFor(q.includes('周报')?'本周':'本月',today))
    if(matches.length&&!/全公司|全局/.test(q)){
      if(fmt)return make('createReport',{...range,format:fmt,topic:'项目综合',...matches.length===1?{project_id}:{project_ids:matches.map(p=>p.id)}})
      return make('dataSource',{project_id:matches.length===1?project_id:undefined})
    }
    const fields=Object.keys(range).length||c?.action!=='managementBrief'||/累计|全部时间|不限制/.test(q)?range:c.fields||{}
    return make('managementBrief',{...fields,format:fmt||undefined})
  }
  if(/自上次|上次(?:看|查|核对|登录|访问|打开)|比上次|上次(?:以来|之后|过后)|哪些变化|变化(?:摘要|清单|分析)|有哪些(?:业务|新)?变化|有何变化|什么变化|变动摘要/.test(q)&&
      !/环比|同比|比上月|与上月|上个月|比上周/.test(q)){
    return make('changeSummary',{project_id:/全公司|全部|所有|全局/.test(q)?undefined:project_id})
  }
  if(/(?:还差|还欠|待收|还剩|还有).{0,8}多少.{0,7}(?:没(?:有)?收|未收|没到账|没到帐|收不回来)|(?:没(?:有)?收回来|还未到账).{0,4}多少/.test(q)&&
      !/公司|全部|统计|报表|对比|毛利|利润|成本/.test(q)&&matches.length===1){
    return make('paymentStatus',{project_id})
  }
  if(/流水数据来源|催收记录来源|数据源|数据来源|溯源|溯查|追溯|原始凭据|原始记录|数字.{0,6}(?:依据|哪来)|(?:数据|金额|数字|笔钱|数字|待收|尾款|欠款|成本|毛利|回款).{0,10}(?:从哪|怎么算|怎么来的|哪儿来|依据|哪来的)|(?:刚才|这个|这笔|上面).{0,12}(?:怎么得出|依据是什么|来源是什么)|^(?:依据呢|来源呢|怎么(?:算|得出)的)[？?。]?$/.test(q)&&
    !/制度|条款|法律|密码|密钥|工资|薪资|出差单|知识库/.test(q)){
    const apply_id=tokens[0]||(!matches.length?previousRequest(ctx):undefined)
    return make('dataSource',{project_id:apply_id?undefined:project_id,apply_id,subject:/催收记录/.test(q)?'催收':/流水/.test(q)?'流水':/利润|毛利|成本|支出/.test(q)?'成本':
      /进度|汇报/.test(q)?'进度':/设备/.test(q)?'设备':/待收|收款|尾款|欠款|回款|合同|应收/.test(q)?'应收':undefined})
  }
}

function matchProject(d,scope,required=false){
  if(!d.project_id)return required?missing('project_id','请选择要核对的项目。',scope.projects.map(choice)):null
  const found=resolveEntity(scope.projects,d.project_id,true)
  if(found.length!==1)return missing('project_id',found.length?'请选择具体项目。':'没有找到可见的项目，请核对项目名称。',found.map(choice))
  d.project_id=found[0].id
}
function requestImpact(d,ctx){
  const {u,scope,now,s}=ctx
  const admin=allowed(u,B,H)
  if(d.employee_id&&d.employee_id!==u.id&&['请假','加班'].includes(d.kind))permit(admin)
  if(d.apply_id)permit(scope.requests.some(r=>r.id.toLowerCase()===d.apply_id.toLowerCase()))
  if(['报销','坏账减免'].includes(d.kind))permit(admin)
  const rows=scope.requests.filter(r=>(!d.apply_id||r.id.toLowerCase()===d.apply_id.toLowerCase())&&
    (!d.kind||r.kind===d.kind)&&(!d.employee_id||r.by===d.employee_id)&&(!d.project_id||r.data.project_id===d.project_id))
  const candidates=rows.filter(r=>r.status==='审批中'||r.kind==='报销'&&r.status==='已通过'&&!r.paid)
  if(d.apply_id&&!candidates.length)return {reply_to_user:'这张单据与指定条件不符或已处理完毕，不再重复测算。',link:'approval'}
  const projected=!d.apply_id&&!!d.amount&&['报销','坏账减免'].includes(d.kind)&&!d.employee_id
  if(!projected&&candidates.length!==1){
    return missing('apply_id',candidates.length?'有多笔符合条件的单据，请选择一笔预演。':'没有匹配的在审或待支付单据。请提供单号，或明确项目与假设金额。',
      candidates.map(r=>({id:r.id,name:who(scope,r.by)+' · '+r.kind+' · '+r.id})))
  }
  const r=projected?undefined:candidates[0],kind=r?.kind||d.kind
  const p=scope.projects.find(p=>p.id===(r?.data.project_id||d.project_id))
  const impact={scenario:kind,apply_id:r?.id,project_id:p?.id,at:cn(now),read_only:true}
  if(r){
    d.apply_id=r.id
    impact.current=r.status
    if(p)d.project_id=p.id
  }
  const lines=[(r?r.kind+' · '+r.id+' · '+r.status:'假设情景 · '+kind)+(p?' · '+p.name:'')]
  const step=r?.status==='审批中'&&r.chain?.[r.step+1]
  if(step)lines.push('本节点同意后仍须后续审批，以下按最终通过测算。')
  if(kind==='加班'){
    permit(admin||r.by===u.id)
    const minutes=r.data.minutes,before=balance(s,r.by,day(now)).comp
    check(Number.isSafeInteger(minutes)&&minutes>0,'缺少可核实的加班时长，无法计算。')
    Object.assign(impact,{minutes,before,after:before+minutes})
    lines.push(who(scope,r.by)+' 可增加调休 '+duration(minutes)+'（'+minutes+' 分钟）。',
      '可用调休 '+duration(before)+' → '+duration(before+minutes)+'，已扣除冻结时长。')
  }else if(kind==='报销'||kind==='坏账减免'){
    permit(admin)
    if(!r&&!p)return missing('project_id','请指定测算的项目。',scope.projects.map(choice))
    const amount=r?r.data.amount:money(d.amount)
    check(Number.isSafeInteger(amount)&&amount>0,'请先核对申请金额。')
    if(d.apply_id&&d.amount!=null)check(amount===money(d.amount),'假设金额与原单金额不同，请核对单据。')
    impact.amount=amount
    if(kind==='报销'){
      lines.push((r?.status==='已通过'?'此单已通过，当前待打款。':'终审通过后进入待打款，')+'审批本身不改变已入账成本。实际打款 '+yuan(amount)+' 后，净现金流减少 '+yuan(amount)+'。')
      if(p){
        const f=p.flow
        Object.assign(impact,{cost_before:f.cost,cost_after:f.cost+amount})
        lines.push('项目成本 '+yuan(f.cost)+' → '+yuan(f.cost+amount)+'。')
        if(f.gross!=null&&p.contract){
          Object.assign(impact,{gross_before:f.gross,gross_after:f.gross-amount})
          lines.push('预计毛利 '+yuan(f.gross)+' → '+yuan(f.gross-amount)+'。')
        }else lines.push('当前没有适用的合同毛利。')
      }else lines.push('计入公司公共费用，不分摊至项目。')
    }else{
      check(p&&!internal(p),'请先核对客户项目。')
      const id=r?.data.bill_id||d.bill_id
      const bills=p.plan.filter(b=>b.due&&outstanding(b)>0&&(!id||b.id===id||b.name===id))
      if(bills.length>1)return missing('bill_id','请选择减免的应收节点。',bills.map(choice))
      check(bills.length===1,'没有可减免的已激活应收节点。')
      const b=bills[0],f=p.flow
      check(amount<=outstanding(b),'减免额超过本期待收 '+yuan(outstanding(b))+'。')
      Object.assign(impact,{outstanding_before:f.outstanding,outstanding_after:f.outstanding-amount,gross_before:f.gross,gross_after:f.gross-amount})
      lines.push(b.name+'减免 '+yuan(amount)+'，预计毛利减少同等金额。','项目待收 '+yuan(f.outstanding)+' → '+yuan(f.outstanding-amount)+'。',
        '预计毛利 '+yuan(f.gross)+' → '+yuan(f.gross-amount)+'。减免不产生银行收款。')
    }
  }else if(kind==='请假'){
    permit(admin||r.by===u.id)
    const days=r.data.segments.map(x=>x.date)
    const busy=scope.projects.filter(p=>p.members.includes(r.by)&&days.some(date=>date>=p.start&&date<=p.end)&&p.stage<5)
    lines.push('请假时长 '+duration(r.data.minutes)+'。',busy.length?'与 '+busy.map(p=>p.name).join('、')+' 的排期重叠。':'可见排期内没有重叠项目。')
  }else if(kind==='立项')lines.push('终审通过后项目进入'+(internal(p||{})?'待排期':'跟进中')+'，此时不计入回款。')
  else lines.push('此类单据暂不支持金额或工时推算，请核对原单与审批流程。')
  return {impact,reply_to_user:lines.join('\n'),link:r?'approval':'projects'}
}

function staffImpact(d,ctx){
  const {scope,now,u}=ctx
  permit(allowed(u,B,H,P))
  const dates=interval(d),leave=d.scenario==='请假替补'
  const from=dates?.from||day(now)
  if(!dates&&!d.days)return missing('from','请补充需要核对的日期或起止日期，例如“下周一到下周三”。')
  let to=dates?.to
  if(d.days!=null){
    check(Number.isInteger(+d.days)&&d.days>0&&d.days<=62,'请填写 1 至 62 个工作日。')
    let n=0
    for(to=from;n<d.days;to=nextDay(to)){
      check(Date.parse(to)-Date.parse(from)<=92*dayMS,'排期预演一次最多核对 93 天。')
      if(working(to,scope.config))n++
      if(n===+d.days)break
    }
  }
  const w=workload({from,to},ctx).workload
  const affected=[...w.candidates,...w.busy].find(v=>v.id===d.employee_id)
  check(affected,'请指定一名在职实施人员。')
  const candidates=w.candidates.filter(v=>v.id!==d.employee_id)
  const lines=[(!dates?'未指定开始日，暂从今天起按工作日估算。':'')+w.label+' · '+w.days.length+' 个工作日。']
  lines.push(affected.name+' · '+(affected.conflict_days.length?'已占用 '+affected.conflict_days.join('、')+'。':'所选工作日暂无冲突。'))
  if(affected.projects.length)lines.push('受影响项目 · '+affected.projects.join('、')+'。')
  if(leave||affected.conflict_days.length)lines.push(candidates.length?'全程可替补 · '+candidates.map(x=>x.name+'（'+x.id+'）').join('、')+'。':'暂无全程空闲的实施人员。')
  lines.push('按排期和已批请假核对。受限事项仅显示占用，实际替补前还需核实技能及行程。')
  return {reply_to_user:lines.join('\n'),impact:{scenario:d.scenario,from,to,employee_id:d.employee_id,
    affected:affected.projects,conflicts:affected.conflict_days,candidates:candidates.map(choice),at:cn(now)},link:'projects'}
}
function terminateImpact(d,ctx){
  const {scope,s,u,now}=ctx
  permit(allowed(u,B,H,P))
  const p=scope.projects.find(p=>p.id===d.project_id)
  const assets=s.assets.filter(a=>a.project_id===p.id)
  const bills=s.projects.find(v=>v.id===p.id).plan.filter(b=>outstanding(b)>0)
  const requests=s.requests.filter(r=>r.data.project_id===p.id&&unsettled(r))
  const tasks=scope.assignments.filter(t=>t.project_id===p.id&&!t.finished)
  const steps=[]
  if(p.stage<1||p.stage>4)steps.push('当前阶段为'+p.status+'，不适用提前终止流程。')
  if(requests.length)steps.push('先处理 '+requests.length+' 笔待审核或打款单据。')
  if(assets.length)steps.push('核对并归还 '+assets.length+' 台在途设备，跟进仓管质检。')
  if(bills.length)steps.push('与财务核对应收结清情况'+(p.plan?'，尚有 '+yuan(bills.reduce((n,b)=>n+outstanding(b),0)):'')+'。')
  if(!steps.length)steps.push('未发现阻碍，可由老板核对终止原因后另行发起。')
  if(tasks.length)steps.push('另请复查 '+tasks.length+' 项未完成的可见协作任务。')
  return {reply_to_user:[p.name+' · 提前终止前的处理顺序',...steps.map((x,i)=>(i+1)+'. '+x)].join('\n'),
    impact:{scenario:'提前终止',project_id:p.id,steps,at:cn(now)},link:'projects'}
}
const scenarioKinds=['审批','提前终止','人员排期','请假替补']
export const decisionReads=['impactPreview','dataSource','changeSummary','managementBrief']
export async function decisionResult(action,d,ctx){
  const {scope,u,now}=ctx
  const projectChoice=matchProject(d,scope,d.scenario==='提前终止')
  if(projectChoice)return projectChoice
  if(action==='dataSource'&&d.subject==='管理')return managementEvidence(ctx,interval(d))
  if(action==='dataSource')return sourceDetail(d,ctx)
  if(action==='changeSummary')return changes(d,ctx)
  if(action==='managementBrief'){
    permit(allowed(u,B,H))
    check(!d.project_id,'管理汇报按公司汇总，项目请用项目综合汇报。')
    const range=interval(d)
    const brief=managementTable(ctx,range)
    const file=d.format?reportData({...d,topic:'管理'},ctx).download:undefined
    return {management:{at:cn(now),range:range?.label||'累计',count:brief.rows.length},
      reply_to_user:['公司管理汇报 · '+textTime(now),...brief.lines].join('\n'),download:file,link:'home'}
  }
  check(scenarioKinds.includes(d.scenario||'审批'),'请一次只预演一项决策。未办理任何操作。')
  const staffing=['人员排期','请假替补'].includes(d.scenario)
  if(staffing)permit(allowed(u,B,H,P))
  if(d.employee_id||staffing){
    const list=scope.users.filter(v=>staffing?allowed(v,I):allowed(u,B,H)||v.id===u.id||scope.requests.some(r=>r.by===v.id))
    if(d.employee_id&&!staffing&&!allowed(u,B,H)&&['请假','加班'].includes(d.kind))permit([u.id,u.name].includes(d.employee_id))
    const matches=d.employee_id?resolveEntity(list,d.employee_id):list
    if(!d.employee_id||matches.length!==1)return missing('employee_id','请指定员工姓名或工号。',matches.map(employee))
    d.employee_id=matches[0].id
  }
  const result=staffing?staffImpact(d,ctx):d.scenario==='提前终止'?terminateImpact(d,ctx):requestImpact(d,ctx)
  if(result.impact){
    result.impact.read_only=true
    result.reply_to_user='只读预演 · 未更改业务记录\n'+result.reply_to_user
  }
  return result
}
