import {digest} from './oa-ledger.js'
import {today} from './expense.js'
import {documentIssuer} from './issuer.js'
import {finalStatus,requireFact,scopeOf,submit} from './oa-records.js'

export const labels={origin:'出发地',destination:'目的地',start_date:'出发日期',end_date:'返回日期',
  purpose:'事由',visit_target:'拜访对象',transport_mode:'交通方式',transport_budget:'往返交通预算',
  lodging_per_night:'住宿单价',nights:'住宿晚数',local_transport_budget:'市内交通预算',over_standard_reason:'超标说明'}
// Only keys, types, required flags, enum options and executable rules of the
// reviewed TRIP contract. Never copy defaults from the examples.
export function compatibleTrip(schema){
  const {fields,rules}=schema??{}
  return schema?.form_code==='TRIP'&&!schema.error&&schema.ok!==false&&Array.isArray(fields)&&Array.isArray(rules)&&
    digest([fields.map(f=>[f.key,f.type,f.required,f.options]),rules.map(r=>[r.code,r.kind,r.content])])===
    'af56d4c9080c0c2dfcece198051a2190440013d19cb66625a5b90fbd4ccc5696'
}
const validDate=d=>/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().startsWith(d)
const city=s=>s?.trim().replace(/市$/,'')
const validCity=s=>/^[\p{Script=Han}]{2,15}$/u.test(s)
const cents=s=>/^\d{1,9}(?:\.\d{1,2})?$/.test(s)?Math.round(Number(s)*100):0
export const tripKey=d=>'行程-'+digest([d.destination,d.start_date,d.end_date]).slice(0,20)
export const isKey=no=>/^行程-[0-9a-f]{20}$/.test(no)
export function tripSignature(d,amount){
  if(!d||!Number.isFinite(amount))return null
  return digest([Math.round(amount*100),Object.keys(labels).slice(1).map(k=>
    k==='nights'?(d.nights??(Date.parse(d.end_date)-Date.parse(d.start_date))/86400000):d[k]||null)])
}
export function policyFor(doc,grade,origin,destination,mode,day){
  const {text,source}=doc
  const check=ok=>requireFact(ok,'现行差旅制度缺失、相互矛盾或已更新，请重新核实。')
  requireFact(/^P[1-9]$/.test(grade),'该职级不适用 P9 及以下的差旅标准，请联系财务核实。')
  const effective=text.match(/生效日期：(\d{4}-\d\d-\d\d)/)?.[1]
  check(validDate(effective)&&effective<=day&&text.includes('状态：现行')&&documentIssuer(text,20,source.number)&&
    text.includes('提交日之后至少 1 天')&&text.includes('市内交通费每人每日上限 150 元')&&
    text.includes('审批流程自动增加部门负责人')&&text.includes('3000 元及以下：直属主管。')&&
    text.includes('10000 元及以下：直属主管 → 部门负责人。')&&text.includes('部门负责人 → 分管副总裁')&&
    text.includes('乘坐飞机为经济舱')&&text.includes('高铁／动车二等座')&&text.includes('预算编制参考价（元／单程）'))
  const cities=name=>{
    const line=text.split('\n').filter(s=>s.startsWith('- '+name+'：'))
    check(line.length===1)
    return line[0].split(/包括|：/).at(-1).replace(/。$/,'').split('、')
  }
  const tier=cities('一线城市').includes(destination)?'一线城市':cities('二线城市').includes(destination)?'二线城市':'其他城市'
  const tables=text.split('\n').filter(l=>l.startsWith('|')).map(l=>l.split('|').slice(1,-1).map(s=>s.trim()))
  const band=Number(grade.slice(1))<=5?'P5 及以下':Number(grade.slice(1))<=7?'P6–P7':'P8–P9'
  const col=tables.find(r=>r[0]==='城市级别')?.indexOf(band)
  const row=tables.filter(r=>r[0]===tier)
  const limit=Number(row[0]?.[col])
  check(row.length===1&&limit>0&&text.split('\n').some(l=>l.startsWith('- '+band+'：')&&l.includes(tier+'每晚 '+limit+' 元')))
  const seat={飞机:'飞机经济舱',高铁:'高铁二等座',其他:'其他'}[mode]
  const lines=tables.filter(r=>[origin+'-'+destination,destination+'-'+origin].includes(r[0]))
  const index=tables.find(r=>r[0]==='线路')?.indexOf(seat)
  check(lines.length<=1)
  const fare=Number(lines[0]?.[index])
  return {tier,limit,seat,fare:fare>0?fare:null,source:{...source,clause:'第二至八条及附表',effective}}
}

export function estimate(input,{me,rows},schema,doc,day=today()){
  requireFact(compatibleTrip(schema),'OA 出差表单已变化，请核对字段与规则后再申请。')
  const errors=[],missing=[],v={}
  for(const [k,x] of Object.entries(input)){
    requireFact(Object.hasOwn(labels,k)&&['number','string'].includes(typeof x)&&String(x).length<=300&&
      !/[｜\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(x),'请使用单行内容，不含全角竖线，每项最多 300 字。')
    if(String(x).trim())v[k]=String(x).trim()
  }
  const origin=city(v.origin||me.常驻城市),destination=city(v.destination)
  const {start_date,end_date,purpose,visit_target,transport_mode}=v
  for(const key of ['destination','start_date','end_date','purpose','transport_mode'])if(!v[key])missing.push(labels[key])
  if(!origin)missing.push('出发地')
  if(origin&&!validCity(origin)||v.destination&&!validCity(destination))errors.push('请填写单个中文城市名')
  if(destination&&destination===origin)errors.push('出发地与目的地相同，请核对城市')
  for(const key of ['start_date','end_date'])if(v[key]&&!validDate(v[key]))errors.push(labels[key]+'无效，请按 YYYY-MM-DD 填写')
  if(start_date&&start_date<=day)errors.push('出发日期须至少在提交次日，不能补申请')
  if(end_date&&end_date<start_date)errors.push('返回日期不能早于出发日期')
  if(transport_mode&&!['飞机','高铁','其他'].includes(transport_mode))errors.push('交通方式请选择飞机、高铁或其他')
  if(purpose&&/^(出差|待定|无|公务|待补充)$/.test(purpose))errors.push('请填写具体出差事由')
  const review={department:me.部门,applicant:me.姓名,employee:me.工号,grade:me.职级,origin,input:v,missing,errors,submitted:false}
  const finish=()=>({...review,state:errors.length?'trip_blocked':missing.length?'trip_missing':'trip_ready'})
  if(errors.length||!origin||!destination||!start_date||!end_date||!transport_mode)return finish()
  const policy=policyFor(doc,me.职级,origin,destination,transport_mode,day)
  const days=(Date.parse(end_date)-Date.parse(start_date))/86400000+1
  const n=v.nights??String(days-1)
  const nights=Number(n)
  if(!/^\d+$/.test(n)||nights>=days||(!nights&&days>1))errors.push('住宿晚数应为正整数且不超过行程间夜数，当日往返为 0 晚')
  const duplicate=rows.find(r=>r.form_code==='TRIP'&&!finalStatus(r.status)&&city(r.destination)===destination&&
    r.dates?.replace(/\s/g,'')===start_date+'至'+end_date)
  if(duplicate)errors.push('该城市及日期已有 '+duplicate.application_no+'（'+duplicate.status+'），请先查单，勿重复申请')
  const transport=cents(v.transport_budget??(policy.fare?policy.fare*2:0))
  const nightly=cents(v.lodging_per_night??policy.limit)
  const local=cents(v.local_transport_budget??150*days)
  if(!v.transport_budget&&!policy.fare)missing.push('往返交通预算（附表无匹配票价，请填写实际往返估算）')
  else if(!transport)errors.push('往返交通预算须为正数，最多两位小数')
  if(!nightly)errors.push('住宿单价须为正数，最多两位小数')
  if(!local||local>days*15000)errors.push('市内交通须为正数且不超过 150 × '+days+' = '+days*150+' 元')
  Object.assign(review,{policy,days})
  if(errors.length||!transport)return finish()
  const lodging=nightly*nights,total=transport+lodging+local
  requireFact(Number.isSafeInteger(total),'金额超出可核算范围。')
  const over=nightly>policy.limit*100
  let reason=v.over_standard_reason
  if(over&&!nights)errors.push('当日往返无需申请超标住宿，请清空住宿单价')
  if(over&&(!reason||/^(无|待定|超标|同意|无原因)$/.test(reason)||!/[\p{L}]{2}/u.test(reason)))missing.push('超标说明（请写明原因，系统会附上预计单价）')
  if(!over&&reason)errors.push('住宿未超标，请核对单价或清空超标说明')
  if(over&&reason)reason='预计每晚 '+nightly/100+' 元。'+reason
  const data={destination,start_date,end_date,purpose,...(visit_target?{visit_target}:{}),transport_mode,
    transport_budget:transport/100,lodging_per_night:nightly/100,...(nights?{nights}:{}),
    local_transport_budget:local/100,...(reason?{over_standard_reason:reason}:{})}
  const chain=['直属主管',...(total>300000||over?['部门负责人']:[]),...(total>1000000?['分管副总裁']:[])]
  Object.assign(review,{data,over,expected:chain.map(k=>me[k]?k+' '+me[k]:k),
    budget:{transport:transport/100,transportBasis:v.transport_budget?'本人预计往返总额':policy.seat+' '+policy.fare+' × 2',
      nights,lodging:lodging/100,local:local/100,localBasis:v.local_transport_budget?'本人预计总额':'150 × '+days,total:total/100}})
  return finish()
}

export async function tripReview(client,owner,input,reader,signal){
  const [schema,doc]=await Promise.all([client.tripSchema(),reader(signal)])
  const review=estimate(input,owner,schema,doc)
  return {review,revision:digest([schema,doc.text,review])}
}
export function tripPlan(session,draft,{review,revision}){
  requireFact(review.state==='trip_ready','出差申请已变化，请重新核对。')
  const {task,version,employee}=draft
  const payload={form_code:'TRIP',data:review.data},no=tripKey(review.data)
  return {task,employee,version,op:submit,no,day:today(),payload,review,draft,
    amount:Math.round(review.budget.total*100),signature:tripSignature(review.data,review.budget.total),
    scope:scopeOf(employee,submit,no),digest:digest([session,employee,task,version,revision,payload])}
}
