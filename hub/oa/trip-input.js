import {labels} from './trip.js'
import {today} from './expense.js'
import {requireFact} from './oa-records.js'

const plus=(day,n)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10)
const pad=n=>String(n).padStart(2,'0')
const number=s=>Number(s.replace('两','二').replace(/[一二三四五六七八九十]/g,c=>'〇一二三四五六七八九十'.indexOf(c)))
function dates(s,day){
  s=s.replace(/(\d)\s+(?=[年月日号])/g,'$1').replace(/([年月])\s+(?=\d)/g,'$1')
  let year=day.slice(0,4),month
  const out=[]
  for(const m of s.matchAll(/(?:(\d{4})[-年/.])?(\d{1,2})[-月/.](\d{1,2})[日号]?|(?:至|到|[-~～])\s*(\d{1,2})[日号]/g)){
    if(m[1])year=m[1]
    if(m[2])month=pad(m[2])
    if(month)out.push(year+'-'+month+'-'+pad(m[3]||m[4]))
  }
  if(out.length)return out
  let week=0
  for(const w of s.matchAll(/(下下|下|本|这)?(?:周|星期)([一二三四五六日天])/g)){
    if(w[1])week=w[1].startsWith('下')?w[1].length:0
    const n='一二三四五六日'.indexOf(w[2].replace('天','日'))
    out.push(plus(day,7*week+n-(new Date(day).getUTCDay()+6)%7))
  }
  if(!out.length)for(const m of s.matchAll(/今天|明天|后天/g))out.push(plus(day,['今天','明天','后天'].indexOf(m[0])))
  return out
}
const set=(v,key,val)=>{if(val!==undefined)v[key]=val.trim()}
function extract(s,day,old){
  const v={}
  const d=dates(s.replace(/[-+]?\d+\.\d{1,2}\s*元/g,'').replace(/(每晚|预算|交通|住宿|往返|单价)(?:改为|改成|[：:])?\s*\d+\.\d{1,2}/g,''),day)
  requireFact(d.length<=2,'检测到多个日期，请按单程往返分别填写出发和返回日期。')
  if(d.length===1&&/返回|返程|回程/.test(s)&&!/(出发|启程)/.test(s))v.end_date=d[0]
  else {set(v,'start_date',d[0]);set(v,'end_date',d[1])}
  const duration=s.match(/(\d+|[一二两三四五六七八九十])天/)
  const nights=s.match(/(\d+|[一二两三四五六七八九十])晚(?!上)/)
  if(nights)v.nights=String(number(nights[1]))
  if(/当天往返|当日往返/.test(s))v.end_date=v.start_date||old.start_date
  if(duration&&(v.start_date||old.start_date)&&Number.isFinite(Date.parse(v.start_date||old.start_date))){
    const end=plus(v.start_date||old.start_date,number(duration[1])-1)
    requireFact(!v.end_date||end===v.end_date,'所写天数与起止日期冲突，请重新核对。')
    v.end_date=end
  }
  const explicit=s.match(/从([\p{Script=Han}]{2,8}?)(?:出发|直飞|飞往|飞|前往|去|到|至|坐|乘)/u)
  const route=s.match(/(?:从|^|[，,。\s日号])([\p{Script=Han}]{2,6}?)(?:出发)?(?:直飞|飞往|飞|前往|去|到|至|→|-)(?=[\p{Script=Han}])/u)
  if(route&&!/周|申请|出差|我要|帮我|明天|后天|下周|乘坐|坐高铁|飞机|高铁|往返|星期/.test(route[1]))v.origin=route[1].replace(/^从/,'')
  if(explicit)v.origin=explicit[1]
  const dest=s.match(/(?:目的地(?:城市)?(?:改成|改为|是|为)?[：:]?\s*|飞往|飞(?!机)|前往|去|到(?!周|星期|下周|本周)|至(?!周|星期|下周|本周)|→)([\p{Script=Han}]{2,10}?)(?=出差|见|拜访|开会|参加|洽谈|谈|对接|走访|调研|培训|办|考察|往返|坐|乘|[一二两三四五六七八九十]天|[，,。\s、；\d]|$)/u)
  if(dest&&!/^(?:周|下周|本周|星期|明天|后天|今天|飞机|高铁|出差)/.test(dest[1]))v.destination=dest[1]
  if(!v.destination)set(v,'destination',s.match(/(?:^|[，,\s])([\p{Script=Han}]{2,5})出差/u)?.[1]?.replace(/^(?:请|请帮我|帮我|我要|我想|办理|安排|新建|申请|发起|提交|填写|准备|创建|帮忙)+$/,'')||undefined)
  if(!v.destination)set(v,'destination',s.match(/(?:申请出差|出差申请)[，,：:]\s*([\p{Script=Han}]{2,6})(?=[，,。]|$)/u)?.[1]?.replace(/^(飞机|高铁|其他|按制度|拜访客户|出差|明天|后天|下周.*)$/,'')||undefined)
  const flight=/飞机|机票|航班|飞往|直飞|飞(?!机)/.test(s)
  const rail=/高铁|动车/.test(s)
  requireFact(!(rail&&flight),'请先确定一种往返方式，混合交通请选其他并填往返总额。')
  if(flight||rail||/交通方式.*其他|自驾|^其他$/.test(s))v.transport_mode=flight?'飞机':rail?'高铁':'其他'
  set(v,'purpose',s.match(/(?:事由|目的(?!地))\s*(?:改成|改为|是|为|[：:])?\s*([^，,。\n]+)/)?.[1]??
    s.match(/(?:拜访(?!对象)|见客户|洽谈|参加|考察|调研|走访|开会|项目验收|商务谈判|对接|培训)[^，,。\n]*/)?.[0])
  set(v,'visit_target',s.match(/拜访对象(?:改为|改成|是|[：:])?\s*([^，,。\n]+)/)?.[1]??s.match(/(?:拜访|走访)([^，,。]+?)(?=洽谈|沟通|讨论|谈|[，,。]|$)/)?.[1])
  const visit=s.match(/(?:^|[，,。\s])去([\p{Script=Han}A-Za-z0-9]{2,25}?(?:公司|科技|电子|集团|银行|工厂|医院|中心|大学))((?:洽谈|谈|商谈|沟通|讨论)[^，,。\n]+)/u)
  if(visit){
    v.visit_target??=visit[1]
    v.purpose??='拜访'+visit[1]+visit[2]
  }
  set(v,'over_standard_reason',s.match(/(?:超标(?:说明|原因)|住宿原因)(?:改为|改成|是|[：:])?\s*(.+)/)?.[1])
  for(const [k,re] of Object.entries({
    lodging_per_night:/(?:每晚|住宿(?:单价|费)?|酒店)(?:改成|改为|按|为|[：:])?(?:每晚)?\s*([-+]?\d[\d.]*)\s*(?![\d.晚天])/,
    transport_budget:/(?:往返(?:交通|机票|高铁)?(?:预算|总额|合计)?|机票往返|(?<!市内)交通预算)(?:改成|改为|按|为|[：:])?\s*([-+]?\d[\d.]*)/,
    local_transport_budget:/(?:市内交通|市内车费)(?:费|预算)?(?:改成|改为|按|为|[：:])?(?:共|合计)?\s*([-+]?\d[\d.]*)/
  }))set(v,k,s.match(re)?.[1])
  for(const [k,label] of Object.entries(labels)){
    const line=s.split('\n').find(l=>l.trim().startsWith(label+'：')||l.trim().startsWith(label+':'))
    if(line&&!/[，,]/.test(line))v[k]=line.trim().slice(label.length+1).trim().replace(/元$/,'')
  }
  if(!v.lodging_per_night)set(v,'lodging_per_night',s.match(/(\d+(?:\.\d+)?)\s*元(?:每晚|一晚|\/晚)/)?.[1])
  if(/住宿(?:改为|恢复|按)(?:制度|标准)/.test(s)){v.lodging_per_night='';v.over_standard_reason=''}
  const amounts=[...s.matchAll(/(\d+(?:\.\d+)?)\s*元/g)].map(m=>m[1])
  const matched=[v.lodging_per_night,v.local_transport_budget,v.transport_budget]
  requireFact(amounts.every(x=>matched.includes(x)),'未能核对全部金额，请按“住宿单价：700”“往返交通预算：3000”“市内交通预算：450”分行填写。')
  requireFact(!/(?:商务舱|头等舱|一等座|单程\d|单程\s+\d|每日\d|每天\d|[0-9],\d{3})/.test(s),'请通过出差申请表核对席别及金额，交通请填写往返总额和市内合计。')
  return v
}

export function tripInput(s,previous,day=today()){
  if(s.startsWith('新建出差申请｜'))s=s.replaceAll('｜','\n')
  if(s.startsWith('新建出差申请\n')){
    const input={}
    for(const line of s.split('\n').slice(1).filter(l=>l.trim())){
      const key=Object.keys(labels).find(k=>line.trim().startsWith(labels[k]+'：'))
      requireFact(key&&!Object.hasOwn(input,key),'申请字段有误或重复，请重新填写。')
      input[key]=line.trim().slice(labels[key].length+1).trim()
    }
    return {input,fresh:true}
  }
  if(/核对制度|制度原文|能住|住宿标准|住宿.{0,14}(?:吗|多少)|查.{0,6}申请|申请.{0,6}(?:状态|进度)|怎么填|怎么算|报销|查单|查询|查看(?!草稿)|审批进度|审批状态|撤回|统计|汇报|TR-|EX-|制度怎么|标准是|能住多少|多少钱一晚|报多少|审批到|什么标准|怎么申请|如何申请/.test(s))return
  const start=/申请.{0,40}从[\p{Script=Han}]{2,6}(?:飞往|飞|前往|乘高铁)|往返.{0,24}申请|申请.{0,24}往返|出差申请|申请.{0,6}出差|差旅申请|出差预算|出差.{0,10}(?:搞定|办理|安排|申请)|去.{2,8}出差|出差.{0,20}(?:飞机|高铁)/u.test(s)
  if(!start&&!previous)return
  if(!start&&/^(?:确认|同意|直接提交|不要提交|别提交)/.test(s))return
  const fresh=!previous||/新建|重新申请|另.{0,2}趟|再申请/.test(s)
  const old=fresh?{}:previous
  const patch=extract(s,day,old)
  if(!start&&!Object.keys(patch).length&&!old.destination&&/^(?:北京|上海|广州|深圳|杭州|南京|成都|武汉|西安|重庆|天津|苏州|长沙|郑州|济南|合肥|福州|厦门|青岛|大连|宁波|沈阳|[\p{Script=Han}]{2,8}市)$/u.test(s))patch.destination=s
  if(!start&&!Object.keys(patch).length&&!/重新核对|查看草稿/.test(s)){
    if(/改成|改为|调整|修改|补充|预算|住宿|交通|超标|元/.test(s))requireFact(false,'未能确定要修改的字段，请按“住宿单价：700”等格式填写。')
    return
  }
  const input={...old}
  const changed=k=>patch[k]!==undefined&&patch[k]!==old[k]
  if(changed('origin')||changed('destination')||changed('transport_mode'))delete input.transport_budget
  if(changed('destination')||changed('lodging_per_night'))delete input.over_standard_reason
  if(changed('destination')){delete input.lodging_per_night;delete input.visit_target}
  if(changed('start_date')||changed('end_date')){delete input.nights;delete input.local_transport_budget}
  return {fresh,input:{...input,...patch}}
}
