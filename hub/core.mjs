import {createHash} from 'node:crypto'
export const B='ROLE_BOSS',H='ROLE_HR_FIN',W='ROLE_WAREHOUSE',S='ROLE_SALES',P='ROLE_PM',I='ROLE_IMPL'
export const roles={[B]:'老板',[H]:'人事财务',[W]:'仓管',[S]:'销售部',[P]:'项目部',[I]:'实施部'}
export const allowed=(user,...list)=>list.some(role=>user.roles.includes(role))
export class Problem extends Error{
  constructor(text,code=400){super(text);this.code=code}
}
export function check(ok,msg,status){if(!ok)throw new Problem(msg,status)}
export const permit=(ok)=>check(ok,'当前身份没有此操作或数据的权限。',403)
export const lookup=(list,id,label='记录')=>{
  const value=list.find(a=>a.id===id)
  check(value,label+'不存在或当前不可用。')
  return value
}
export const required=(val,label='字段',limit=160)=>{
  const s=typeof val==='string'?val.trim():''
  check(s&&s.length<=limit&&!/[\u0000-\u0008\u000b-\u001f]/.test(s),'请填写有效的'+label+'（最多 '+limit+' 字）。')
  return s
}
// Shared by thread storage, displayed history and the agent's history projection.
// Card capabilities and structured coordinates are dropped separately.
export function memoryText(value,voucher){
  let text=String(value??'')
    .replace(/(?:sk-|yf_)[\w-]{8,}|(?:Bearer\s+|(?:api[_ -]?key|access[_ -]?token|token|密钥|密码)\s*(?:[:=：]|是|为)\s*)[^\s，。；]+/gi,'[密钥已隐藏]')
    .replace(/((?:银行流水号?|流水号|凭证号?|回单号?)[：:\s为是]*)[A-Za-z0-9_-]{3,}/g,'$1[已隐藏]')
    .replace(/-?\d{1,3}\.\d{4,}\s*(?:[°]?[ NSEW]*[,，]\s*)-?\d{1,3}\.\d{4,}/gi,'[位置已隐藏]')
    .replace(/(?:经度|纬度|lat(?:itude)?|lng|longitude)\s*[:=：为是]?\s*-?\d{1,3}\.\d{3,}/gi,'[位置已隐藏]')
  if(typeof voucher==='string'&&voucher.length>=3)text=text.replaceAll(voucher,'[凭证已隐藏]')
  return text
}
export function choice(val,values,label){
  check(values.includes(val),'请选择有效的'+label+'。')
  return val
}
export function number(val,label,min=1,max=1000000){
  check(/^\d+$/.test(String(val))&&+val>=min&&+val<=max,'请核对'+label+'，范围为 '+min+' 至 '+max+' 的整数。')
  return +val
}
export function money(v,label='金额',zero=false){
  const s=String(v??'').trim()
  check(/^\d{1,10}(\.\d{1,2})?$/.test(s)&&(zero||+s>0),'请核对'+label+'，用元填写，最多两位小数。')
  const [whole,fraction='']=s.split('.')
  return +whole*100+Number(fraction.padEnd(2,'0'))
}
export const yuan=n=>'¥'+(n/100).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2})
export const hash=s=>createHash('sha256').update(s).digest('hex')
export const dayMS=86400000
export const cn=ms=>new Date(ms+8*3600000).toISOString().slice(0,16)
export const day=ms=>cn(ms).slice(0,10)
export const nextDay=(d,n=1)=>new Date(Date.parse(d)+n*dayMS).toISOString().slice(0,10)
export const time=s=>Date.parse(s+':00+08:00')
export const date=(d,label='日期')=>{
  check(/^20\d\d-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&nextDay(d,0)===d,'请核对'+label+'。')
  return d
}
export const hm=s=>{
  check(/^([01]\d|2[0-3]):[0-5]\d$/.test(s),'请填写有效的时间。')
  return +s.slice(0,2)*60+Number(s.slice(-2))
}
export function datetime(s){
  check(typeof s==='string'&&s.length===16&&'T ' .includes(s[10]),'请补全日期与时间。')
  date(s.slice(0,10));hm(s.slice(11))
  return s.replace(' ','T')
}
export function working(d,cfg){
  if(cfg.workdays.includes(d))return true
  return !cfg.holidays.includes(d)&&![0,6].includes(new Date(d).getUTCDay())
}
export const duration=n=>Math.floor(n/60)+' 小时'+(n%60?' '+n%60+' 分钟':'')
export const mask=p=>p.slice(0,3)+'****'+p.slice(-4)
export const phone=p=>{
  const s=required(p,'手机号').normalize('NFKC').replace(/[\s-]/g,'').replace(/^\+86/,'')
  check(/^1\d{10}$/.test(s),'请核对 11 位手机号。')
  return s
}
export const phase=['待立项审批','跟进中','已签约待实施','实施中','待验收','已验收待结尾款','已结项','已终止']
export const internal=p=>p.project_type==='内部项目'
export const projectStatus=p=>internal(p)&&p.stage===2?'待排期':internal(p)&&p.stage===5?'已验收待结项':phase[p.stage]
export const owns=(p,u)=>internal(p)&&(p.sponsor||p.initiator)===u.id&&allowed(u,B,H,S,P)||p.owner===u.id&&allowed(u,S)||p.manager===u.id&&allowed(u,P)||p.members.includes(u.id)&&allowed(u,I)
export const visible=(p,u)=>allowed(u,B,H,W)||owns(p,u)||!internal(p)&&!p.released?.includes(u.id)&&p.initiator===u.id&&allowed(u,S,P)
export const active=p=>[2,3,4].includes(p.stage)
export const employee=(s,id)=>lookup(s.users,id,'人员')
export function eachUser(s,role){return s.users.filter(u=>u.roles.includes(role)&&!u.disabled).map(u=>u.id)}
export function notify(s,recipients,type,title,body,at,key,extra={}){
  const to=[...new Set(recipients.flatMap(r=>Object.hasOwn(roles,r)?eachUser(s,r):[r]).filter(Boolean))]
  if(!to.length||s.messages.some(m=>m.id===key))return
  // A role-scoped notification must not survive a transfer to a different job.
  // Stamp only recipients whose access changed. Legacy recipients start at 0.
  const ids=new Set([...to,extra.reminder?.sender])
  const revisions=s.users.filter(v=>v.accessRevision&&ids.has(v.id)).map(v=>[v.id,v.accessRevision])
  s.messages.push({id:key,to,type,title,body,at,...extra,...revisions.length?{audience:Object.fromEntries(revisions)}:{}})
}
export function blank(users){
  return {users:structuredClone(users),config:{lunch:['12:00','13:00'],holidays:[],workdays:[],fence:null},
    customers:[],projects:[],clock:[],requests:[],assets:[],stock:[],alloc:[],events:[],policies:[],progress:[],messages:[],tasks:[],subscriptions:[],delegations:[],runs:[]}
}
export const demoUsers=[
  ['B71','顾言川','总经办',B],['H71','唐晓岚','人事财务部',H,W],['S71','陆明哲','销售部',S],
  ['P71','吴航','项目部',P],['I71','苏航','实施部',I],['I72','沈怡','实施部',I],['W71','刘洋','仓储部',W],
  ['H72','何悦','财务部',H]
].map(([id,name,dept,...roles])=>({id,name,dept,roles,initialComp:0}))
