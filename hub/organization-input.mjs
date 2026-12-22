import {B,H,S,W,P,I,allowed,permit,day,nextDay} from './core.mjs'
import {countValue} from './agenda.mjs'
import {handoverCheck} from './organization.mjs'
import {interval,periodFor} from './business-input.mjs'
import {resolveEntity} from './agent-entities.mjs'

const rolesOf=q=>{
  const list=[]
  for(const [role,re] of [[B,/老板|总经理|ROLE_BOSS/i],[H,/财务|人事|ROLE_HR_FIN/i],[S,/销售|ROLE_SALES/i],
    [P,/项目经理|项目部|ROLE_PM/i],[W,/仓管|仓库管理员|仓储|ROLE_WAREHOUSE/i],[I,/实施|ROLE_IMPL/i]])
    if(re.test(q))list.push(role)
  return list
}
const deptFor={[B]:'总经办',[H]:'人事财务部',[S]:'销售部',[P]:'项目部',[W]:'仓储部',[I]:'实施部'}
const idPattern=/\b[A-Za-z]{1,10}[-_]?\d{1,12}\b/
const query=/离职(?:清点|前|检查|待办)|交接前|交接检查|交接清单|待交接|无人负责|无人接手|没人负责|未交接|有谁接手|需要交接|需要移交|交接情况|名下有哪些业务/
const newHire=/入职|新员工(?:叫|姓名|编号|，|：)|(?:创建|新增|开通|添加|新建)(?:一名|一个|员工|新|登录|工作台|公司|的)*(?:账号|员工|账户)/
const stop=/停用|禁用账号|冻结账号|关闭账号/
const assignment=/代理给|交给|移交(?:给)?|交接给|转给|接手人[是为：:\s]*|交由|代理人[是为：:\s]*|由(?=.{1,18}(?:接手|代理|接收|接任|代办))/
const read=q=>query.test(q)||/交接|离职|停用|调岗|代理/.test(q)&&
  /检查|先查|查询|查看|看看|核查|盘点|有哪些|还有什么|哪些工作|哪些业务|什么需要|能否|如果|会影响|要离职了|离职的话|可不可以|需要什么|会怎样|[吗呢？?]$/.test(q)
function operation(q){
  if(/(?:解除|撤销|取消|结束|停止).{0,16}代理/.test(q))return '解除代理'
  if(/设置代理|代理审批|长假代理|工作代理|审批代理|代办审批|.{1,12}代理[。！]?$|代理人|代理给|(?:代理|代替).{1,12}(?:审批|工作|待办)|由.{1,14}代理/.test(q))return '设置代理'
  if(newHire.test(q))return '入职'
  if(/调岗|调任|调到|转岗|岗位改|变更角色|修改角色|改为(?:项目经理|仓管|销售|实施|人事财务)/.test(q))return '调岗'
  if(/离职|离司/.test(q))return '离职交接'
  if(stop.test(q))return '停用'
  if(/工作交接|交接工作|业务交接|移交工作|交接全部|(?:他|她)的(?:全部)?(?:工作|业务)(?:交给|移交|转给)|客户.{0,10}项目.{0,8}(?:交给|移交|转给)|全部业务.{0,6}(?:交给|移交|转给)/.test(q))return '工作交接'
}
function mentioned(s,q){
  const text=q.toUpperCase(),items=[]
  for(const v of s.users){
    const index=text.indexOf(v.id.toUpperCase())
    if(index>=0&&!/[A-Z0-9_-]/.test(text[index-1]||'')&&!/[A-Z0-9_-]/.test(text[index+v.id.length]||''))items.push({word:v.id,index})
    else if(q.includes(v.name))items.push({word:v.name,index:q.indexOf(v.name)})
  }
  return [...new Set(items.sort((a,b)=>a.index-b.index).map(x=>x.word))]
}
export function orgInput({q,s,context:c,selection,attachment,expectedAction,now}){
  if(selection||attachment||expectedAction||/经验案例|发布.{0,5}(?:规则|文档)|制度|离职流程|入职流程|入职时间|已离职|离职记录|如何申请|怎么申请|谁审批|入职多久|入职日期/.test(q))return
  // Retain the existing device-only reminder command.
  if(/离职/.test(q)&&/发起|登记|提醒|通知/.test(q)&&!/全部|停用|完整|正式/.test(q)&&!assignment.test(q)&&!read(q.replace('离职清点','离职')))return
  // A reason is free text. Names, roles or dates in it are never instructions.
  const memo=q.match(/(?:变更说明|原因|事由|说明|备注|因为)[为是：:\s]*(.+)$/)
  if(memo&&memo.index>0)q=q.slice(0,memo.index).trim()
  const prior=c?.action==='organization'&&c.pending?c.fields:null
  const checked=c?.action==='handoverCheck'&&!c.missing?.length&&/[他她](?:的|本人)|这位员工|该员工/.test(q)?c.fields?.target_user_id:undefined
  const people=mentioned(s,q)
  if(read(q)&&!/(?:谁|有人)(?:能|可以).{0,4}(?:替|代理|代班)/.test(q)){
    const target=people[0]||q.match(idPattern)?.[0]
    return {action:'handoverCheck',fields:target?{target_user_id:target}:/无人负责|无人接手|没人负责|全公司|全员|全局/.test(q)?{}:{select_person:true},decisionRead:true}
  }
  const chosen=operation(q)
  const continuing=prior&&!/^(?:查|看看|查询|帮我查|我的|我想|确认|请假|打卡|申请|新增|审批|取消)|报销|合同|知识库/.test(q)&&
    (people.length||/交给|改为|改成|工号|姓名|部门|岗位|角色|接手|代理|^20\d\d-|下周|明天|今天|从|至/.test(q)||rolesOf(q).length||q.match(idPattern)||prior.operation==='入职'&&c.missing?.includes('employee_name')&&/^[\u4e00-\u9fa5·]{2,5}$/.test(q))
  if(!chosen&&!continuing)return
  if(/不要|不用|不能|别再|不想|暂不|先不|不需要|不打算|先别|如果|假如|是否|如何|怎么办|可以吗|怎么做|取消(?!代理)/.test(q)&&!(chosen==='解除代理'&&/^取消/.test(q)))
    return {action:'handoverCheck',fields:people[0]?{target_user_id:people[0]}:{},decisionRead:true}
  const op=chosen||prior.operation
  const reuse=prior?.operation===op&&(!chosen||/改成|改为|改到|换成|刚才|还是/.test(q))
  const d=reuse?structuredClone(prior):{operation:op}
  const set=(k,v)=>{if(v)d[k]=v}
  if(op==='入职'){
    set('target_user_id',q.match(/(?:工号|员工编号|账号为|员工编号为)[是为叫：:\s]*([A-Za-z0-9_-]{1,40})/)?.[1]||q.match(idPattern)?.[0])
    const name=q.match(/(?:姓名|员工叫|名字|[，,]\s*叫)[为是叫：:\s]*([\u4e00-\u9fa5·]{2,12}?)(?=工号|入职|[，、,。\s]|$)/)?.[1]||
      q.match(/^(?:(?:请|帮我|为|给)\s*)*(?:新员工|员工)?([\u4e00-\u9fa5·]{2,5}?)(?:办理)?入职/)?.[1]||
      q.match(/(?:给|为)(?:新员工|员工)?([\u4e00-\u9fa5·]{2,5}?)(?:办理入职|入职|开通账号|创建账号)/)?.[1]||
      q.match(/(?:入职|新员工|添加员工|新增员工|创建员工)[，,:：\s]*(?:[a-z0-9_-]+\s+)?([\u4e00-\u9fa5·]{2,6}?)(?=工号|[，、,。\s]|$)/i)?.[1]||
      (reuse&&c.missing?.includes('employee_name')&&!rolesOf(q).length&&q.match(/^[\u4e00-\u9fa5·]{2,5}$/)?.[0])
    if(name&&!/^(新?员工|员工入职|新员工入职|员工办理|新员工办理|入职|账号|办理|我要|我想|帮我|我要办理|申请|我想办理|给新员工|工号|销售部|人事财务部|实施部|项目部|仓管)$/.test(name))d.employee_name=name
  }else{
    // A single personnel change has one principal. Only infer a second
    // employee when a directional phrase identifies the successor.
    const pair=op==='设置代理'&&q.match(/^(.+?)(?:代理|代替)(.+?)(?:的?审批|的?工作|的?待办)/)
    const reverse=pair&&mentioned(s,pair[1]).length===1&&mentioned(s,pair[2]).length===1&&!/设置|安排|指定/.test(pair[1])
    const pieces=reverse?[pair[2],pair[1]]:q.split(assignment)
    const from=mentioned(s,pieces[0])[0]||pieces[0].match(idPattern)?.[0]||checked
    const to=pieces.length>1&&(mentioned(s,pieces[1])[0]||pieces[1].match(idPattern)?.[0])
    const adding=reuse&&d.target_user_id&&people.length===1&&!pieces[1]&&(c.missing?.includes('successor_id')||/改成|改为|接手/.test(q))
    const unclear=people.length>2||people.length===2&&(!to||!from)
    if(unclear){
      delete d.target_user_id
      delete d.successor_id
    }else{
      if(!adding)set('target_user_id',from)
      if(pieces.length>1||adding)delete d.successor_id
      set('successor_id',to||(adding?people[0]:undefined))
    }
    if(op==='解除代理')delete d.successor_id
  }
  if(['入职','调岗'].includes(op)){
    const clause=q.split(assignment)[0].replace(/[，,。；;]?(?:原来|之前|原先)的?(?:岗位|工作|角色)\s*$/,'')
    const job=clause.split(/(?:岗位(?:权限)?|角色|担任|职务|调为|调到|调任|调整为|改为|转到|转岗到|调岗到)[是为：:\s]*/).at(-1)
    const dept=clause.match(/(?:部门|调到|加入|入职到|调入|转到|调岗到|调往)[是为：:\s]*([\u4e00-\u9fa5]{1,12}部|总经办)/)?.[1]||
      clause.match(/人事财务部|销售部|财务部|项目部|实施部|仓储部|总经办/)?.[0]
    // Only role labels can confer permissions. Incidental mentions such as
    // “老板同意” or “协助财务” cannot become additional roles on the card.
    const labels=(job===clause?clause:job.split(/[，,。；;]|负责|协助|由|汇报给|配合/)[0])
      .split(/兼任|兼|和|及|与|[，,。；;、/+\s]+/).filter(v=>
        /^(?:老板|总经理|人事财务|人事|财务|销售|项目经理|实施|仓管|仓库管理员|仓储|ROLE_[A-Z_]+)(?:专员|人员|工程师|经理|部)?$/i.test(v))
    const jobs=rolesOf(labels.length?labels.join('、'):job===clause&&dept&&/^(?:人事财务|销售|财务|项目|实施|仓储)部$/.test(dept)?dept:'')
    if(jobs.length)d.roles=jobs
    else if(job!==clause)d.roles=[]
    set('dept',dept||(!reuse||!d.dept||op==='调岗'?deptFor[jobs[0]]:undefined))
  }
  if(op==='设置代理'){
    const dates=q.match(/20\d\d-\d\d-\d\d/g)
    if(dates?.length>=2){d.from=dates[0];d.to=dates[1]}
    else{
      const range=interval(periodFor(q,day(now)))
      if(range){
        d.from=range.from
        d.to=range.to
        const duration=q.match(/([一二两三四五六七八九十\d]{1,3})\s*(?:个)?(星期|周|天)/)
        if(duration&&!/到|至|~|—/.test(q)){
          const days=countValue(duration[1])*(duration[2]==='天'?1:7)
          if(days>0&&days<=366)d.to=nextDay(d.from,days-1)
          else delete d.to
        }
      }
    }
  }
  set('reason',memo?.[1])
  return {action:'organization',fields:d,draft:true}
}

const labels={operation:'操作',target_user_id:'员工工号',employee_name:'姓名',dept:'部门',roles:'岗位',
  successor_id:'接手人员',from:'代理开始日期',to:'代理结束日期'}
const option=v=>({id:v.id,name:v.name+' · '+v.dept+' · '+v.id})
export function orgResult(action,d,{s,u,now}){
  permit(allowed(u,B,H))
  const inspect=action==='handoverCheck'
  const active=s.users.filter(v=>!v.disabled)
  const missing=(key,text,choices=[])=>({missing_slots:[key],reply_to_user:text,choices,choiceSlot:key,link:'organization',
    ...!inspect?{form:action,need_human_confirm:false}:{}})
  function identify(key,people){
    const matches=resolveEntity(people,d[key])
    if(matches.length!==1)return missing(key,matches.length?'有重名员工，请核对姓名和工号。':'没有找到匹配的员工，请核对工号。',matches.map(option))
    d[key]=matches[0].id
  }
  if(d.target_user_id&&d.operation!=='入职'){
    const pick=identify('target_user_id',inspect?s.users:active)
    if(pick)return pick
  }
  if(inspect&&d.select_person&&!d.target_user_id)return missing('target_user_id','请核对要检查的员工姓名或工号。',active.map(option))
  if(inspect)return handoverCheck(s,u,now,d.target_user_id)
  const op=d.operation
  if(!op)return missing('operation','请说明要办理入职、调岗、交接、停用账号，还是设置或解除代理。')
  if(op!=='入职'&&!d.target_user_id)return missing('target_user_id','请指定要办理的员工。',active.filter(v=>v.id!==u.id&&(allowed(u,B)||!allowed(v,B,H))).map(option))
  if(op!=='入职'){
    const v=active.find(v=>v.id===d.target_user_id)
    permit(v&&v.id!==u.id&&(allowed(u,B)||!allowed(v,B,H)))
    if(['调岗','设置代理','工作交接','离职交接','停用'].includes(op)){
      const choices=active.filter(person=>person.id!==v.id)
      if(d.successor_id){
        const pick=identify('successor_id',choices)
        if(pick)return pick
      }else if(op==='设置代理')return missing('successor_id','请指定同岗位代理人。',choices.filter(a=>a.roles.some(k=>v.roles.includes(k))).map(option))
      else if(op!=='调岗'||d.roles){
        const {handover:w}=handoverCheck(s,u,now,v.id)
        const c=w.counts
        const needed=[]
        for(const [key,role] of [['customers',S],['sales',S],['managed',P],['assigned',I]])
          if(c[key]&&(op!=='调岗'||!d.roles.includes(role)))needed.push(role)
        if(!w.blockers.length&&(needed.length||op!=='调岗'&&(c.initiated||c.work||c.alloc))){
          const candidates=choices.filter(a=>needed.every(k=>a.roles.includes(k)))
          return missing('successor_id','尚有正式业务待交接。'+(c.customers?'客户 '+c.customers+'，':'' )+'项目 '+w.items.length+'，未结应收 '+c.bills+'，协作任务 '+c.work+'。'+
            (candidates.length?'请指定接手人。':'请先安排具备相应岗位的在职接手人。'),candidates.map(option))
        }
      }
    }
    if(op==='解除代理'){
      const jobs=s.delegations.filter(a=>a.principal===v.id&&!a.revoked&&a.to>=day(now))
      if(jobs.length>1&&!d.delegation_id)return missing('delegation_id','请选择要解除的代理时间段。',jobs.map(a=>({id:a.id,name:a.from+' 至 '+a.to+' · '+a.agent})))
    }
  }
  const required=op==='入职'?['target_user_id','employee_name','dept','roles']:op==='设置代理'?['from','to']:
    op==='调岗'&&(!d.dept||d.roles?.length===0)?['roles']:[]
  const missing_slots=required.filter(k=>!d[k]?.length)
  const reply_to_user=missing_slots.length?'请补充'+missing_slots.map(k=>labels[k]).join('、')+'。':'已整理组织变更，请核对员工、岗位与交接范围。'
  return {form:action,reply_to_user,missing_slots,need_human_confirm:false}
}
