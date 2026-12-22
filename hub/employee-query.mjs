import {B,H,allowed,check,cn,date,day,duration,nextDay,owns,permit,working} from './core.mjs'
import {attendanceWindow,balance,punchStatus,report} from './attendance.mjs'

const clockWords=/签到|签退|打卡|出勤|考勤|迟到|早退|缺签|缺卡|未签|没签|漏签|到岗|上班了|到公司|没来|打过卡|打了卡|外勤情况|出外勤/
const groupWords=/员工|同事|全员|所有人|全体|全公司|公司|团队|各部门|部门|谁|哪些人|几个人|多少人|人员|大家|名单|花名册/
const personWords=/工作情况|人员情况|员工情况|员工信息|个人情况|基本信息|员工档案|名下|负责|参与|跟进|项目|设备|借用|持有|资产|报销|申请情况|请假|休假|年假|调休|加班|补签|假期|在干什么/
const read=/查|看|检索|搜索|统计|情况|记录|时间|明细|几点|几时|多少|哪些|谁|有没|是否|是不是|不是|怎么没|了没|了嘛|了吗|签到没|签退没|打卡没|签过|签了|打过卡|打了卡|没[有签打]|未[签打]|[吗呢嘛？?]|迟到|早退|缺签|缺卡|漏签|出勤|考勤|到岗/
const selfWords=/我(?:自己|本人|的|今天|昨天|有没|是否|签|打|本月)|本人|自己/
const policy=/政策|制度|规则|规定|标准|怎么申请|如何申请|怎么打卡|如何打卡|怎么签到|如何签到|需要什么|怎么处理|员工.{0,8}几次|每月可以|能不能|可以.{0,6}几次/
const allWords=/全员|所有人|所有员工|全体|全公司|公司全|各部门|大家|全部员工/
const normalize=s=>s.normalize('NFKC').replace(/\s/g,'').toUpperCase()
const briefName=p=>p.name+'（'+p.dept+' · '+p.id+'）'

function periodOf(q,today){
  const dates=[...q.matchAll(/(?<!\d)(?:(20\d\d)[年./-])?(\d{1,2})[月./-](\d{1,2})[号日]?/g)]
  if(dates.length){
    const format=([,y,m,d])=>date((y||today.slice(0,4))+'-'+m.padStart(2,'0')+'-'+d.padStart(2,'0'))
    const from=format(dates[0])
    const endDay=q.match(/[至到~](\d{1,2})[号日]/)?.[1]
    const to=dates[1]?format(dates[1]):endDay?date(from.slice(0,8)+endDay.padStart(2,'0')):from
    return {from,to}
  }
  const month=q.match(/(?:(20\d\d)[年-])?(\d{1,2})月|(?:20\d\d)-\d\d(?!-)/)
  if(month||/本月|这个月|上个?月|当月|这月/.test(q)){
    const m=month?(month[2]?(month[1]||today.slice(0,4))+'-'+month[2].padStart(2,'0'):month[0]):
      /上个?月/.test(q)?nextDay(today.slice(0,8)+'01',-1).slice(0,7):today.slice(0,7)
    const from=date(m+'-01')
    return {from,to:nextDay(nextDay(from,32).slice(0,8)+'01',-1)}
  }
  if(/上周|这周|本周|上星期|本星期|这星期/.test(q)){
    const from=nextDay(today,-((new Date(today).getUTCDay()+6)%7)-(/上周|上星期/.test(q)?7:0))
    return {from,to:nextDay(from,6)}
  }
  const recent=q.match(/(?:最近|近)(\d{1,3}|一|三|七|两)天/)
  if(recent){
    const n=Number(recent[1])||({一:1,两:2,三:3,七:7})[recent[1]]
    check(n&&n<=366,'请提供一年内的查询范围。')
    return {from:nextDay(today,1-n),to:today}
  }
  const offset=q.match(/前天|昨天|昨日|今天|今日|现在|目前|刚才|实时|明天/)?.[0]
  if(offset){
    const from=nextDay(today,({前天:-2,昨天:-1,昨日:-1,明天:1})[offset]||0)
    return {from,to:from}
  }
}

function filterOf(q){
  if(/没(?:有)?签退|未签退|未打下班卡/.test(q))return '未签退'
  if(/没(?:有)?签(?:到)?|未签到|未打卡|没(?:有)?打卡|没到岗|没来/.test(q))return '未签到'
  if(/缺签|漏签|缺卡/.test(q))return '缺签'
  if(/迟到/.test(q))return '迟到'
  if(/早退/.test(q))return '早退'
  if(/请假|休假/.test(q))return '请假'
  if(/外勤/.test(q))return '外勤'
  if(/加班/.test(q))return '加班'
  if(/已签到|签到了|谁签了|签过到|打过卡|打了卡|打卡的人|谁.*上班了/.test(q))return '已签到'
  return ''
}

// Resolve the employee from the local directory, never from model-supplied
// identifiers. Employee lookups cannot turn into a clock-in or CRM write.
export function employeeRoute(text,s,u,today,context){
  const q=normalize(text)
  const prev=context?.action==='staff'?context.fields:null
  const people=s.users.filter(x=>!x.disabled)
  const refs=new Set(q.match(/[A-Z0-9_-]+/g)||[])
  const byId=people.filter(p=>refs.has(normalize(p.id)))
  const named=byId.length?byId:people.filter(p=>q.includes(normalize(p.name)))
  const depts=[...new Set(people.map(p=>p.dept).filter(Boolean))].sort((a,b)=>b.length-a.length)
  const dept=depts.find(k=>q.includes(normalize(k)))
  const team=groupWords.test(q)||!!dept
  const mine=(selfWords.test(q)||/^我(?:刚|是|刚才|现在|想查我)|我的/.test(q))&&!named.length&&!team
  const admin=allowed(u,B,H)
  const other=named.some(p=>p.id!==u.id)
  const typo=!!prev&&/钱到(?:了|没|吗|嘛|呢|[?。]|$)/.test(q)&&!/回款|打款|报销|到账|款项|转账|付款|钱到账/.test(q)
  const clock=clockWords.test(q)||typo
  if(/导出|下载|发票夹|出差申请|原OA|课堂OA/.test(q))return
  if(!named.length&&!mine&&!prev&&/(?:几点|何时|什么时候).{0,6}(?:上班|下班|算迟到|算早退)|(?:上班|下班).{0,5}(?:时间|几点)|(?:忘签|漏签).{0,5}(?:怎么办|几次|规定)/.test(q))return {action:'policyQuery',fields:{}}
  if(/日报|月报|总表/.test(q)&&!named.length&&!dept&&!/今日|今天|实时|最新|昨天|本月|上个?月|全员|员工/.test(q))return
  if(policy.test(q)&&clock)return {action:'policyQuery',fields:{}}
  if(policy.test(q)||/客户建档|为.+立项|新建客户|客户姓名|录入客户|客户档案|查询客户|转交给|交给/.test(q))return
  if(clock&&/代签|代打卡|替.+(?:签到|签退|打卡)|帮.+(?:签到|签退|打卡)/.test(q)&&other&&!/查|看|问/.test(q))
    return {action:'staff',fields:{issue:'不能替其他员工打卡。可以按姓名查询已登记的考勤记录。'}}
  if(!other&&!team&&/^(?:我|帮我|请帮我|给我)?(?:要|想|现在|申请|我要|办理|开始|去)?(?:上班|下班|定位|外勤|内勤)?(?:打卡|签到|签退)[吧！!。]*$/.test(q))return
  if(!other&&!team&&/补签|请假申请|申请加班/.test(q)&&!/记录|有谁|哪些人/.test(q))return
  if(!typo&&named.length&&/钱到|款到|到账/.test(q))return {action:'staff',fields:{issue:'你想核对签到记录，还是报销打款？请说明要查的业务。'}}
  const specific=!!named.length||!!dept||/员工|工号|同事|花名册|人员名单/.test(q)
  const shortFollow=prev&&(/^(?:那|再查|看看|换成|查一下)?(?:他|她|他们|她们)?(?:昨天|昨日|前天|今天|今日|上周|本周|这周|上月|上个月|本月|这个月|现在|刚才|实时|重新查|再查一次|未签|签了|几点|几时|哪几个人|谁|还有谁|其他人|全公司|全员|[\d年./月日-]+)?(?:呢|吗|的呢)?[?。!]*$/.test(q)||
    /^(?:那)?[他她]/.test(q)&&personWords.test(q))
  const subject=personWords.test(q)
  const explicit=clock&&(read.test(q)||specific||team||typo||/日报|月报|总表|实时|现在/.test(q))
  const roster=specific&&!mine&&(subject||read.test(q)||/花名册|员工|名单|工号/.test(q)||named.length||dept)
  if(!explicit&&!roster&&!shortFollow&&!(team&&/请假|休假|加班|外勤|在岗/.test(q)))return
  if(!clock&&!specific&&!shortFollow&&/项目|库存|客户|回款|流程|制度|报销/.test(q))return
  if(!clock&&!subject&&/客户|回款|余额|资金|合同|立项|审批|出差|发票/.test(q))return
  if(!named.length&&!team&&/申请|帮我|我要|记一笔/.test(q)&&!read.test(q)&&!typo)return
  const managerScope=team||other
  permit(admin||!managerScope)

  const period=periodOf(q,today)||(/月报/.test(q)?periodOf('本月',today):null)
  const from=period?.from||prev?.from||today
  const to=period?.to||prev?.to||from
  const profile=!clock&&!/请假|休假|加班|调休|年假|补签/.test(q)&&(specific&&!prev||/员工情况|概况|设备|资产|工作|项目|在干什么|个人情况|基本信息|档案|负责|名下|报销/.test(q))
  const fields={from,to,filter:filterOf(q),typo,profile}
  const choose=(updated={})=>({action:'staff',fields:{...fields,...updated}})
  if(from>today)return choose({issue:'这个日期还没到，暂无可核对的打卡记录。'})
  if(/工号/.test(q)&&!byId.length&&/[A-Z0-9]{2,}/.test(q.replace(/20\d\d-\d\d-\d\d/g,'')))
    return choose({issue:'未匹配到该员工工号，请确认当前账本中的姓名或工号。'})
  const matching=dept?named.filter(p=>p.dept===dept):named
  if(named.length&&!matching.length)return choose({issue:'该姓名与部门不匹配，请核对姓名或工号。'})
  if(matching.length>1){
    if(new Set(matching.map(x=>x.name)).size===1)return choose({candidates:matching.map(x=>x.id)})
    return choose({ids:matching.map(x=>x.id)})
  }
  if(matching.length)return choose({employee_id:matching[0].id})
  if(dept)return choose({dept})
  if(mine)return choose({employee_id:u.id})
  if(/(?:他|她)(?:的|呢|今天|昨天|几|签|还|在)/.test(q)&&!prev?.employee_id&&!team)
    return choose({issue:'要查哪位员工？请提供姓名或工号。'})
  // A name which is absent from the ledger must not fall back to the last
  // employee, or to a company-wide answer.
  const prefix=q.split(/签到|签退|考勤|打卡|迟到|早退|到岗|出勤|请假|漏签|缺卡|补签|加班|调休|年假|信息|情况/)[0]
    .replace(/(?:20\d\d[年./-])?\d{1,2}[月./-]\d{1,2}[日号]?|(?:最近|近)\d+天|(?:20\d\d年)?\d{1,2}月/g,'')
    .replace(/请帮我|帮忙|麻烦|帮我|查一查|看一下|查一下|查询|查看|看看|统计|检索|搜索|我想知道|我想问|我想|请问|给我|员工|同事|前天|昨天|今天|今日|昨日|本周|这周|上周|本月|上个?月|这个月|这月|现在|实时|目前|刚才|到底|已经|有没有|是否|几点|怎么|不是|一下|查|看|请|的|那|还|没|未|都|[?。！!，,]/g,'')
  if(!shortFollow&&!/谁|大家|公司|所有|全员|人员|全体|多少|几个|哪些|外勤|内勤|上班|下班|历史|最近|本日|每个|全部|名单|汇总|这个|刚刚|正常|还有|有几|哪几|全勤|截止|最新|整天|异常|各位|早上|下午|上午|打过|准时|有哪|小时|^他|^她/.test(prefix)&&
    (/^[\u4e00-\u9fff]{2,5}$/.test(prefix)||/^[A-Z]+\d+$/.test(prefix)))
    return choose({issue:'没有匹配到员工，请提供当前账本中的姓名或工号。'})
  if(!allWords.test(q)&&prev&&!/员工|同事|公司|团队|部门|人员|所有人|其他人/.test(q)){
    if(prev.employee_id&&!/谁|哪些人|多少人/.test(q))return choose({employee_id:prev.employee_id})
    if(prev.dept)return choose({dept:prev.dept})
    if(prev.ids)return choose({ids:prev.ids})
  }
  if(!admin)return choose({employee_id:u.id})
  return choose()
}


const matchFilter={
  已签到:r=>r.signins,未签到:r=>r.missingIn,未签退:r=>r.missing>r.missingIn,
  缺签:r=>r.missing,迟到:r=>r.late,早退:r=>r.early,外勤:r=>r.outside,
  请假:r=>r.leave.length,加班:r=>r.extra
}

function dailyPunch(s,person,when,kind,now){
  const window=attendanceWindow(s,person.id,when)
  const punch=s.clock.find(c=>c.uid===person.id&&c.date===when&&c.kind===kind)
  if(punch){
    const at=(punch.stamp.startsWith(when)?'':'次日 ')+punch.stamp.slice(-5)
    const where=punch.project_id?'外勤':punch.status==='已补签'?'':'内勤'
    return [at,punch.status==='已补签'?punch.status:punchStatus(punch,window),where].filter(Boolean).join(' · ')
  }
  if(!working(when,s.config))return '休息日'
  if(!window)return '已请假'
  const point=kind==='签到'?window.expectedIn:window.expectedOut
  if(cn(now)<when+'T'+point)return (kind==='签到'&&point>'08:30'?'已请假 · ':'')+'未到'+kind+'时间'
  const pending=s.requests.some(r=>r.kind==='补签'&&r.by===person.id&&r.status==='审批中'&&r.data.date===when&&r.data.kind===kind)
  return pending?'补签待批':'暂无'+kind+'记录'
}

// Shared by the conversational tool and the live attendance panel. Use the
// current ledger snapshot, not the immutable report sent at 09:00.
export function staffSnapshot(s,u,d,now){
  const manager=allowed(u,B,H)
  permit(manager||d.employee_id===u.id)
  const {employee_id,dept,ids,from}=d
  const to=d.to>day(now)?day(now):d.to
  const selected=s.users.filter(p=>!p.disabled&&(manager||p.id===u.id)&&(!employee_id||p.id===employee_id)&&
    (!dept||p.dept===dept)&&(!ids||ids.includes(p.id)))
  check(selected.length,'没有找到匹配的在职员工，请核对姓名、部门或工号。')
  const single=!!employee_id,perDay=from===to
  const period=perDay?from:from+' 至 '+to
  const scope=single?briefName(selected[0]):dept|| (ids?'指定员工':'全公司')
  const people=new Map(selected.map(p=>[p.id,p]))
  const stats=report({...s,users:selected},from,now,to)
  const rows=stats.map(r=>{
    const person=people.get(r.uid)
    return {...r,dept:person.dept,
      inText:perDay?dailyPunch(s,person,from,'签到',now):r.signins+' 次',
      outText:perDay?dailyPunch(s,person,from,'签退',now):r.signouts+' 次'}
  })
  const filter=!single&&Object.hasOwn(matchFilter,d.filter)?d.filter:''
  const matches=filter?rows.filter(matchFilter[filter]):rows
  matches.sort((a,b)=>b.signins-a.signins||a.uid.localeCompare(b.uid))
  const totals={count:rows.length,signed:rows.filter(r=>r.signins).length,late:rows.filter(r=>r.late).length,
    missing:rows.filter(r=>r.missingIn).length,off:rows.filter(r=>r.leave.length).length}
  return {scope,period,at:cn(now),perDay,single,filter,totals,rows:matches}
}

function profile(s,u,p,now,q){
  const lines=[]
  if((allowed(u,B)||u.id===p.id)&&!/调休|年假|假期/.test(q)){
    const projects=s.projects.filter(x=>owns(x,p)&&x.stage>0&&x.stage<6)
    const assets=s.assets.filter(x=>x.holder===p.id)
    const pending=s.requests.filter(r=>r.by===p.id&&r.status==='审批中')
    lines.push('在办项目 '+projects.length+' 个'+(projects.length?'，'+projects.map(x=>x.name+' '+x.progress+'%').join('、'):''))
    lines.push('名下设备 '+assets.length+' 件'+(assets.length?'，'+assets.map(x=>x.name+' '+x.sn).join('、'):''))
    lines.push('在审申请 '+pending.length+' 笔'+(pending.length?'，'+pending.map(r=>r.kind).join('、'):''))
  }
  if(/调休|年假|假期|余额/.test(q)){
    const b=balance(s,p.id,day(now))
    lines.push('当前可用调休 '+duration(b.comp)+'，剩余年假 '+duration(b.annual))
  }
  return lines
}

export function employeeQuery(d,{s,u,now,q}){
  if(d.issue)return {reply_to_user:d.issue,fields:{},missing_slots:['employee_id']}
  if(d.candidates&&!d.employee_id){
    permit(allowed(u,B,H))
    return {reply_to_user:'有同名员工，请根据部门和工号选择。',missing_slots:['employee_id'],
      choices:s.users.filter(p=>!p.disabled&&d.candidates.includes(p.id)).map(p=>({id:p.id,name:briefName(p)}))}
  }
  const staff=staffSnapshot(s,u,d,now)
  const {scope,period,perDay,single,filter,totals:t,rows}=staff
  const lines=[]
  if(d.typo)lines.push('按刚才的考勤问题，我把“钱到”理解为“签到”。')
  if(single){
    const r=rows[0]
    lines.push(scope+' · '+period)
    if(perDay)lines.push((r.signins?'已签到 '+r.inText:r.inText)+'。'+(r.signouts?'已签退 '+r.outText:r.outText)+'。')
    else lines.push('签到 '+r.signins+' 次，签退 '+r.signouts+' 次，迟到 '+r.late+' 次，早退 '+r.early+' 次，缺签 '+r.missing+' 次。')
    if(r.leave.length||/请假|休假/.test(q))lines.push('已批请假 '+(r.leave.join('、')||'无')+'。')
    if(r.extra||/加班/.test(q))lines.push('已批加班 '+r.extra+' 次，合计 '+duration(r.minutes)+'。')
    if(d.profile||/调休|年假|假期/.test(q))lines.push(...profile(s,u,s.users.find(p=>p.id===r.uid),now,q))
  }else{
    lines.push(scope+' · '+period+' · 共 '+t.count+' 人')
    if(perDay){
      lines.push('已签到 '+t.signed+' 人，其中迟到 '+t.late+' 人。应签到未签 '+t.missing+' 人，已批请假 '+t.off+' 人。')
      const signed=rows.filter(r=>r.signins)
      if(!filter&&signed.length&&signed.length<=6)lines.push(signed.map(r=>r.name+' '+r.inText).join('；')+'。')
    }else lines.push('有签到记录 '+t.signed+' 人，迟到 '+t.late+' 人，缺签到 '+t.missing+' 人，已批请假 '+t.off+' 人。')
    if(filter)lines.push(filter+' '+rows.length+' 人'+(rows.length?'，'+rows.slice(0,12).map(r=>r.name).join('、')+(rows.length>12?'等':''):'')+'。')
  }
  return {reply_to_user:lines.join('\n'),staff,link:'attendance'}
}
