import {createHash} from 'node:crypto'
import {today} from './expense.js'

export class ReportError extends Error {}
export function ensure(ok,message){if(!ok)throw new ReportError(message)}
export const validQuarter=q=>typeof q==='string'&&/^20\d{2}Q[1-4]$/.test(q)
export const fmt=n=>(n/100).toLocaleString('zh-CN',{maximumFractionDigits:2})
export const signed=n=>(n>0?'+':'')+fmt(n)
export const pct=(part,total)=>total>0?(part*100/total).toFixed(1)+'%':'—'
export const categories=['城市间交通费','住宿费','市内交通费']
const counts=['出差人次','超标单数']
const quarters=/\b(20\d{2})\s*年?\s*Q\s*([1-4])\b|\b(20\d{2})\s*年?\s*第?\s*([一二三四1-4])\s*季度/gi
const quarterTag=m=>(m[1]||m[3])+'Q'+(m[2]||Number(m[4])||' 一二三四'.indexOf(m[4]))
function matchQuarter(text){
  const m=text.trim().matchAll(quarters).next().value
  return m&&m[0]===text.trim()?quarterTag(m):null
}
export function reportIntent(input,history={},asOf=today()){
  const text=input.normalize('NFKC').trim().replace(/今年|去年/g,x=>String(Number(asOf.slice(0,4))-(x==='去年'?1:0))+'年')
  const matches=[...text.matchAll(quarters)]
  const follow=!!history.waiting && !!matchQuarter(text.replace(/[。!！?？]$/,''))
  const ppt=/PPTX?|幻灯片|演示文稿|费用汇报|差旅汇报|做.*汇报|汇报材料/i.test(text)
  const expense=/费用|差旅|预算|超支|超标单|各部门|部门支出/.test(text)
  if(/个人|我本人|我自己的|我的/.test(text)&&!/各部门|部门汇总/.test(text))return
  if(!follow && !(expense&&(/分析|统计|汇总|超支|排行|预算执行|报表|排名|汇报|情况|开支|查询|查看/.test(text)||matches.length)) &&
     !(ppt&&(expense||matches.length||history.last||/^汇报\s*PPT|^(?:请|帮我)?(?:生成|导出|制作|做)/i.test(text))))return
  if(!follow&&!ppt&&/报销|出差申请|住宿标准|差旅标准|费用标准|费用制度|报销单|审批进度/.test(text)&&!/统计|汇总|按部门|各部门|费用分析/.test(text))return
  const write=follow?history.waiting==='ppt':ppt&&!/不要|无需|不必|不用|别做|怎么|如何|能否|可以吗|能不能|先不/.test(text)
  const relative=text.match(/(?:本|这|上)(?:个)?季度/g)??[]
  if(matches.length+relative.length>1||/同比|环比|对比两个季度/.test(text))
    return {error:'请一次指定一个季度，例如 2026Q3。'}
  let quarter=matches.length?quarterTag(matches[0]):null
  if(relative.length){
    const date=new Date(asOf)
    const n=date.getUTCFullYear()*4+Math.floor(date.getUTCMonth()/3)-(relative[0].startsWith('上')?1:0)
    quarter=Math.floor(n/4)+'Q'+(n%4+1)
  }
  if(!quarter&&history.last&&ppt&&!/季度|20\d\d|Q\d/i.test(text))quarter=history.last
  return {quarter,write}
}
function cents(v,unit){
  ensure(typeof v==='number' && Number.isFinite(v),'OA 金额缺失或格式有误。')
  const n=v*(unit==='万元'?1e6:100)
  ensure(Number.isSafeInteger(Math.round(n))&&Math.abs(n-Math.round(n))<1e-5,'OA 金额无法精确到分。')
  return Math.round(n)
}
function sum(rows,key){
  const n=rows.reduce((a,r)=>a+r[key],0)
  ensure(Number.isSafeInteger(n),'统计合计超出可核实范围。')
  return n
}
const label=s=>typeof s==='string'&&s.trim()&&!/[\p{Cc}\p{Cf}]/u.test(s)
export function analyze(q,raw){
  ensure(validQuarter(q),'请指定季度，例如 2026Q3。')
  if(raw?.ok===false||raw?.error){
    const msg=String(raw?.error?.message??raw?.error)
    if(/暂无|无数据|没有数据|未找到/.test(msg))throw new ReportError(q+' 暂无费用数据，未换用其他季度。')
    throw new ReportError(/权限|未授权|禁止|403/.test(msg)?'当前账号没有部门费用汇总权限。':'OA 未返回可核实的部门统计，请检查登录和权限。')
  }
  ensure(typeof raw?.quarter==='string'&&matchQuarter(raw.quarter)===q,'OA 返回季度不匹配，已停止。')
  ensure(['元','万元'].includes(raw.unit)&&label(raw.source)&&raw.source.length<=85,'OA 统计单位或来源无法核实。')
  ensure(Array.isArray(raw.rows)&&!raw.truncated&&!raw.has_more&&(raw.count==null||raw.count===raw.rows.length),'未取得完整部门统计。')
  ensure(raw.rows.length,q+' 暂无费用数据，未换用其他季度。')
  const money=v=>cents(v,raw.unit)
  const fields=[...categories,...counts].filter(k=>raw.rows.some(r=>r?.[k]!=null))
  const departments=new Set()
  const rows=raw.rows.map(r=>{
    const name=r?.部门?.trim?.()
    ensure(label(name)&&name.length<=32&&!departments.has(name)&&!['合计','总计'].includes(name),'存在重复部门或无效部门名称。')
    departments.add(name)
    const actual=money(r.合计),budget=money(r.预算),delta=actual-budget
    ensure(budget>=0&&Number.isSafeInteger(delta)&&(r.超支额==null||money(r.超支额)===delta)&&
      (r.是否超支==null||r.是否超支===(delta>0)),name+'的实际费用、预算与差额不一致。')
    const row={name,actual,budget,delta}
    for(const k of fields){
      if(counts.includes(k)){
        ensure(Number.isSafeInteger(r[k])&&r[k]>=0,k+'不完整。')
        row[k]=r[k]
      }else row[k]=money(r[k])
    }
    if(categories.every(k=>k in row))ensure(categories.reduce((s,k)=>s+row[k],0)===actual,name+'的费用分项不等于实际合计。')
    return row
  }).sort((a,b)=>b.delta-a.delta||a.name.localeCompare(b.name,'zh-CN'))
  const total=Object.fromEntries(['actual','budget','delta',...fields].map(k=>[k,sum(rows,k)]))
  if(raw.total!=null){
    ensure(typeof raw.total==='object'&&!Array.isArray(raw.total),'OA 合计格式异常。')
    for(const [key,value] of Object.entries(total)){
      const field=({actual:'合计',budget:'预算',delta:'超支额'})[key]??key
      if(Object.hasOwn(raw.total,field))ensure((counts.includes(key)?raw.total[field]:money(raw.total[field]))===value,'OA '+field+'与部门加总不符，暂停导出。')
    }
  }
  const over=rows.filter(r=>r.delta>0),top=over.slice(0,3)
  const gross=sum(over,'delta'),offset=gross-total.delta,leading=sum(top,'delta')
  const source=raw.source.trim()
  const revision=createHash('sha256').update(JSON.stringify([q,source,raw.unit,rows])).digest('hex')
  return {quarter:q,unit:'元',sourceUnit:raw.unit,source,rows,total,top,gross,offset,leading,overCount:over.length,revision}
}

export function describe(a){
  const {total:t,quarter:q,overCount:n,top,gross,offset,leading}=a
  const money=v=>fmt(v)+' 元'
  const net=t.delta===0?'实际与预算持平':t.delta>0?'净超支 '+money(t.delta):'低于预算 '+money(-t.delta)
  const group='排名前三的部门'
  const title=q.slice(0,4)+' 年第'+' 一二三四'[q[5]]+'季度差旅费'+net
  const subtitle=n? n+' 个部门合计超支 '+money(gross)+(offset?'，其余部门结余 '+money(offset):'，其余部门没有结余'):
    '本季 '+a.rows.length+' 个部门均未超支'
  const facts=[
    t.budget?'预算为 '+money(t.budget)+'，实际支出达到预算的 '+pct(t.actual,t.budget)+'。':'本季预算为零，实际支出 '+money(t.actual)+'。',
    n?top[0].name+'占超支总额的 '+pct(top[0].delta,gross)+(top[0].budget?'，超出本部门预算 '+pct(top[0].delta,top[0].budget):'')+'。':
      '本季度有 '+a.rows.filter(r=>r.delta<0).length+' 个部门的实际支出低于预算。',
    n>3?group+'合计超支 '+money(leading)+'，占超支总额的 '+pct(leading,gross)+'。':
      t.出差人次!=null?'本季共出差 '+t.出差人次+' 人次'+(t.超标单数!=null?'，有 '+t.超标单数+' 张超标单':'')+'。':
      '本季有 '+a.rows.filter(r=>r.delta===0).length+' 个部门的支出与预算持平。'
  ]
  const advice=n?'请'+top[0].name+'先核对出差人次和单次成本，说明预算差异的原因。':'请核对未报销的差旅行程，确认是否仍有费用需要入账。'
  return {title,subtitle,facts,advice}
}
