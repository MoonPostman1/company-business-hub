import {B,H,P,S,W,allowed,internal,visible,check,choice,cn,day,dayMS,datetime,hash,hm,nextDay,notify,number,permit,time,working,yuan} from './core.mjs'
import {attendanceWindow} from './attendance.mjs'
import {outstanding,periodTotals} from './projects.mjs'
import {taskView} from './tasks.mjs'

// A recipient label restricts the audience of a particular business event.
// It never grants access to a project, the underlying record or another inbox.
export const alertRules={
  signin:['上班未签到',['本人'],30,'分钟后',0,180],
  schedule:['请假与排期冲突',['项目经理','老板'],7,'天内',0,60],
  progress:['现场进度未更新',['项目经理','老板'],3,'天未更新',1,90],
  budget:['项目成本预警',['项目经理','人事财务','老板'],90,'% 预算',1,100],
  contact:['客户跟进到期',['负责销售'],0,'天前',0,30],
  receivable:['应收到期及逾期',['负责销售','人事财务','老板'],3,'天前',0,90],
  asset:['设备超期或验收待还',['持有人','项目经理','仓管'],0,'天宽限',0,30],
  payout:['报销通过未打款',['人事财务'],48,'小时后',1,720],
  approval:['审批等待超时',['当前审批人'],24,'小时后',1,720],
  task:['协作任务临期及超时',['任务负责人','交办人'],0,'天前',0,30],
  stock:['耗材库存不足',['仓管']]
}
export const frequencies=['每天','每周','仅一次']
const settings=(s,id)=>s.subscriptions?.find(row=>row.id===id)||{id,revision:0,rules:{},snoozes:{}}
const org=s=>settings(s,'company')
const mine=(s,u)=>settings(s,'user:'+u.id)
const defaultQuiet=['20:00','09:00']
const quietAt=([a,b],h)=>a<b?h>=a&&h<b:a>b&&(h>=a||h<b)
const rolesFor={项目经理:P,人事财务:H,老板:B,负责销售:S,仓管:W}
const receives=(u,recipient)=>!rolesFor[recipient]||allowed(u,rolesFor[recipient])
const userName=(s,id)=>s.users.find(v=>v.id===id&&!v.disabled)?.name||'待核实'
const ruleKeys=Object.keys(alertRules)
const personalRule=(u,rule)=>alertRules[rule][1].some(label=>receives(u,label))

export function reminderSettings(s,u){
  const company=org(s),personal=mine(s,u)
  const format=(record,admin)=>({
    revision:record.revision,quiet:record.quiet||(admin?defaultQuiet:[]),
    rules:ruleKeys.filter(k=>admin||personalRule(u,k)).map(key=>{
      const [label,roles,base,unit,min,max]=alertRules[key],policy=company.rules[key],own=record.rules[key]
      return {key,label,enabled:own?.enabled!==false,frequency:own?.frequency||(admin?'每天':'跟随公司'),
        not_before:own?.not_before||'00:00',earliest:[own?.not_before,policy?.not_before].filter(Boolean).sort().at(-1),
        threshold:policy?.threshold??base,unit,min,max,...admin?{roles,recipients:policy?.recipients??roles}:
          {companyEnabled:policy?.enabled!==false,companyFrequency:policy?.frequency||'每天'}}
    })
  })
  return {personal:format(personal,false),companyQuiet:company.quiet||defaultQuiet,
    ...allowed(u,B)?{company:format(company,true)}:{}}
}

// Re-evaluated both for the current user's list and at delivery. No stored
// copies of application text, leave reasons, GPS or personal preferences.
export function attentionFor(s,u,now,mayReview,tasks=taskView(s,u,now)){
  const today=day(now),stamp=cn(now),uid=u.id,company=org(s),personal=mine(s,u)
  const threshold=key=>company.rules[key]?.threshold??alertRules[key][2]
  const out=[]
  const add=(rule,ref,recipient,kind,detail,advice,priority,target,ready=true,type='工作提醒')=>{
    if(!recipient)return
    const policy=company.rules[rule],own=personal.rules[rule]
    const labels=(Array.isArray(recipient)?recipient:[recipient]).filter(Boolean)
    if(!labels.length)return
    const offered=policy?.recipients||alertRules[rule][1]
    const id=hash(JSON.stringify([uid,rule,ref])).slice(0,32)
    const until=personal.snoozes[id]
    const enabled=policy?.enabled!==false&&own?.enabled!==false&&labels.some(label=>offered.includes(label))
    const frequency=frequencies[Math.max(0,frequencies.indexOf(policy?.frequency),frequencies.indexOf(own?.frequency))]
    const earliest=[own?.not_before,policy?.not_before].filter(Boolean).sort().at(-1)
    out.push({id,rule,kind,detail,advice,priority,...target,enabled,ready,type,frequency,earliest,
      ...until?{until,snoozed:until>stamp}:{}})
  }
  if(u.disabled)return []
  const window=attendanceWindow(s,uid,today)
  if(window&&hm(stamp.slice(11))>=hm(window.expectedIn)+threshold('signin')&&stamp.slice(11)<window.expectedOut&&
    !s.clock.some(r=>r.uid===uid&&r.date===today&&r.kind==='签到')&&
    !s.requests.some(r=>r.by===uid&&r.kind==='补签'&&r.status==='审批中'&&r.data.date===today&&r.data.kind==='签到')){
    add('signin',today,'本人','请核对今日签到','应签到时间 '+window.expectedIn+'，暂未找到签到记录','核对考勤或补签',1,{link:'attendance'})
  }
  const projects=new Map(s.projects.map(p=>[p.id,p]))
  const manager=p=>p?.manager===uid&&allowed(u,P)
  const finance=allowed(u,H)&&'人事财务',boss=allowed(u,B)&&'老板'
  const personalSales=owner=>uid===owner&&allowed(u,S)&&'负责销售'
  const warehouse=allowed(u,W)&&'仓管'
  for(const p of s.projects){
    if(p.stage>=6)continue
    const owner=userName(s,p.owner),pm=userName(s,p.manager)
    const target={project_id:p.id,project:p.name,owner:pm,link:'projects'}
    const lead=manager(p)&&'项目经理'
    if(p.stage===3&&p.start&&p.start<=today&&(lead||boss)){
      const last=s.progress.filter(x=>x.project_id===p.id&&x.at<=now).reduce((a,x)=>Math.max(a,x.at),0)
      const base=last&&day(last)>p.start?day(last):p.start
      if(nextDay(base,threshold('progress'))<=today&&p.progress<100)
        add('progress',[p.id,base],[lead,boss],'现场进度未更新',(last?'最近汇报 ':'计划开工 ')+base+'，当前进度 '+p.progress+'%','请项目经理核实现场进展',3,target)
    }
    if(p.stage===3&&(lead||boss)&&p.start&&p.end&&p.end>=today){
      for(const r of s.requests){
        if(r.kind!=='请假'||r.status!=='已通过'||!p.members.includes(r.by))continue
        const days=(r.data.segments||[]).filter(x=>x.date>=today&&x.date>=p.start&&x.date<=p.end&&x.date<=nextDay(today,threshold('schedule'))&&working(x.date,s.config))
        if(days.length){
          const dates=days.length===1?days[0].date:days[0].date+' 等 '+days.length+' 个排期日'
          const detail=lead?userName(s,r.by)+' 在 '+dates+' 有已批请假':dates+' 存在排期冲突'
          add('schedule',[p.id,r.id],[lead,boss],'排期冲突',detail,'核实可用人员，协调排期',1,target)
        }
      }
    }
    if(internal(p)&&p.budget>0&&(lead||finance||boss)){
      const cost=periodTotals(s.events.filter(x=>x.project_id===p.id)).cost
      if(cost*100>=threshold('budget')*p.budget)
        add('budget',[p.id,p.budget,cost>p.budget],[lead,finance,boss],cost>p.budget?'预算超支':'接近预算',
          '已发生成本 '+yuan(cost)+'，核定预算 '+yuan(p.budget)+'，占 '+(cost*100/p.budget).toFixed(1)+'%','复核后续支出和预算',cost>p.budget?1:3,target)
    }
    for(const b of p.plan||[]){
      if(!b.due||outstanding(b)<=0||b.due>nextDay(today,threshold('receivable')))continue
      const late=b.due<today
      add('receivable',[p.id,b.id,b.due,late],[personalSales(p.owner),finance,late&&boss],b.name+(late?'已逾期':'即将到期'),
        b.due+' 到期，待收 '+yuan(outstanding(b)),late?'核对最近催收和到账记录':'与客户确认付款时间',late?1:4,
        {...target,owner,bill_id:b.id,link:'finance'},true,'应收')
    }
  }
  for(const c of s.customers){
    if(c.owner!==uid||!c.next_contact||c.next_contact>nextDay(today,threshold('contact')))continue
    add('contact',[c.id,c.next_contact],personalSales(c.owner),c.next_contact<=today?'客户跟进到期':'即将跟进客户',
      c.company+' · '+c.name+' · 约定 '+c.next_contact,'联系客户并记录下次跟进时间',c.next_contact<today?1:3,{customer_id:c.id,link:'crm'})
  }
  for(const a of s.assets){
    if(a.status!=='外借')continue
    const p=projects.get(a.project_id)
    const late=!!a.due&&nextDay(a.due,threshold('asset'))<today
    if(!late&&p?.stage!==5)continue
    add('asset',[a.sn,a.project_id,a.holder,a.due,late],[uid===a.holder&&'持有人',manager(p)&&'项目经理',warehouse],
      late?'借用超期':'验收后待归还',a.name+' '+a.sn+(late?' · 计划归还 '+a.due:' · 项目已验收'),'核对设备归还和质检进度',late?1:3,
      {asset_sn:a.sn,...p&&visible(p,u)?{project_id:p.id,project:p.name}:{},owner:userName(s,a.holder),link:'warehouse'},true,'归库')
  }
  if(warehouse)for(const m of s.stock){
    const left=m.qty-m.reserved
    if(left<=0||left<m.min_stock)add('stock',m.id,warehouse,'库存不足',m.name+' · 可用 '+left+(m.min_stock!=null?'，安全库存 '+m.min_stock:''),
      '核对库存和补货安排',2,{sku:m.id,link:'warehouse'})
  }
  for(const r of s.requests){
    const review=mayReview(r,u,s,now)
    const unpaid=finance&&r.kind==='报销'&&r.status==='已通过'&&!r.paid&&r.chain.some(k=>allowed(u,k)||k==='@'+uid)
    if(!review&&!unpaid)continue
    const at=r.history?.findLast(h=>h.result==='同意')?.at??r.at
    const rule=review?'approval':'payout',hours=Math.floor((now-at)/3600000)
    const late=hours>=threshold(rule)
    add(rule,[r.id,r.step,at],review?'当前审批人':finance,review?(late?'审批等待超时':'待我审批'):(late?'报销打款超时':'待打款'),
      userName(s,r.by)+' · '+r.kind+' · '+cn(at).replace('T',' ')+(late?' 起已等待 '+hours+' 小时':''),
      review?'核实单据并处理当前审批节点':'核实付款并登记凭证',late?1:4,{request_id:r.id,link:'approval'},late)
  }
  for(const t of tasks){
    if(t.finished)continue
    const soon=t.due.slice(0,10)<=nextDay(today,threshold('task'))
    if(!soon&&!t.pending)continue
    const issuer=uid===t.issuer
    const kind=t.change?t.change.type+'待审批':t.status==='待核验'?'任务待核验':t.overdue?'任务逾期':
      t.status==='阻塞'?'任务阻塞':t.status==='待接收'?'任务待接收':t.due_today?'任务今日到期':soon?'任务即将到期':'任务待跟进'
    add('task',[t.id,t.due,t.overdue],issuer?'交办人':'任务负责人',kind,t.title+' · 截止 '+t.due.replace('T',' '),
      t.waiting||(issuer?'查看进展或核验结果':'核实进展并反馈'),t.overdue?0:t.pending?2:3,
      {owner:t.assignee_name,task_id:t.id,project_id:t.project?t.project_id:undefined,project:t.project,link:'assignments'},
      soon&&(t.pending||t.overdue)&&!t.waiting)
  }
  return out.sort((a,b)=>Number(!!a.snoozed)-Number(!!b.snoozed)||a.priority-b.priority||a.id.localeCompare(b.id))
}

export function sendAttention(s,now,mayReview){
  const clock=cn(now),company=org(s)
  if(quietAt(company.quiet||defaultQuiet,clock.slice(11)))return
  const last=new Map()
  for(const msg of s.messages)if(msg.attention_id)last.set(msg.attention_id,msg.at)
  for(const u of s.users){
    if(u.disabled)continue
    const personal=mine(s,u)
    if(personal.quiet&&quietAt(personal.quiet,clock.slice(11)))continue
    for(const row of attentionFor(s,u,now,mayReview)){
      if(!row.enabled||row.snoozed||!row.ready||row.earliest&&clock.slice(11)<row.earliest)continue
      const at=last.get(row.id)
      if(at!=null&&!(row.until&&cn(at)<row.until)){
        if(row.frequency==='仅一次'||day(at)===day(now)||row.frequency==='每周'&&now-at<7*dayMS)continue
      }
      const key='alert-'+row.id+'-'+day(now)+(row.until?'-'+row.until:'')
      notify(s,[u.id],row.type,[row.project,row.kind].filter(Boolean).join(' · '),row.detail+'。'+row.advice+'。',now,key,
        {attention_id:row.id,...row.task_id?{task_id:row.task_id}:{}})
    }
  }
}

export function updateSubscription({s,u,d,now},mayReview){
  const admin=choice(d.scope||'personal',['company','personal'],'设置范围')==='company'
  permit(!admin||allowed(u,B))
  const record=structuredClone(admin?org(s):mine(s,u))
  check(d.revision==null||Number(d.revision)===record.revision,'提醒设置已变化，请重新核对。',409)
  const operation=choice(d.operation,['规则','免打扰','稍后提醒','恢复提醒'],'提醒操作')
  const data={target:admin?'全公司':u.name+'（仅本人）',operation,revision:record.revision}
  if(operation==='免打扰'){
    hm(d.quiet_start);hm(d.quiet_end)
    record.quiet=[d.quiet_start,d.quiet_end]
    data.quiet=d.quiet_start===d.quiet_end?'取消此范围的免打扰':record.quiet.join(' 至 ')+(d.quiet_start>d.quiet_end?'（跨天）':'')
  }else if(operation==='规则'){
    const key=choice(d.rule,ruleKeys,'提醒类别')
    const [label,roles,,unit,min,max]=alertRules[key]
    permit(admin||personalRule(u,key))
    const rule=record.rules[key]??={}
    data.topic=label
    if(d.enabled!=null){
      check(typeof d.enabled==='boolean','请选择开启或关闭提醒。')
      rule.enabled=d.enabled
      data.delivery=d.enabled?'开启':'关闭'
    }
    if(d.frequency!=null){
      rule.frequency=choice(d.frequency,admin?frequencies:[...frequencies,'跟随公司'],'提醒频率')
      data.frequency=rule.frequency
    }
    if(d.not_before!=null){
      check(typeof d.not_before==='string','请选择当天最早提醒时间。')
      hm(d.not_before)
      rule.not_before=d.not_before
      data.earliest=d.not_before==='00:00'?'未限制':d.not_before+' 后且满足提醒条件时'
    }
    if(d.threshold!=null){
      permit(admin)
      check(unit,'此类提醒使用库存台账的安全库存。')
      rule.threshold=number(d.threshold,'预警条件',min,max)
      data.condition=rule.threshold+' '+unit
    }
    if(d.recipients!=null){
      permit(admin)
      check(Array.isArray(d.recipients)&&d.recipients.length&&d.recipients.every(x=>roles.includes(x)),'只能选用该规则已授权的业务接收范围。')
      rule.recipients=[...new Set(d.recipients)]
      data.audience=rule.recipients.join('、')
    }
    check(data.delivery||data.frequency||data.condition||data.audience||data.earliest,'请指定要修改的提醒设置。')
  }else{
    permit(!admin)
    const row=attentionFor(s,u,now,mayReview).find(x=>x.id===d.event_id)
    check(row,'该事项已处理或不在你的清单内，请刷新。',409)
    data.event_id=row.id
    data.topic=[row.project,row.kind,row.detail].filter(Boolean).join(' · ')
    if(operation==='稍后提醒'){
      const until=datetime(d.until)
      check(row.enabled&&row.ready,'当前提醒未启用或未达到提醒条件，请重新查看工作清单。',409)
      check(time(until)>now&&time(until)-now<=31*dayMS,'请选择未来 31 天内的提醒时间。')
      record.snoozes[row.id]=until
      data.until=until
    }else{
      check(row.snoozed,'这条提醒已经恢复，请刷新。',409)
      delete record.snoozes[row.id]
    }
  }
  for(const [key,until] of Object.entries(record.snoozes))if(time(until)<now-dayMS)delete record.snoozes[key]
  record.revision++
  record.at=now
  const rows=s.subscriptions??=[]
  const i=rows.findIndex(r=>r.id===record.id)
  if(i<0)rows.push(record)
  else rows[i]=record
  return {title:(admin?'公司':'个人')+'提醒设置',status:'已更新',data,
    warning:admin?'只调整授权范围内的自动站内提醒，不改变业务审批和访问权限。':
      '受公司规则和免打扰时间约束。到时重新核实，已处理事项不再提醒。'}
}
