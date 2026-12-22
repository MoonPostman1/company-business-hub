// The model may select spans of the current utterance. The clock, policy,
// amounts, approvals and all identifiers are resolved outside the model.
import {tripInput} from './oa/trip-input.js'
import {requireFact} from './oa/oa-records.js'
import {extractJSON} from './harness/extract.mjs'
import {nextDay} from './core.mjs'
import {lookupTrip,restoreTrip} from './trip-recovery.mjs'

const generic=/^(?:客户|客户方|一个客户|客户公司|公司|对方|某客户|未定|未填写|暂无|待定|无|不知道|不清楚|待补充|随便|自行填写|跳过)$/
const edit=/改为|改成|换成|改到|改去|调整为|改一下|变更/
const cityNames='北京|上海|广州|深圳|杭州|南京|成都|武汉|西安|重庆|天津|苏州|长沙|郑州|济南|合肥|福州|厦门|青岛|大连|宁波|沈阳|珠海|东莞|无锡|南昌|昆明|南宁|哈尔滨|长春|贵阳|海口|三亚|兰州|石家庄|太原|佛山|温州|常州|泉州|乌鲁木齐|西宁|呼和浩特|银川|拉萨'
const cityRE=new RegExp('(?:前往|去|直飞|飞往|飞|抵达|到|目的地(?:是|改为|改成)?|→)(?:一趟)?('+cityNames+')')
export const cityIn=q=>q.match(cityRE)?.[1]||q.match(new RegExp(cityNames))?.[0]
export const asksRate=(q,phase)=>/(?:住一晚|住酒店|住宿|酒店|房费|每晚|一晚).{0,14}(?:能报多少|标准是多少|上限|什么标准|多少钱|能住多少|限额|报销标准)|(?:能住多少|住宿标准|出差标准)(?:[?？。]|$)/.test(q)||
  phase==='policy'&&/^P\d+(?:呢|多少)?[？?。]*$/i.test(q)
const fields={origin:'出发城市',destination:'目的城市',purpose:'出差要做的事，保留具体业务目的，不含日期、预算和交通',visit_target:'明确说出的拜访单位或客户名称，不要填“客户”',over_standard_reason:'本人明确给出的住宿超标原因'}
export async function extractSpans(q,missing,{key,provider,meter,runHarness},send=fetch){
  const messages=[{role:'system',content:'你负责解析一趟出差。只从员工本句话中复制连续原文，返回 JSON 对象。字段定义 '+JSON.stringify(fields)+'。只提取本次新增或修改的信息。不得编造、改写、推测、补全或执行操作。没有提及的键省略。'},
    {role:'user',content:JSON.stringify({missing,text:q})}]
  const spans=await extractJSON({provider,key,meter,runHarness},messages,send,300)
  const safe={}
  for(const k of Object.keys(fields)){
    const v=spans?.[k]
    if(typeof v!=='string'||!v.trim()||v.length>120||!q.includes(v)||generic.test(v)||/[\n｜]/.test(v))continue
    if((k==='origin'||k==='destination')&&!/^[\p{Script=Han}]{2,8}市?$/u.test(v))continue
    if(k==='over_standard_reason'&&!/原因|说明|超标|因为/.test(q)&&!missing.includes('超标说明'))continue
    if(k==='purpose'&&/^(?:申请|出差|申请出差|我要申请出差|坐飞机|坐高铁|帮我搞定)$/.test(v))continue
    safe[k]=v.trim()
  }
  return safe
}

export function tripIntent(q,phase){
  if(lookupTrip.test(q)||q===restoreTrip||/^查询撤回结果\s*TR-\d/i.test(q))return true
  if(asksRate(q,phase)||phase==='policy'&&cityIn(q)&&q.length<7)return true
  if(/发票夹|报销|费用分析|PPT|EX-\d|(?:原|课堂)\s*OA/i.test(q)&&!/TR-\d.*(?:撤回|进度)/i.test(q))return false
  if(!/出差申请|TR-\d/i.test(q)&&/请假|考勤|签到|签退|补签|打卡|仓库|借用/.test(q))return false
  if(/TR-\d{8}-\d+|差旅申请|出差|行程单|差旅预算|我的差旅|出行安排/i.test(q))return true
  if(/(?:下周|下下周|本周|明天|后天|\d+月\d+|\d+-\d+).{0,35}(?:去|飞|前往|到).{2,15}(?:拜访|见客户|开会|出席|调研|谈续约|参加|洽谈|培训|调试|考察)/.test(q))return true
  if(!phase||/签到|签退|考勤|客户建档|立项|我的待办|借用|项目进度|库存|请假|调休|年假|收款|回款/.test(q))return false
  return ['input','review','reuse','withdrawReason','withdrawReview','authorize','pick'].includes(phase)||
    /^(?:改成|改为|改到|换成|住宿改|交通改|重新核对|飞机|高铁)/.test(q)||
    /沿用|进度|到谁|谁批|撤回|重做文件|重新生成|主管说明|查询提交结果|原单|重新核对|查看草稿/.test(q)
}
export function targetNeeded(x){
  return /客户|见面|会见|拜访|走访|洽谈|谈续约|商谈|谈合同|谈合作|对接/.test(x.purpose||'')&&(!x.visit_target||generic.test(x.visit_target))
}
const cleanTarget=v=>v?.trim().replace(/^(?:拜访对象|客户名称|客户|对象)(?:叫|是|为|改成|改为|[:：])?/,'').trim()
export async function parseTrip(q,old,missing,today,model,extract=extractSpans,pendingDays){
  let t=q.normalize('NFKC').trim().replace(/(?:一趟|一趟儿)(?=.{2,6}出差)/,'')
  requireFact(!/再去|途经|中转|多城|顺路去|先去.{1,12}再|分别去/.test(t),'一次只能核对一趟往返行程。请先告诉我第一趟的目的地和起止日期。')
  requireFact(!/(?:取消|别|不想|不要|不坐|不用).{0,3}(?:飞机|高铁|出差)/.test(t),'请直接说明新的行程或交通方式。要放弃这次申请，可以说“取消”。')
  const fresh=/新建|重新申请|另一?(?:趟|次)|再申请/.test(t)
  if(fresh){old={};pendingDays=null}
  const period=t.match(/(\d+|[一二两三四五六七八九十])天/)
  const spanDays=period?(+period[1]||'零一二三四五六七八九十'.indexOf(period[1].replace('两','二'))):/当天往返|当日往返/.test(t)?1:pendingDays
  if(spanDays!=null)requireFact(spanDays>=1&&spanDays<=366,'请核对出差天数。')
  const startMonth=t.match(/(\d{1,2})月\d{1,2}[号日]?/)
  if(startMonth)t=t.replace(/([,。;\s])(\d{1,2})[日号](?=返|回)/,'$1'+startMonth[1]+'月$2日')
  if(old.start_date&&!old.end_date&&/^(?:\d{1,2}月\d{1,2}[号日]?|20\d\d-\d\d-\d\d|后天|明天)$/.test(t))t+='返回'
  const span=t.match(/(?:下下|下|本|这)?周[一二三四五六日天](?=到[一二三四五六日天](?:去|出发|，|,|$))/)
  if(span)t=t.replace(span[0]+'到',span[0]+'到周')
  t=t.replace(/(\d{1,2})月(\d{1,2})(?:号|日)?(?:到|至|[-~])(\d{1,2})(?![\d月号日])/g,'$1月$2日至$3日')
    .replace(/(?:往返(?:的)?(?:机票|高铁票|车票|路费)|机票(?:往返)?(?:共|一共|合计))/g,'往返交通预算')
    .replace(/(?:住|住宿)(\d+)晚/g,'$1晚')
  if(/^(?:[\d.]+)元?$/.test(t)&&missing.includes('往返交通预算'))t='往返交通预算'+t
  if(/^(?:改成|改为|改去|换成)/.test(t)&&new RegExp('^.{2}('+cityNames+')市?$').test(t))t='目的地'+t.replace(/^改去|^换成/,'改成')
  const changedEnd=/返程|返回|回来|回京|回程/.test(t)&&!/(出发|启程|去|飞往)/.test(t)
  const singleDay=t.match(/^(?:改到|改成|改为)?(\d{1,2})[号日](?:回来|返回|返程)?[。!]?$/)
  if(singleDay&&old.start_date)t=old.start_date.slice(0,8)+singleDay[1].padStart(2,'0')+'返回'
  // A bare weekday in a follow-up belongs to the week of the outward trip.
  if(old.start_date&&/^(?:改成|改为|改到)?(?:周|星期)[一二三四五六日天](?:回|回来|返回|返程)?[。!]*$/.test(t)){
    const base=nextDay(old.start_date,-((new Date(old.start_date).getUTCDay()+6)%7))
    t=nextDay(base,'一二三四五六日'.indexOf(t.match(/(?:周|星期)(.)/)[1].replace('天','日')))+'返回'
  }
  const restoreRate=/^(?:按标准|按制度|按标准住宿|恢复标准|不超标)$/.test(t)
  const basic=tripInput(restoreRate?'住宿按标准':t.replace(/(?:交通方式|交通|往返)?(?:改为|改成|换成|改坐|选择)(?=飞机|高铁|动车)/g,'坐'),old,today)?.input
  const x={...(basic||old)}
  if(spanDays&&x.start_date&&!x.end_date&&Number.isFinite(Date.parse(x.start_date)))x.end_date=nextDay(x.start_date,spanDays-1)
  if(changedEnd&&basic?.start_date&&basic.start_date!==old.start_date&&old.start_date&&basic.end_date===old.end_date){
    x.end_date=basic.start_date;x.start_date=old.start_date
  }
  let mode='local',ai={}
  if(model?.key&&!/^(?:我要申请出差|飞机(?:经济舱)?|高铁(?:二等座)?|重新核对|查看草稿|自行填写|跳过|按标准|其他)$/.test(t)){
    try{ai=await extract(t,missing,model);mode='model'}catch{mode='fallback'}
  }
  const explicitCity=t.match(cityRE)?.[1]||t.match(new RegExp('^('+cityNames+')(?:市)?(?:出差|[，,。]|$)'))?.[1]
  const origin=t.match(new RegExp('从('+cityNames+')'))?.[1]
  if(x.origin!==old.origin&&x.origin&&/改|交通|选择|机票|乘坐|出差|申请|(?:我|想|坐|换)$/.test(x.origin))x.origin=old.origin
  const dest=explicitCity||(!old.destination||edit.test(t)||/去|目的地|飞往|前往/.test(t)?ai.destination:null)
  if(origin)x.origin=origin
  if(!x.origin&&ai.origin&&/从|出发地|常驻/.test(t))x.origin=ai.origin
  if(dest&&dest!==origin)x.destination=dest
  if(x.destination!==old.destination&&old.destination){
    for(const k of ['transport_budget','lodging_per_night','over_standard_reason','visit_target'])if(x[k]===old[k])delete x[k]
  }
  if(x.origin!==old.origin&&x.transport_budget===old.transport_budget)delete x.transport_budget
  if(ai.purpose&&(!x.purpose||edit.test(t)&&!/(?:飞机|高铁|住宿|每晚|改到|返程|出发日期)/.test(t)))x.purpose=ai.purpose
  if(!x.purpose)x.purpose=t.match(/(?:现场调试|调试|验收|参展|参加|出席|参会|谈续约|签合同|商务洽谈|开会|安装|巡检|技术交流|复盘)[^,。;]*/)?.[0]
  let target=t.match(/(?:拜访对象|客户名称|客户|对象)(?:叫|是|为|改成|改为|[:：])\s*([^,。;]+?)(?=谈|洽谈|沟通|讨论|坐|乘|,|。|;|$)/)?.[1]||
    t.match(/(?:见|拜访|走访)(?:客户)?([^,。;]{2,30}?)(?=洽谈|谈|沟通|讨论|坐|乘|,|。|;|$)/)?.[1]
  if(!target&&(!x.visit_target||generic.test(x.visit_target)||edit.test(t)))target=ai.visit_target
  const plain=t.replace(/(?:坐|乘坐|乘|选|选择)?(?:飞机(?:经济舱)?|高铁(?:二等座)?|动车|自驾)/g,'').replace(/^[\s,。;]+|[\s,。;]+$/g,'')
  const answer=plain&&!/跳过|自行填写|不确定|待定|申请出差|参考价|重新核对|查看草稿|[?元晚天周]|改为|改成|\d+月|酒店|住宿|往返|交通|原因|出发|返回/.test(plain)
  if(!target&&answer&&(missing.includes('拜访对象')||targetNeeded(x))&&/^[\p{L}\d· ]{2,30}$/u.test(plain)&&!/(去|到|见|拜访|谈|开会|客户$|出差)/.test(plain))target=plain
  if(target)target=cleanTarget(target)
  if(target&&!generic.test(target)&&!/^(?:谈|洽谈|沟通|讨论|去|对接)/.test(target)){
    if(old.visit_target&&old.visit_target!==target&&x.purpose===old.purpose)x.purpose=x.purpose?.replace(old.visit_target,target)
    x.visit_target=target
  }
  if(generic.test(x.visit_target)||/^(?:客户)?(?:谈|洽谈|沟通|讨论)/.test(x.visit_target))delete x.visit_target
  if(!x.purpose&&answer&&missing.includes('事由')&&!missing.includes('目的地')&&plain!==x.visit_target)x.purpose=plain
  if(missing.includes('超标说明')&&plain&&!/按标准|按制度|改成|改为|换成|取消|重新核对|跳过|[\d元?]/.test(plain)&&!x.over_standard_reason)x.over_standard_reason=plain
  if(ai.over_standard_reason&&!x.over_standard_reason)x.over_standard_reason=ai.over_standard_reason
  if(restoreRate){delete x.lodging_per_night;delete x.over_standard_reason}
  if(/^(?:自驾|其他|大巴|火车|汽车)/.test(t))x.transport_mode='其他'
  if(x.transport_mode!==old.transport_mode&&x.transport_budget===old.transport_budget)delete x.transport_budget
  if(x.destination&&/^(?:申请|我要|我要申请|帮我|帮我申请|我想|我要去|准备|帮忙|出差|客户|重新|去)$/.test(x.destination))delete x.destination
  return {input:Object.fromEntries(Object.entries(x).filter(([,v])=>v!=null&&v!=='')),mode,fresh,pendingDays:x.start_date?null:spanDays}
}
