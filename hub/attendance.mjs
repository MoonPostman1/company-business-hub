import {B,H,allowed,permit,check,choice,required,lookup,day,cn,hm,time,datetime,date,nextDay,working,duration,employee,notify,owns,active} from './core.mjs'

const shifts=({lunch})=>[['08:30',lunch[0]],[lunch[1],'17:30']]
export function splitLeave(start,end,cfg){
  const a=datetime(start),b=datetime(end)
  check(a<b&&time(b)-time(a)<=366*86400000,'结束时间应晚于开始时间，单次申请最多 366 天。')
  const segments=[]
  for(let d=a.slice(0,10);d<=b.slice(0,10);d=nextDay(d)){
    if(!working(d,cfg))continue
    const ranges=[]
    for(const [lo,hi] of shifts(cfg)){
      const begin=a>d+'T'+lo?a:d+'T'+lo,finish=b<d+'T'+hi?b:d+'T'+hi
      if(begin<finish)ranges.push({from:begin.slice(-5),to:finish.slice(-5),minutes:(time(finish)-time(begin))/60000})
    }
    if(ranges.length)segments.push({date:d,ranges,minutes:ranges.reduce((n,i)=>n+i.minutes,0)})
  }
  const minutes=segments.reduce((n,i)=>n+i.minutes,0)
  check(minutes>0,'所选时间不包含工作时段，请检查午休、周末和假日。')
  return {segments,minutes}
}
function approvedLeave(s,uid){
  return s.requests.filter(r=>r.by===uid&&r.kind==='请假'&&r.status==='已通过')
    .flatMap(r=>r.data.segments.map(x=>({...x,type:r.data.type})))
}
// Subtract all approved ranges, including adjacent or overlapping segments.
export function attendanceWindow(s,uid,date,segments=approvedLeave(s,uid)){
  if(!working(date,s.config))return null
  let remaining=shifts(s.config)
  for(const segment of segments){
    if(segment.date!==date)continue
    for(const {from,to} of segment.ranges){
      remaining=remaining.flatMap(([a,b])=>{
        if(to<=a||from>=b)return [[a,b]]
        const parts=[]
        if(a<from)parts.push([a,from])
        if(to<b)parts.push([to,b])
        return parts
      })
    }
  }
  return remaining.length?{expectedIn:remaining[0][0],expectedOut:remaining.at(-1)[1]}:null
}
export function punchStatus({kind,date,stamp},window){
  if(window&&kind==='签到'&&stamp>date+'T'+window.expectedIn)return '迟到'
  if(window&&kind==='签退'&&stamp<date+'T'+window.expectedOut)return '早退'
  return '正常'
}
const live=r=>!['已驳回','已撤回'].includes(r.status)
export const shift=(stamp,kind)=>kind==='签退'&&stamp.slice(11)<'06:00'?nextDay(stamp.slice(0,10),-1):stamp.slice(0,10)
const pendingPunch=(s,uid,date,kind)=>s.requests.some(r=>r.by===uid&&r.kind==='补签'&&r.status==='审批中'&&r.data.date===date&&r.data.kind===kind)
// The same person can be signing in for today and signing out for yesterday.
// Project only the relevant times, never a previous address or GPS fix.
export function punchSummary(s,uid,now){
  const stamp=cn(now),leaves=approvedLeave(s,uid)
  return ['签到','签退'].map(kind=>{
    const date=shift(stamp,kind)
    const window=attendanceWindow(s,uid,date,leaves)
    const row=s.clock.find(c=>c.uid===uid&&c.date===date&&c.kind===kind)
    const expected=kind==='签到'?window?.expectedIn:window?.expectedOut
    return {kind,date,expected:expected||null,stamp:row?.stamp,
      status:row&&(row.status==='已补签'?row.status:punchStatus(row,window)),
      pending:!row&&pendingPunch(s,uid,date,kind)}
  })
}
export function balance(s,uid,today){
  const u=employee(s,uid)
  let comp=u.initialComp||0,frozen=0,annual=0,used=0
  const workMinutes=540-(hm(s.config.lunch[1])-hm(s.config.lunch[0]))
  for(const r of s.requests.filter(r=>r.by===uid&&live(r))){
    if(r.kind==='加班'&&r.status==='已通过')comp+=r.data.minutes
    if(r.kind==='补签'&&r.data.date.startsWith(today.slice(0,7)))used++
    if(r.kind==='请假'){
      if(r.data.type==='调休'){
        if(r.status==='已通过')comp-=r.data.minutes
        else frozen+=r.data.minutes
      }
      if(r.data.type==='年假')annual+=r.data.segments.filter(x=>x.date.startsWith(today.slice(0,4))).reduce((a,b)=>a+b.minutes,0)
    }
  }
  return {comp:comp-frozen,frozen,annual:Math.max(0,5*workMinutes-annual),workMinutes,quota:3-used}
}
function distance(a,b){
  const rad=Math.PI/180
  return 12742000*Math.asin(Math.min(1,Math.sqrt(Math.sin((a.lat-b.lat)*rad/2)**2+Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin((a.lng-b.lng)*rad/2)**2)))
}
export function gps(d){
  const lat=parseFloat(d.lat),lng=parseFloat(d.lng)
  check([d.lat,d.lng].every(n=>/^-?\d+(\.\d+)?$/.test(String(n)))&&Math.abs(lat)<=90&&Math.abs(lng)<=180&&(lat||lng),'请先授权并获取当前位置。')
  return {lat,lng}
}
export function handover(s,user,at,reason,key){
  const items=s.assets.filter(a=>a.holder===user).map(a=>a.sn+' '+a.name)
  if(items.length)notify(s,[user,H,'ROLE_WAREHOUSE'],'交接',employee(s,user).name+' · '+reason,'请先完成设备交接或归库。'+items.join('、'),at,key)
  return items
}
export function attendance(ctx){
  const {s,u,d,action,now,id,submit,file}=ctx
  const stamp=cn(now),today=day(now)
  if(action==='calendar'){
    permit(allowed(u,H))
    const start=required(d.lunch_start),end=required(d.lunch_end)
    check(hm(start)>510&&hm(end)<1050&&start<end,'午休须在 08:30 至 17:30 之内。')
    const dates=xs=>[...new Set((Array.isArray(xs)?xs:String(xs||'').split(/[\s,，]+/)).filter(Boolean).map(v=>date(v)))].sort()
    const holidays=dates(d.holidays),workdays=dates(d.workdays)
    check(!holidays.some(v=>workdays.includes(v)),'假日和调班日期有重复。')
    const fence=d.radius?{...gps(d),radius:+d.radius}:null
    if(fence)check(Number.isInteger(fence.radius)&&fence.radius>=1&&fence.radius<=50000,'请核对围栏半径。')
    s.config={lunch:[start,end],holidays,workdays,fence}
    return {title:'更新工作日历',data:s.config}
  }
  if(action==='departure'){
    permit(allowed(u,H))
    const target=employee(s,d.target_user_id)
    const items=handover(s,target.id,now,'离职交接',id)
    return {title:'发起离职清点',data:{employee:target.name,items}}
  }
  const get=(day,kind)=>s.clock.find(c=>c.uid===u.id&&c.date===day&&c.kind===kind)
  if(action==='checkin'){
    const kind=choice(d.kind,['签到','签退'],'打卡类型'),date=shift(stamp,kind),coords=gps(d)
    check(!get(date,kind),'该班次已经'+kind+'，请勿重复操作。')
    check(!pendingPunch(s,u.id,date,kind),'该时段有待审批的补签。')
    const p=d.project_id&&lookup(s.projects,d.project_id,'项目')
    if(p)permit(owns(p,u)&&active(p))
    const range=s.config.fence?Math.round(distance(coords,s.config.fence)):null
    if(!p&&range!==null)check(range<=s.config.fence.radius,'当前位置超出内勤围栏。外勤请选实际服务项目。')
    const address=required(d.address,'定位地址')
    const status=punchStatus({kind,date,stamp},attendanceWindow(s,u.id,date))
    const data={uid:u.id,date,kind,stamp,...coords,address,project_id:p?.id||null,range,
      status,is_overtime_eligible:kind==='签退'&&stamp>date+'T17:30'}
    if(d.attachment)data.attachment=file('photo')
    s.clock.push({id,...data})
    return {title:(p?'外勤 · '+p.name:'内勤')+' · '+kind,data,record_id:id,status:data.status,is_overtime_eligible:data.is_overtime_eligible}
  }
  if(action==='attendance'){
    const type=choice(d.apply_type,['补签','加班'],'申请类型'),target=date(d.target_date)
    const reason=required(d.reason,'事由',500)
    check(target<=today,'不能申请未来班次。')
    if(type==='补签'){
      const kind=choice(d.kind,['签到','签退'],'补签类型'),t=hm(d.clock_time)
      const when=(kind==='签退'&&t<360?nextDay(target):target)+'T'+d.clock_time
      check(when<=stamp,'补签时间不能晚于现在。')
      check(!get(target,kind)&&!s.requests.some(r=>r.by===u.id&&r.kind==='补签'&&live(r)&&r.data.date===target&&r.data.kind===kind),'该时段已打卡或正在补签。')
      const {quota}=balance(s,u.id,target)
      check(quota>0,'对应月份的 3 次补签已用完，包含审批中的申请。')
      const p=d.project_id&&lookup(s.projects,d.project_id)
      if(p)permit(owns(p,u))
      return {...submit(type,{kind,date:target,stamp:when,project_id:p?.id||null,reason},[H]),remaining_quota:quota-1}
    }
    const out=get(target,'签退')
    check(out?.stamp>target+'T17:30','未找到 17:30 后的有效签退，请先补签。')
    check(!s.requests.some(r=>r.by===u.id&&r.kind===type&&r.data.date===target&&live(r)),'此班次已经申请了加班。')
    const minutes=(time(out.stamp)-time(target+'T17:30'))/60000
    return submit(type,{date:target,stamp:out.stamp,minutes,reason},[H,B])
  }
  if(action==='leave'){
    const {segments,minutes}=splitLeave(d.start_dt,d.end_dt,s.config)
    const type=choice(d.leave_type,['年假','事假','病假','调休','孕产假'],'假别')
    const bal=balance(s,u.id,today)
    const taken=s.requests.filter(r=>r.by===u.id&&r.kind==='请假'&&live(r)).flatMap(r=>r.data.segments)
    check(!segments.some(a=>taken.some(b=>a.date===b.date&&a.ranges.some(x=>b.ranges.some(y=>x.from<y.to&&x.to>y.from)))),'请假时段重叠，请核对已有申请。')
    if(type==='年假'){
      for(const year of new Set(segments.map(v=>v.date.slice(0,4)))){
        const used=segments.reduce((n,a)=>n+(a.date.startsWith(year)?a.minutes:0),0)
        check(used<=balance(s,u.id,year+'-01-01').annual,'年假额度不足，每年 5 个工作日。请拆分申请。')
      }
    }
    if(type==='调休')check(minutes<=bal.comp,'可用调休仅剩 '+duration(bal.comp)+'，请拆分申请或更换假别。')
    const data={type,reason:required(d.reason,'事由',500),segments,minutes,workMinutes:bal.workMinutes}
    if(d.attachment)data.attachment=file('photo')
    const card=submit('请假',data,[H],type==='孕产假'?'请人事核对有效制度和证明，系统不推定法定天数。':'')
    return {...card,leave_id:id,split_segments:segments,total_hours:minutes/60,comp_balance:balance(s,u.id,today).comp/60}
  }
}
export function approveAttendance(ctx,r){
  const {s,now}=ctx,d=r.data
  if(r.kind==='补签'){
    check(!s.clock.some(x=>x.uid===r.by&&x.date===d.date&&x.kind===d.kind),'已有考勤记录，请驳回。')
    s.clock.push({id:r.id,...d,uid:r.by,status:'已补签',is_overtime_eligible:d.kind==='签退'&&d.stamp>d.date+'T17:30'})
  }
  if(r.kind==='请假'&&d.minutes>d.workMinutes*5)handover(s,r.by,now,'长假交接',r.id+'-handover')
}
export function report(s,period,now,through){
  check(/^20\d\d-\d\d(-\d\d)?$/.test(period),'请指定月份或日期。')
  const first=date(period.length===7?period+'-01':period)
  const today=day(now),cut=cn(now)
  if(through)check(date(through)>=first&&through<=nextDay(first,365),'考勤查询日期范围无效。')
  const inRange=d=>through?d>=first&&d<=through:d.startsWith(period)
  const days=[]
  for(let d=first;d<=today&&inRange(d);d=nextDay(d))days.push(d)
  return s.users.filter(u=>!u.disabled).map(u=>{
    const rows=s.clock.filter(c=>c.uid===u.id&&inRange(c.date))
    const done=s.requests.filter(r=>r.by===u.id&&r.status==='已通过')
    const leaves=approvedLeave(s,u.id).filter(x=>inRange(x.date))
    const extra=done.filter(r=>r.kind==='加班'&&inRange(r.data.date))
    let missing=0,missingIn=0
    const windows=new Map(days.map(d=>[d,attendanceWindow(s,u.id,d,leaves)]))
    for(const [d,window] of windows){
      if(!window)continue
      for(const [kind,point] of [['签到',window.expectedIn],['签退',window.expectedOut]]){
        if(cut<d+'T'+point||rows.some(c=>c.date===d&&c.kind===kind))continue
        missing++
        if(kind==='签到')missingIn++
      }
    }
    const count=fn=>rows.filter(fn).length
    const outside=rows.filter(x=>x.kind==='签到'&&x.project_id)
    const externalMinutes=outside.reduce((n,x)=>{
      const out=rows.find(v=>v.date===x.date&&v.kind==='签退'&&v.project_id===x.project_id)
      return n+(out?Math.max(0,(time(out.stamp)-time(x.stamp))/60000):0)
    },0)
    return {uid:u.id,name:u.name,signins:count(c=>c.kind==='签到'),signouts:count(c=>c.kind==='签退'),missing,missingIn,
      late:count(c=>punchStatus(c,windows.get(c.date))==='迟到'),early:count(c=>punchStatus(c,windows.get(c.date))==='早退'),
      outside:outside.length,externalMinutes,extra:extra.length,minutes:extra.reduce((n,r)=>n+r.data.minutes,0),
      unpaid:leaves.filter(x=>x.type==='事假').reduce((n,r)=>n+r.minutes,0),leave:leaves.map(x=>x.date+' '+x.type+' '+duration(x.minutes))}
  })
}
