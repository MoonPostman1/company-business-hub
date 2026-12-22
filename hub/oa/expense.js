// Only local calculations. No OA write method or authorization state exists here.
import {isDeepStrictEqual} from 'node:util'
import {companyName,documentIssuer,ruleIssuer} from './issuer.js'

const types=['城市间交通','住宿','市内交通']
const fields=['type','date','amount','nights','invoice_no','invoice_title']
const names=['费用类型','费用日期','实付金额','住宿晚数','发票号或行程单号','发票抬头']
const day=86400000
export const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date())
const iso=s=>typeof s==='string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().startsWith(s)
const cents=n=>typeof n==='number' && /^\d+(\.\d{1,2})?$/.test(String(n)) && n>0 && Number.isSafeInteger(Math.round(n*100)) ? Math.round(n*100) : null
const fail=(error,rule='R-GEN-01')=>({state:'blocked',error,violations:[{rule,detail:error}],receipt:null,draft:null,missing:[]})
const needs=(question,choices=[])=>({state:'needs_input',missing:[question],choices,draft:null,receipt:null})
const requiredRules={
  'R-GEN-01':/必填/,'R-GEN-02':/不超过50000|不得超过50000/,
  'R-TRV-01':/本人.*已通过/,'R-TRV-02':/超标说明.*单价/,
  'R-TRV-03':/每日不超过150元/,'R-TRV-04':/结束后30日内/,
  'R-TRV-05':/抬头必须是/,'R-TRV-06':/一张审批中或已通过/
}
function matches(form,expected){
  return Array.isArray(form) && form.every(f=>f?.key && (!f.required || Object.hasOwn(expected,f.key))) &&
    Object.entries(expected).every(([key,type])=>form.some(f=>f.key===key && f.type===type && (f.required===true || key==='nights')))
}
export function compatible(schema){
  return schema?.form_code==='TRAVEL_EXPENSE' && matches(schema.fields,{trip_no:'text',items:'items'}) &&
    matches(schema.item_fields,{type:'enum',date:'date',amount:'money',nights:'int',invoice_no:'text',invoice_title:'text'}) &&
    isDeepStrictEqual(schema.item_fields.find(f=>f.key==='type').options,types) &&
    Array.isArray(schema.rules) && schema.rules.length===Object.keys(requiredRules).length && !!ruleIssuer(schema) &&
    Object.entries(requiredRules).every(([code,pattern])=>schema.rules.some(r=>r?.code===code && pattern.test(String(r.content).replace(/\s/g,''))))
}
// Read the rate from the verified original, never from a budget, example, or model calculation.
export function shanghaiPolicy(documents,sources,grade){
  if(!/^P[67]$/.test(grade)) return
  const source=sources.find(s=>s.title.includes('差旅费用标准与出差申请规定') && /第四条/.test(s.clause) && documentIssuer(s.number,20,s.number))
  if(!source)return
  for(const raw of documents){
    const doc=raw.replace(/\s/g,'')
    if(!doc.includes('差旅费用标准与出差申请规定') || !documentIssuer(doc,20,source.number) || !doc.includes('文号：'+source.number.replace(/\s/g,'')) ||
       !doc.includes('状态：现行') || !/一线城市：[^。]*上海/.test(doc))continue
    const effective=doc.match(/生效日期：(\d{4}-\d{2}-\d{2})/)?.[1]
    const clause=doc.split('第四条住宿标准（现行）')[1]?.split('第五条')[0]
    const rate=Number(clause?.match(/P6[–—-]P7：一线城市每晚(\d+)元/)?.[1])
    if(iso(effective)&&cents(rate))return {source,rate,effective,grade}
  }
}
// The legacy OA mapper only supports Shanghai. Filter before narrowing its candidate list.
export function unsupportedExpenseDestination(message,rows=[]){
  const known=new Set(['北京','广州','深圳','杭州','南京','成都','武汉','西安','重庆','天津','苏州','长沙','郑州','济南','合肥','福州','厦门','青岛','大连','宁波','沈阳',
    ...rows.filter(r=>r.form_code==='TRIP').map(r=>r.destination)])
  const text=message.replace(/(?:抬头|销售方|开票方)[^，,。\n]*/g,'')
  const city=[...known].find(v=>v&&v!=='上海'&&text.includes(v)&&
    (!text.includes('上海')||text.includes(v+'那趟')||text.includes('去'+v)||text.includes(v+'出差')))
  if(city)return '本次提到'+city+'。课堂 OA 自动报销暂只支持上海，未关联原单、未提交。请在 OA 手动选择对应行程办理，或向财务核实。'
}
function select({rows,details,asOf,message},request,prior){
  if(!Array.isArray(rows))return fail('未取得完整的本人单据列表，请重新核实。','R-TRV-01')
  const other=unsupportedExpenseDestination(message,rows)
  if(other)return fail(other,'R-TRV-01')
  if(!iso(asOf))return fail('无法确定核对日期')
  const explicit=message.match(/\bTR-\d{8}-\d+\b/i)?.[0]?.toUpperCase()
  if(explicit && request.trip_no && explicit!==request.trip_no)return fail('指定的原单号与候选不符。','R-TRV-01')
  const no=explicit ?? prior?.trip_no
  let trips=rows.filter(r=>r.form_code==='TRIP' && r.destination==='上海' && r.status==='已通过')
  if(no)trips=trips.filter(t=>t.application_no===no)
  if(request.last_week || /上周|上星期/.test(message)){
    const monday=Date.parse(asOf)-((new Date(asOf).getUTCDay()+6)%7)*day
    trips=trips.filter(t=>{
      const [a,b]=(t.dates??'').split(/\s*至\s*/)
      return iso(a)&&iso(b)&&Date.parse(a)<monday && Date.parse(b)>=monday-7*day
    })
  }
  if(!trips.length)return fail('未匹配到本人已通过的上海出差申请，请核对行程。','R-TRV-01')
  const duplicate=t=>t.reimbursed===true || rows.some(e=>e.form_code==='TRAVEL_EXPENSE' && e.trip_no===t.application_no && ['已通过','审批中'].includes(e.status))
  if(trips.every(duplicate))return fail('该行程已有报销记录，不能重复报销。','R-TRV-06')
  trips=trips.filter(t=>!duplicate(t))
  if(trips.some(t=>t.reimbursed!==false))return fail('原单报销状态不明确，请重新核实。','R-TRV-06')
  if(trips.length>1)return needs('有多张上海申请，请选择要关联的原单。',trips.map(({application_no,dates,destination})=>({application_no,dates,destination})))
  const row=trips[0], trip=details?.get(row.application_no), d=trip?.data
  if(request.trip_no && request.trip_no!==row.application_no)return fail('未能核实指定的本人原单。','R-TRV-01')
  if(!row.application_no || trip?.form_code!=='TRIP' || trip.application_no!==row.application_no || trip.status!=='已通过' ||
     d?.destination!==row.destination || !iso(d.start_date) || !iso(d.end_date) || d.start_date>d.end_date ||
     row.dates?.replace(/\s/g,'')!==d.start_date+'至'+d.end_date)return fail('原单详情与列表未核对一致。','R-TRV-01')
  if(trip.reimbursed===true)return fail('该行程已报销。','R-TRV-06')
  const elapsed=(Date.parse(asOf)-Date.parse(d.end_date))/day
  if(elapsed<0 || elapsed>30)return fail('仅可在行程结束后 30 日内报销。','R-TRV-04')
  return {trip}
}

// Changes reference one-based row numbers. Omitted fields are preserved. New facts
// must occur in the employee message, never in form examples or the trip budget.
function supported(key,value,message){
  const s=message.normalize('NFKC').replace(/(?<=\d),(?=\d{3}\b)/g,'')
  if(key==='type')return types.includes(value) && ({'住宿':/住宿|酒店|住了|宾馆|房费|住[了共]?[一二两三四五六七八九\d]+晚/,'城市间交通':/城市间交通|高铁|火车|机票|动车|航班/,'市内交通':/市内交通|打车|出租车|网约车|地铁/})[value].test(s)
  if(key==='amount'){
    const amounts=s.replace(/(?:票号|发票号码?|行程单号)\s*[:为]?\s*[\w-]+/g,' ')
    return [...amounts.matchAll(/(?<![\d.A-Za-z-])\d+(?:\.\d+)?(?![\d.A-Za-z-]|\s*[年月日号晚张笔天])/g)].some(m=>Number(m[0])===value)
  }
  if(key==='nights')return Number.isInteger(value) && ([...s.matchAll(/(\d+)\s*晚/g)].some(m=>Number(m[1])===value) || (value>=1 && value<=9 && s.includes('零一二三四五六七八九'[value]+'晚')) || (value===2&&s.includes('两晚')))
  if(key==='date'){
    if(!iso(value))return false
    const [,month,date]=value.split('-')
    return s.includes(value) || [...s.matchAll(/(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/g)].some(m=>Number(m[1])===Number(month) && Number(m[2])===Number(date))
  }
  if(key==='invoice_no')return typeof value==='string' && /^[A-Za-z0-9_-]+$/.test(value) && s.split(/[^A-Za-z0-9_-]+/).includes(value)
  return typeof value==='string' && !!value.trim() && message.includes(value)
}
export function prepare(ctx,request,previous){
  const {employee,schema,policy,message,turn}=ctx
  if(!employee?.工号 || !employee.职级 || !message || !turn)return fail('缺少身份或本人消息，无法核实草稿。')
  if(!request || !Array.isArray(request.items))return fail('缺少结构化明细。')
  const prior=previous?.employee===employee.工号 ? previous : null
  const checked=select(ctx,request,prior)
  if(!checked.trip)return checked
  const {application_no:trip_no,data}=checked.trip
  if(!compatible(schema))return fail('未取得兼容的实时差旅报销表单或规则，请重新核对。')
  const old=prior?.trip_no===trip_no?prior:null
  if(old?.turn===turn)return fail('本轮已处理，请勿重复添加。')
  const items=structuredClone(old?.items??[]), sources=structuredClone(old?.sources??[])
  // Recover a single explicit lodging total even when the language model missed the row.
  if(!request.items.length&&!items.length&&/\d\s*(?:元|块)/.test(message)){
    const s=message.normalize('NFKC').replace(/(?<=\d),(?=\d{3}\b)/g,'')
    const lodging=s.match(/(?:住宿|酒店|房费)(?:住了?)?\s*(\d+|[一二两三四五六七八九])\s*晚[，,\s]*(?:一共|总共|共|合计|实付)\s*(\d+(?:\.\d{1,2})?)\s*(?:元|块)/)
    if(!lodging||s.match(/\d\s*(?:元|块)/g)?.length!==1||/预算|预计|举例|例如|不是|退款|作废|能报|可报|不要|别报/.test(s))
      return needs('本轮金额未记入明细。请分别说明实际费用类型和金额，核对后再继续。')
    const nights=Number(lodging[1])||'零一二三四五六七八九'.indexOf(lodging[1].replace('两','二'))
    request={...request,items:[{type:'住宿',nights,amount:Number(lodging[2])}]}
  }
  const touched=new Set()
  for(const change of request.items){
    if(!change || typeof change!=='object')return fail('费用明细格式有误。')
    const index=change.line==null?items.length:change.line-1
    if(!Number.isInteger(index)||index<0||index>items.length||touched.has(index) ||
       (change.line!=null && index===items.length && !change.type))return needs('请明确需要修改的明细行号。')
    touched.add(index)
    const row=items[index]??={}, trace=sources[index]??={}
    for(const key of fields){
      const value=change[key]
      if(value==null || value==='' || row[key]===value)continue
      if(!supported(key,value,message))return needs('请核对第'+(index+1)+'笔的'+names[fields.indexOf(key)]+'，未从本轮原话确认，未更改草稿。')
      row[key]=value
      trace[key]=turn
    }
    if(!Object.keys(row).length)return needs('请提供这笔费用的类型和实付金额。')
  }
  const changed=!old || !isDeepStrictEqual(items,old.items)
  const version=(prior?.version??0)+Number(changed)
  return auditExpense({employee,schema,policy,trip_no,data,items,sources,version,turn})
}

// Both workspaces share the same integer-cent audit after resolving the
// original trip and grounding each line in user input or a receipt.
export function auditExpense({employee,schema,policy,trip_no,data,items,sources,version,turn}){
  const issuer=ruleIssuer(schema)
  const company=issuer&&companyName(issuer)
  if(!company||policy?.source?.number&&documentIssuer(policy.source.number,20)!==issuer)
    return fail('发票抬头与制度发布单位无法核对，请联系财务。','R-TRV-05')
  const missing=[],violations=[],seen=new Set(),daily=new Map(),summary={}
  const issue=(rule,detail)=>violations.push({rule,detail,basis:schema.rules.find(r=>r.code===rule)?.basis})
  let total=0,over=false
  const verified=policy?.grade===employee.职级 && policy.effective<=data.start_date && cents(policy.rate)
  if(!items.length)missing.push('请逐笔提供费用类型、日期、金额、票号、抬头，住宿另附晚数。')
  for(const [i,row] of items.entries()){
    const label='第'+(i+1)+'笔'+(row.type??'')
    if(row.type!=null&&!types.includes(row.type))issue('R-GEN-01',label+'费用类型不支持，请核实。')
    const absent=fields.filter(k=>row[k]==null && (k!=='nights'||row.type==='住宿'))
    if(absent.length)missing.push(label+'缺'+absent.map(k=>names[fields.indexOf(k)]).join('、'))
    if(row.date && (!iso(row.date)||row.date<data.start_date||row.date>data.end_date))issue('R-GEN-01',label+'日期与行程不符，请核实。')
    if(row.invoice_title && row.invoice_title!==company)issue('R-TRV-05',label+'抬头与当前 OA 报销制度不符，请对照原件核实。')
    if(row.invoice_no){
      if(!/^[A-Za-z0-9_-]{1,64}$/.test(row.invoice_no))issue('R-GEN-01',label+'票号格式异常，请核实原票。')
      const key=row.invoice_no.trim().toUpperCase()
      if(seen.has(key))issue('R-GEN-01',label+'票号重复，请核实。')
      seen.add(key)
    }
    const amount=cents(row.amount)
    if(row.amount!=null && !amount)issue('R-GEN-01',label+'金额应为正数，最多两位小数。')
    if(!amount)continue
    total+=amount
    if(types.includes(row.type))summary[row.type]=(summary[row.type]??0)+amount
    if(row.type==='市内交通' && row.date)daily.set(row.date,(daily.get(row.date)??0)+amount)
    if(row.type==='住宿' && row.nights!=null){
      if(!Number.isSafeInteger(row.nights)||row.nights<1)issue('R-GEN-01',label+'晚数必须为正整数。')
      else if(verified && amount>row.nights*verified){
        if(data.over_standard_reason?.trim() && cents(data.lodging_per_night)*row.nights>=amount)over=true
        else issue('R-TRV-02',label+'共'+row.amount+'元，'+row.nights+'晚，平均每晚'+(amount/100/row.nights).toFixed(2)+'元，超过每晚'+policy.rate+'元，缺少足额事前超标审批。请核对原票，不自动改低金额。')
      }
    }
  }
  for(const [date,sum] of daily)if(sum>15000 && /^P[1-9]$/.test(employee.职级))issue('R-TRV-03',date+'市内交通合计'+sum/100+'元，超过每日150元。')
  if(total>5000000)issue('R-GEN-02','合计超过单张报销单上限50000元。')
  const draft={employee:employee.工号,trip_no,items,sources,version,turn}
  const error=!verified?'尚未核实本次行程适用的住宿制度，不能完成核对。':null
  const state=violations.length?'blocked':missing.length?'needs_input':error?'blocked':'ready'
  const result={form_code:'TRAVEL_EXPENSE',trip_no,version,employee:employee.姓名,purpose:data.purpose,
    dates:[data.start_date,data.end_date],destination:data.destination,
    items:items.map(({invoice_no,...rest},i)=>({line:i+1,...rest,has_invoice:!!invoice_no})),
    total:total/100,summary:Object.fromEntries(Object.entries(summary).map(([k,v])=>[k,v/100])),
    policy:verified?policy:null,...(over?{over_standard_approval_no:trip_no}:{}),
    expected_review:total>500000?'预计直属主管、部门负责人、财务审核，实际以 OA 为准':'预计直属主管、财务审核，实际以 OA 为准',submitted:false}
  return {state,missing,violations,error,draft,result,receipt:null}
}
