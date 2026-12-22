import {invoiceTitles} from './issuer.js'
export const categories=['城市间交通','住宿','市内交通']
const datePattern='(20\\d{2})[年./-](\\d{1,2})[月./-](\\d{1,2})日?'
function dateFrom(m){
  const date=[m[1],m[2].padStart(2,'0'),m[3].padStart(2,'0')].join('-')
  return validDate(date)?date:null
}
const validDate=s=>/^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().startsWith(s)
const matches=(text,pattern,convert=m=>m[1])=>[...new Set([...text.matchAll(pattern)].map(convert).filter(Boolean))]
const one=values=>values.length===1?values[0]:undefined

// Bind values to labels. The tax amount, sales party and trip budget are never
// substitutes for a missing total, purchaser or expense date.
export function extract({text,source,uncertain}){
  const s=text.normalize('NFKC').replace(/[\t \u3000\r]/g,'')
  const warnings=[]
  const codes=matches(s,/(?:发票号码?|电子客票号(?:码)?|行程单号|票号)[:#]?\n?([a-zA-Z0-9][a-zA-Z0-9_-]{3,31})(?![\w-])/g)
  const invoice_no=one(codes)
  if(codes.length>1)warnings.push('识别到多个票号，请按每页一张票拆分原件')
  const titles=matches(s.split(/销售方|销方信息|销方名称/)[0],
    /(?:购买方(?:信息)?(?:\n?名称)?|购方(?:名称)?|发票抬头|抬头|买方名称)[:：]?\n?([\u4e00-\u9fffA-Za-z0-9()·]{2,65}?(?:公司|学校|中心|事务所))(?=$|\n|统一社会|纳税人|税号|地址|开户|名称|购买方)/gm)
  const invoice_title=one(titles)
  const totals=matches(s,/(?:小写\)?|实付(?:金额)?|支付金额|票价|价税合计(?:\(含税\))?|合计金额|总金额|应付金额|^合计)[:=]?\n?(?:人民币)?[¥￥]?\n?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?![\d.,])/gm,m=>Number(m[1].replaceAll(',','')))
  const exact=matches(s,/(?:小写\)?|实付(?:金额)?|支付金额|票价|价税合计)[:=]?\n?(?:人民币)?[¥￥]?\n?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?![\d.,])/g,m=>Number(m[1].replaceAll(',','')))
  const amount=one(exact.length?exact:totals)
  if((exact.length||totals.length)>1)warnings.push('存在多个金额，请核对实付')
  const types=[/铁路|高铁|火车票|机票|航空运输|动车|城市间交通|民航/,/住宿|房费|酒店服务|宾馆/,/网约车|市内交通|出租车|打车|地铁|客运服务.*用车/]
    .flatMap((re,i)=>re.test(s)?[categories[i]]:[])
  const type=one(types)
  const dated=matches(s,new RegExp('(?:乘车日期|行程日期|入住日期|费用日期|消费日期|出行日期|乘机日期|出发日期|住宿日期|用车日期|入住时间|乘车时间):?\\n?'+datePattern,'g'),dateFrom)
  const date=dated.length?one(dated):one(matches(s,new RegExp(datePattern,'g'),dateFrom))
  if(date&&!dated.length)warnings.push('请确认票面日期就是费用日期')
  const nights=type==='住宿'?one(matches(s,/(\d{1,2})(?:晚|间夜)/g,m=>Number(m[1]))):undefined
  if(uncertain)warnings.push('部分文字不清晰，请对照原件')
  if(/红字发票|已作废|负数发票|退款金额|已冲红/.test(s))warnings.push('疑似红字、退款或作废凭证')
  return {source,warnings,items:{type,date,amount,invoice_no,invoice_title,nights},
    excluded:codes.length>1||/红字发票|已作废|负数发票|退款金额|已冲红/.test(s)}
}

export class InvoiceError extends Error {}
export function check(ok,reason){if(!ok)throw new InvoiceError(reason)}
export function normalizeRows(rows){
  check(Array.isArray(rows)&&rows.length>0&&rows.length<=30,'请选择 1 至 30 张票据')
  const seen=new Set()
  return rows.map((r,i)=>{
    const prefix='第 '+(i+1)+' 笔'
    const {type,date,invoice_no,invoice_title}=r
    check(categories.includes(type),prefix+'请选择费用类别')
    check(validDate(date),prefix+'请核对费用日期')
    check(/^\d+(?:\.\d{1,2})?$/.test(String(r.amount)) && +r.amount>0 && +r.amount<=50000,prefix+'请核对实付金额')
    check(typeof invoice_no==='string' && /^[A-Za-z0-9_-]{1,64}$/.test(invoice_no),prefix+'请核对票号')
    check(!seen.has(invoice_no.toUpperCase()),prefix+'票号重复')
    seen.add(invoice_no.toUpperCase())
    check(invoiceTitles.includes(invoice_title)&&invoice_title===rows[0].invoice_title,prefix+'抬头不符，请对照原件和当前 OA 制度')
    if(type==='住宿')check(/^[1-9]\d?$/.test(String(r.nights)),prefix+'请填写实际住宿晚数')
    return {type,date,amount:+r.amount,invoice_no,invoice_title,...(type==='住宿'?{nights:+r.nights}:{})}
  })
}
