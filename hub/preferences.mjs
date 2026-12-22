import {B,H,S,W,allowed,check,permit} from './core.mjs'

// A typed, opt-in vocabulary. No free-form notes, identities, credentials,
// attachments, amounts or approval decisions can be saved as preferences.
export function preferenceOptions(u){
  return {
    order:['汇报顺序',['风险优先','进度优先']],
    format:['汇报格式',['PPT','Word','Excel']],
    period:['常用统计周期',['本月','上月','本周','上周','本季度']],
    unit:['金额显示',['元','万元']],
    projects:['项目列表',['全部可见','在建','我参与的']],
    expense:['常用费用类别',['差旅','办公','招待','其他']],
    ...allowed(u,B,S)?{customers:['客户列表',['全部可见','有逾期记录']]}:{},
    ...allowed(u,B,H,W)?{inventory:['物资列表',['全部可见','在库','外借','待质检','维修中']]}:{}
  }
}
function filter(u,values,strict=false){
  const schema=preferenceOptions(u)
  const fields={}
  for(const [key,value] of Object.entries(values||{})){
    const valid=Object.hasOwn(schema,key)&&schema[key][1].includes(value)
    if(strict)check(valid,'请从可用的记忆选项中选择。')
    if(valid)fields[key]=value
  }
  return fields
}
export async function recallPreference(api,u){
  const data=await api.readPreferences?.(u.id)
  return {enabled:data?.enabled===true,values:filter(u,data?.values)}
}
export async function rememberPreference(api,u,d){
  permit(d.confirmed===true)
  check(typeof d.enabled==='boolean'&&d.values&&typeof d.values==='object'&&!Array.isArray(d.values),'请明确选择记忆开关及偏好。')
  const values=filter(u,d.values,true)
  await api.writePreferences(u.id,{enabled:d.enabled,values})
}
export async function forgetMemory(api,u,d){
  permit(d.confirmed===true)
  if(d.action==='clear')return api.writePreferences(u.id,null)
  check(Object.hasOwn(preferenceOptions(u),d.field),'记忆项不存在。')
  const saved=await recallPreference(api,u)
  delete saved.values[d.field]
  await api.writePreferences(u.id,saved)
}
export function preferenceProposal(q,u){
  if(/(?:按照?|用|照).{0,6}(?:习惯|偏好|常用|默认).{0,10}(?:报告|汇报|周报|月报|季报)/.test(q)&&!/记住|保存|以后|今后/.test(q))return
  if(!/记住|以后|今后|保存偏好|我的偏好|记忆管理|清空记忆|忘记偏好/.test(q))return
  if(!/偏好|习惯|记忆|优先|汇报|报告|先说|风险|单位|格式|报表|常用|周报|月报|默认/.test(q))return
  const values={}
  const first=q.match(/先[^，。；,;]{0,5}?(风险|进度)|(风险|进度)(?:放在前面|在前|优先)/)
  if(first)values.order=(first[1]||first[2])+'优先'
  if(/万元|用元|按元/.test(q))values.unit=q.includes('万元')?'万元':'元'
  if(/ppt|幻灯片/i.test(q))values.format='PPT'
  else if(/word|docx/i.test(q))values.format='Word'
  else if(/excel|xlsx/i.test(q))values.format='Excel'
  if(/周期|默认|统计|汇报|报表/.test(q))
    values.period=q.replace('上个月','上月').replace('这个月','本月').replace('这周','本周').match(/本月|上月|本周|上周|本季度/)?.[0]
  if(/项目列表|查看项目|查项目|看项目|在建项目|参与的项目/.test(q))
    values.projects=/我参与|我负责/.test(q)?'我参与的':/在建|实施中/.test(q)?'在建':/全部|所有/.test(q)?'全部可见':undefined
  if(/客户列表|客户清单|看客户|查客户/.test(q))
    values.customers=/逾期/.test(q)?'有逾期记录':/全部|所有/.test(q)?'全部可见':undefined
  if(/物资列表|设备清单|设备列表|看物资|查物资|查设备/.test(q))
    values.inventory=q.match(/在库|外借|待质检|维修中/)?.[0]||(/全部|所有/.test(q)?'全部可见':undefined)
  if(/常用费用|默认.{0,5}报销/.test(q))values.expense=q.match(/差旅|招待|办公|其他/)?.[0]
  const proposed=filter(u,/不要|别记|不用|清空|忘记/.test(q)?{}:values)
  const text=Object.values(proposed).join('、')
  return {preference:proposed,reply_to_user:text?'可以记住「'+text+'」。请在记忆管理中核对并保存，当前偏好尚未改变。':'可以查看、修改和删除个人偏好。关闭记忆后不再使用已保存的偏好。'}
}
export const formatFor=p=>({PPT:'pptx',Word:'docx',Excel:'xlsx'})[p?.format]
export function applyPreferences(action,d,{preferences:p,q}){
  if(['createReport','reportBuilder'].includes(action)){
    if(!/进度优先|进度在前/.test(q))d.risk_first=/风险优先|风险在前/.test(q)||p?.order==='风险优先'
    if(/(?:用|单位|按|以).{0,3}万元/.test(q)||p?.unit==='万元'&&!/用元|按元|以元|单位.{0,3}元(?!万)/.test(q))d.unit='万元'
  }
  if(!p)return
  if(action==='expense'&&!d.type&&p.expense)d.type=p.expense
  // Saved list filters never silently narrow a question about totals or milestones.
  if(/全部|所有|全公司|总共|一共|多少|几[个家台笔]|汇总|统计|总数|总量|验收|结项|排名|最高|最低|对比|导出/.test(q))return
  if(action==='projectInfo'&&!d.project_id&&!d.project_ids?.length&&!d.stage_filter&&!d.mine&&!d.event&&d.all_projects){
    if(p.projects==='在建')d.stage_filter='在建'
    if(p.projects==='我参与的')d.mine=true
    if(d.mine||d.stage_filter)return '项目列表 · '+p.projects
  }
  if(action==='customers'&&d.list_all&&!d.overdue_only&&p.customers==='有逾期记录'){
    d.overdue_only=true
    return '客户列表 · '+p.customers
  }
  if(action==='inventory'&&!d.query&&!d.project_id&&!d.mine&&!d.status&&p.inventory&&p.inventory!=='全部可见'&&!/耗材/.test(q)){
    d.status=p.inventory
    return '设备列表 · '+p.inventory
  }

}
