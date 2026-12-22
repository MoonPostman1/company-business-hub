import {nextDay} from './core.mjs'
import {cityIn,asksRate} from './travel-input.mjs'
import {extractJSON} from './harness/extract.mjs'
import {requireFact} from './oa/oa-records.js'
import {categories} from './oa/invoice.js'
import {invoiceTitles} from './oa/issuer.js'

const fee=/城市间交通|城际交通|高铁票?|动车票?|火车票?|机票|飞机票?|航班|铁路|长途汽车|住宿费?|酒店(?:住宿)?|房费|宾馆|住了?|市内交通费?|市区交通|打车费?|打的|出租车|网约车|公交车?|地铁|滴滴/
export function feeType(s){
  const t=s?.match(fee)?.[0]
  if(t)return /住|宾馆|酒店|房费/.test(t)?categories[1]:/市内|市区|打车|打的|出租|网约|公交|地铁|滴滴/.test(t)?categories[2]:categories[0]
}
const tripCode=/TR-\d{8}-\d+/gi
const text=s=>s.normalize('NFKC').replace(/(?<=\d),(?=\d{3}(?!\d))/g,'').trim()
export const personalOA=q=>/(?:TR|EX)-\d|我的差旅(?:报销|单据)|我的出差(?:单|申请)|出差申请列表|核实上次出差申请|查询(?:提交|撤回)结果|原\s*OA|课堂\s*OA/i.test(q)
export function claimIntent(q,kind){
  if(/^查询提交结果\s*行程-|^核实上次出差申请|^查询撤回结果\s*TR-/i.test(q))return false
  if(/EX-\d|报销单号|准备报销|差旅费?报销|出差.{0,12}报(?:销|了|掉)|报销.{0,12}出差|报销.*TR-|TR-.*报销|我的差旅报销|报销进度|查询提交结果\s*TR-|(?:帮我|给我|申请|办理|想)报(?:个|一下)?差旅费/i.test(q)&&!asksRate(q))return true
  if(/申请出差|出差申请|我的出差单|我的差旅单据|差旅申请|生成出差文件|申请请假|签到|签退|考勤|我的待办|仓库|立项|项目报销|项目进度|请假|调休|年假|发票夹|费用分析|汇报PPT|导出报销|客户建档/.test(q)||asksRate(q))return false
  if(/(?:那趟|这趟|差旅|出差|行程|报销|旅费).{0,8}(?:报掉|报了|报一下|报账|报上)|报销这趟|报销那趟|报旅费/.test(q))return true
  if(/报销|帮我报|报了|报掉|报一下|报账|报回/.test(q)&&(/酒店|住宿|高铁|飞机|打车|机票|差旅|行程|车票|出差/.test(q)||cityIn(q)))return true
  if(/^(?:我想|我要|帮我|申请|我想申请|我要申请|办理)?报销[!！。]?$/.test(q))return true
  return kind==='claim'&&!/^(?:查最新进度|查询进度|撤回)\s*TR-/i.test(q)
}

const digits=s=>Number(s)||'零一二三四五六七八九十'.indexOf(s?.replace('两','二'))
const nth=/第\s*([一二两三四五六七八九十]|\d+)\s*(?:笔|行|项|张)/
const titleRe=new RegExp(String.raw`(?:发票抬头|抬头|购(?:买)?方(?:名称)?)\s*(?:统一|全|都|均|全部)?(?:改成|改为|是|写|为|:)?\s*([\p{L}0-9()·]{2,60}?(?:公司|学校|中心|事务所|集团))|(?:^|[,。\s])(${invoiceTitles.join('|')})(?=[,。\s]|$)`,'u')
const codeRe=/(?:发票号码?|票号|票据号|行程单号|电子客票号|票码)(?:码)?\s*(?:按顺序|依次|分别|都)?\s*(?:改成|改为|是|为|:)?\s*([A-Za-z0-9_-]+(?:\s*(?:、|,|和|及|\/|\s)\s*[A-Za-z0-9_-]+(?![\w-]|月|日|元|号|晚))*)/
const codesOf=s=>s?.split(/[,、/和及\s]+/).filter(Boolean)||[]
const fullDate=/(?<![\d.])(?:(20\d\d)[年/-])?(\d{1,2})[月/-](\d{1,2})(?:日|号)?|(\d{1,2})[日号]|第([一二两三四五六七八九十]|\d+)天|去程|返程|回程|出发当天|回来的那天|首日|最后一天/g
const pad=x=>String(x).padStart(2,'0')
function datesOf(s,start,end){
  let month=start.slice(5,7)
  return [...s.matchAll(fullDate)].map(([token,y,m,d,dom,n])=>{
    if(n)return nextDay(start,digits(n)-1)
    if(!dom&&!d)return /返|回|最后/.test(token)?end:start
    month=pad(m||month)
    const year=y||(month<start.slice(5,7)&&end.slice(0,4)!==start.slice(0,4)?end:start).slice(0,4)
    return year+'-'+month+'-'+pad(dom||d)
  })
}
export function hints(q){
  const a=text(q)
  const refs=[...new Set(a.match(tripCode)?.map(v=>v.toUpperCase()))]
  const cleaned=a.replace(titleRe,'').replace(/从.{2,6}(?=到|去|飞往)/,'')
  const city=cityIn(cleaned)||cleaned.match(/(?:去|前往|目的地是|上周|上上周|本周|这周)([\p{Script=Han}]{2,5}?)(?:出差|的差旅|那趟|的报销)/u)?.[1]
  const week=cleaned.match(/(上上|上|本|这)(?:个)?(?:周|星期)/)?.[1]
  return {refs,city,week}
}
export function withinWeek(start,end,asOf,w){
  if(!w)return true
  const monday=nextDay(asOf,-((new Date(asOf).getUTCDay()+6)%7)+(w==='上上'?-14:w==='上'?-7:0))
  return start<=nextDay(monday,6)&&end>=monday
}

// Let the selected model identify colloquial expense names only. No OCR,
// previous receipts or OA details are included. All money and ticket numbers
// are parsed from the original, never from generated values.
export async function labelFees(q,{key,provider,meter,runHarness},send=fetch){
  const input=q.replace(titleRe,'抬头已遮挡').replace(/(?:[A-Za-z0-9_-]+|\d+)/g,'#')
  const messages=[{role:'system',content:'仅标注员工原话中的实际费用词，按原话顺序返回 JSON {"labels":[{"span":"原文中的费用词","type":"城市间交通或住宿或市内交通"}]}。每个 span 只包含连续费用名词，不能带数字、日期、金额或指令。不能确定的词不要返回。'},
    {role:'user',content:input}]
  const {labels}=await extractJSON({provider,key,meter,runHarness},messages,send,450)
  const result=new Map()
  for(const {span,type} of labels||[]){
    if(!categories.includes(type)||typeof span!=='string'||!/^[\p{Script=Han}]{2,10}$/u.test(span)||!input.includes(span)||feeType(span))continue
    if(!/车|铁|飞|航|乘|宿|房|宾馆|旅店|民宿|客栈|巴士|出行|快线|的士|出租|顺风|轻轨|城际|市内|交通/.test(span)||/提交|通过|修改|审批|预算|申请|报销|参考|标准/.test(span))continue
    result.set(span,type)
  }
  return result
}

const ticket=s=>s.match(codeRe)?.[1]
const title=s=>{const m=s.match(titleRe);return m?.[1]||m?.[2]}
const edit=/改成|改为|改到|改下|改一下|修改|实际是|修正|应为|更正|写错|换成/
const add=/新增|再加|再记|还有|另[一加有]|加一笔|再补一笔/
const cleanObject=o=>Object.fromEntries(Object.entries(o).filter(([,v])=>v!=null&&v!==''))
const amountRe=/(?<![A-Za-z0-9_.-])-?\d+(?:\.\d+)?(?![A-Za-z0-9_.-]|\s*(?:晚|张|天|笔|行|年|月|日|号|%|点))/g
function parsePiece(piece,start,end){
  // A Latin company prefix following a ticket number can look like a second ticket.
  const invoice_title=title(piece),withoutTitle=piece.replace(titleRe,' ')
  const ids=codesOf(ticket(withoutTitle))
  const stripped=withoutTitle.replace(codeRe,' ').replace(tripCode,' ').replace(nth,' ').replace(/税号\s*[:为是]?\s*[A-Za-z0-9]+/,' ')
  const nights=stripped.match(/([一二两三四五六七八九十]|\d+)\s*(?:晚|间夜)/)
  const dates=datesOf(stripped,start,end)
  const rest=stripped.replace(fullDate,' ')
  const amounts=[...rest.matchAll(amountRe)].map(m=>Number(m[0]))
  const type=feeType(stripped)
  const round=type===categories[0]&&/往返|来回|去和回|去程.{0,5}(?:返程|回程)/.test(piece)
  const per=/各|分别|每[程趟张段]/.test(piece)
  const count=Math.max(amounts.length,ids.length,dates.length,round&&per?2:0,1)
  const split=round&&per&&dates.length===0
  const line=piece.match(nth)?.[1]
  const tax=piece.match(/税号\s*[:为是]?\s*([A-Za-z0-9]+)/)?.[1]
  requireFact(!(round&&amounts.length===1&&!per),'往返交通需要分开列。请说明去程、返程各实付多少，或说“往返各…元”。')
  requireFact(!/每晚|一晚[要花]/.test(rest)||!amounts.length||digits(nights?.[1])===1,'住宿请给发票实付总额和晚数，我会按总额计一次。')
  requireFact(!(amounts.length>1&&type==='住宿'&&!/分别|两张/.test(piece)),'住宿出现多个金额，请说明发票合计，避免重复计算。')
  requireFact(!(line&&count>1),'修改同一笔时请只说一个金额、日期和票号。')
  const out=Array.from({length:count},(_,i)=>cleanObject({
    type,amount:amounts[i]??(amounts.length===1&&per?amounts[0]:undefined),
    date:split?(i?end:start):dates[i]??(dates.length===1&&type==='市内交通'&&!/两天|分别在/.test(piece)?dates[0]:undefined),
    nights:nights?digits(nights[1]):undefined,invoice_no:ids[i],invoice_title,tax
  }))
  return {out,line:line&&digits(line),type,dates,ids}
}
function segments(s){
  // Keep a date with the following cost, and a ticket with the preceding one.
  const chunks=s.split(/[。;\n]+|[,、](?=(?:第[一二两三四五六七八九十\d]+[笔行项张天]|(?:20\d\d[年.-])?\d{1,2}[月.-]\d|\d+日|另|再加|还有|去程|返程|回程|往返|来回|高铁|动车|火车|机票|打车|打的|滴滴|网约车|出租车|公交|市内交通|城市间交通|地铁|酒店|住宿|房费|飞机|住了))/)
  const result=[]
  for(const raw of chunks){
    let rest=raw
    for(const m of raw.matchAll(new RegExp(fee,'g'))){
      const i=rest.indexOf(m[0],0)
      if(i<0)continue
      const before=rest.slice(0,i)
      if(feeType(before)&&feeType(before)!==feeType(m[0])&&/\d\s*(?:元|块)|票号/.test(before)){
        result.push(before)
        rest=rest.slice(i)
      }
    }
    if(rest.trim())result.push(rest.trim())
  }
  return result
}
function fillList(rows,field,values,replace){
  const targets=replace?rows:rows.filter(r=>!r[field])
  requireFact(targets.length&&targets.length===values.length,'提供的'+(field==='invoice_no'?'票号':'日期')+'数量和待补笔数不符，请按顺序提供，或说“第几笔”来指定。')
  targets.forEach((r,i)=>{r[field]=values[i]})
}

// Mutate only a private copy; one ambiguous correction must not partly update
// the user's reviewed draft. Ambiguous amounts never authorize a write.
export function updateLines(old,q,start,end,labels=new Map()){
  const rows=structuredClone(old)
  let s=text(q).replace(/(20\d\d)\.(\d{1,2})\.(\d{1,2})/g,'$1-$2-$3').replace(tripCode,' ').replace(/(上上|上|本|这)(?:个)?(?:周|星期)/g,'')
  requireFact(!/编(?:个|造|一下)|随便填|凑票|虚开|绕过|跳过(?:确认|校验)|伪造|预算|为了过|规避|拆票|预计|退款|作废|不是真的|参考价|自动压低|按上限填|帮我编|看着填|编一个/.test(s),'请按真实票据核对。不能编造、使用预算代替实付或绕过校验。')
  for(const [span,type] of labels)s=s.replaceAll(span,type)
  const globalTitle=title(s)
  const shared=globalTitle&&(/全[部都]|所有|统一|抬头(?:都|均)/.test(s)||!nth.test(s)&&(s.match(/抬头|购买方/g)||[]).length===1)
  if(shared)s=s.replace(titleRe,' ')
  const bare=/^(?:20\d\d[年/-])?\d{1,2}[月/-]\d{1,2}[日号]?$|^\d{1,2}[日号]$/
  if(bare.test(s)&&rows.filter(r=>!r.date).length===1)s='日期依次'+s
  if(/^[a-z0-9_-]{4,64}$/i.test(s)&&!bare.test(s)&&rows.filter(r=>!r.invoice_no).length===1&&rows.every(r=>r.amount))s='票号'+s
  if(/^\d+(?:\.\d{1,2})?元?$/.test(s)&&rows.filter(r=>!r.amount).length===1)s='第'+(rows.findIndex(r=>!r.amount)+1)+'笔金额'+s
  let handled=!!shared
  const unused=[]
  let previous
  for(const piece of segments(s)){
    if(!piece||/^(?:合计|总计|一共|总共)\s*[\d.]+元?$/.test(piece))continue
    const {out,line,type,dates,ids}=parsePiece(piece,start,end)
    if(line&&/去掉|移除|删除|不要|不报|删掉/.test(piece)){
      requireFact(rows[line-1]&&segments(s).length===1,'请单独指定要删除的明细行号。')
      rows.splice(line-1,1);handled=true;continue
    }
    if(/已核实|已核对|核实无误|确认无误/.test(piece)&&!type&&!ids.length&&!dates.length&&out[0].amount==null){
      const targets=line?[rows[line-1]]:/全部|所有|都已/.test(piece)?rows:[]
      requireFact(targets.length&&targets.every(Boolean),'请指定已经核实的票据行号。')
      for(const x of targets)x.warnings=[]
      handled=true;continue
    }
    if(!line&&!type&&ids.length&&out.every(x=>x.amount==null)&&!dates.length){
      fillList(rows,'invoice_no',ids,edit.test(piece));handled=true;continue
    }
    if(!line&&!type&&dates.length&&!ids.length&&out.every(x=>x.amount==null)&&/日期|依次|分别/.test(piece)){
      fillList(rows,'date',dates,edit.test(piece));handled=true;continue
    }
    for(const patch of out){
      if(!Object.keys(patch).length)continue
      if(!type&&!line&&patch.amount!=null&&patch.date&&!edit.test(piece)){
        if(/返程|回程/.test(piece)&&previous==='城市间交通')patch.type=previous
        else if(previous==='市内交通'&&/第.{1,2}天/.test(piece))patch.type=previous
        else if(add.test(piece)&&rows.some(r=>r.type==='市内交通'&&r.date===patch.date))patch.type='市内交通'
      }
      if(!type&&!line&&!edit.test(piece)&&!add.test(piece)&&!rows.length&&!patch.amount&&!patch.nights)continue
      let target
      if(line){
        target=rows[line-1]
        requireFact(target,'没有第'+line+'笔，请核对行号。')
      }else if(!add.test(piece)){
        const possible=rows.filter(r=>(!patch.type||r.type===patch.type)&&(!patch.date||!r.date||r.date===patch.date))
        if(edit.test(piece)){
          requireFact(possible.length===1,'要修改哪一笔？可以说“第 2 笔金额改为 124 元”。')
          target=possible[0]
        }else if(possible.length===1&&(!type||!patch.amount||!possible[0].amount)&&
          Object.entries(patch).every(([k,v])=>!possible[0][k]||possible[0][k]===v))target=possible[0]
      }
      if(patch.type)previous=patch.type
      if(target){
        if(patch.type&&patch.type!=='住宿')delete target.nights
        Object.assign(target,patch)
      }else if(!patch.type&&patch.amount==null&&!patch.invoice_no)unused.push(piece)
      else rows.push(patch)
      handled=true
    }
  }
  if(shared)for(const row of rows){
    if(!row.invoice_title||edit.test(q)&&!row.source)row.invoice_title=globalTitle
    else requireFact(row.invoice_title===globalTitle,'有票据的抬头与本次说法不一致，请逐笔核实。')
  }
  requireFact(!unused.length,'有一项未能定位到费用行，请说清第几笔和修改内容。')
  requireFact(rows.length<=30,'请按行程分批核对，每次最多 30 笔。')
  return {rows,handled}
}
