import {check,date,day,hm,nextDay,time,cn,working} from './core.mjs'

// Chinese amount tokens are converted as decimal digits, never floating-point yuan.
const digits='零一二三四五六七八九'
const accounting=s=>s.normalize('NFKC').replace(/[壹贰叁肆伍陆柒捌玖拾佰仟萬億]/g,c=>'一二三四五六七八九十百千万亿'['壹贰叁肆伍陆柒捌玖拾佰仟萬億'.indexOf(c)])
const units={十:10,百:100,千:1000,万:10000,亿:100000000}
function chineseWhole(token){
  const t=token.replaceAll('两','二').replaceAll('〇','零')
  if(/^\d+$/.test(t))return t
  if(/^[零一二三四五六七八九]+$/.test(t))return [...t].map(c=>digits.indexOf(c)).join('')
  if(!/^[零一二三四五六七八九十百千万亿]+$/.test(t))return
  let sum=0,part=0,x=null,small=10000,large=Infinity,zero=false
  for(const c of t){
    const v=units[c]
    if(!v){
      if(x!==null)return
      if(c==='零'){zero=true;continue}
      x=digits.indexOf(c)
    }else if(v<10000){
      if(small<=v||x===null&&(v!==10||part))return
      part+=(x??1)*v;small=v;x=null;zero=false
    }else{
      if(v>=large||!part&&!x)return
      sum+=(part+(x??0))*v;part=0;small=10000;large=v;x=null;zero=false
    }
  }
  // “一千二” and “三万五” are ambiguous. Ask instead of guessing the unit.
  if(x!==null&&!zero&&((small>10&&part)||sum&&!part))return
  if(zero&&x===null)return
  return String(sum+part+(x??0))
}
function compactMoney(input){
  return accounting(input)
    .replace(/([负+\-¥\d零〇一二两三四五六七八九十百千万亿])\s+(?=[零〇一二两三四五六七八九十百千万亿元块角毛分])/g,'$1')
    .replace(/([负+\-¥万亿千百])\s+(?=\d)/g,'$1')
    .replace(/(\d)\s*([wWkK])(?=元|块|$|[，,。;\s；])/g,(_,n,unit)=>n+(/w/i.test(unit)?'万':'千'))
}
export function normalizeAmount(raw){
  const token=compactMoney(String(raw??'').trim()).replace(/^[¥]\s*/,'').replace(/\s*(?:人民币)?元$/,'').replace(/\s+/g,'')
  const fail='请核对完整金额和单位，精确到分，不能截取或四舍五入。'
  check(token.length>0&&token.length<64,fail)
  const scaled=token.match(/^([\d,零〇一二两三四五六七八九十百千]+(?:[.点][\d零〇一二三四五六七八九]+)?)(千万|百万|十万|亿|万|千|百)?$/)
  let main=token,places=0
  if(scaled){
    const suffix=scaled[2]
    if(suffix&&(/^[\d,]+(?:[.点]\d+)?$/.test(scaled[1])||/[.点]/.test(scaled[1]))){
      main=scaled[1];places=({百:2,千:3,万:4,十万:5,百万:6,千万:7,亿:8})[suffix]
    }
  }
  if(/^\d[亿万千百]\d(?:[万千百十]\d?)*$/.test(main))main=main.replace(/\d/g,n=>digits[Number(n)])
  const [a,b='',extra]=main.split(/[.点]/)
  check(extra===undefined&&(!a.includes(',')||/^\d{1,3}(,\d{3})+$/.test(a))&&!/[.点]$/.test(main),fail)
  const whole=chineseWhole(a.replaceAll(',','')),frac=b?chineseWhole(b):''
  check(whole!=null&&frac!=null&&/^[\d零〇一二三四五六七八九]*$/.test(b)&&frac.length<=places+2,fail)
  const joined=whole+frac.padEnd(places,'0').slice(0,places)
  const result=joined.replace(/^0+(?=\d)/,'')+(frac.length>places?'.'+frac.slice(places):'')
  check(/^\d{1,10}(\.\d{1,2})?$/.test(result),fail)
  return result
}
const token=String.raw`[负+\-]?(?:\d+(?:[,，]\d+)*(?:\.\d+)?(?:(?:千万|百万|十万|亿|万|千|百)(?:\d[万千百十]){0,4}\d*)?|[零〇一二两三四五六七八九十百千万亿]+(?:点[零〇一二三四五六七八九]+[亿万千百]?)?)`
const amountLabel='(?:合同金额|合同额|预算|造价|估价|金额|报价|核价|单价|原值|成本|分摊|负担|承担|核销|到账|减免|收款|回款|又回了)'
const afterLabel=new RegExp(amountLabel+'[为是:：改成到达了\\s￥¥]*('+token+')(?![\\d.-]\\d|[%％天项笔年月日])')
const yuanToken=new RegExp('(?<![\\d.负+-])('+token+')\\s*(?:元|块钱?)')
export function amountIn(q,bare=false){
  const input=compactMoney(q)
  const match=input.match(afterLabel)||input.match(yuanToken)||input.match(new RegExp('[¥]\\s*('+token+')'))||
    (bare&&input.trim().match(new RegExp('^('+token+')$')))
  if(!match)return
  const after=input.slice(match.index+match[0].length)
  check(!/^(?:元|块钱?)?\s*[零〇一二两三四五六七八九\d]\s*[角毛分]|^(?:角|毛|[a-zA-Z]{1,3}(?:元|$))/.test(after),'请把金额写成元和小数，例如 3.50 元。')
  check(!/^(?:元|块钱?)?\s*(?:和|及|各|还有|以及|另有|、|或|到|至)\s*[零〇一二两三四五六七八九十百千万亿\d.]+(?:元|万|千|块)/.test(after),'每次请只提供一笔金额。')
  check(!/^[.\d万亿千百]/.test(after)||/[元块钱]$/.test(match[0]),'请写明完整金额和单位。')
  return normalizeAmount(match[1])
}

const pad=v=>String(v).padStart(2,'0')
const weekdays='日一二三四五六'
const relatives={今天:0,今日:0,明天:1,明早:1,明日:1,后天:2,昨天:-1,昨日:-1,前天:-2}
export function monday(today,offset=0){
  return nextDay(today,7*offset-(new Date(today).getUTCDay()+6)%7)
}
const yearOffset={去年:-1,今年:0,明年:1,后年:2}
const dateToken=/(今天|今日|明天|明早|明日|后天|昨天|昨日|前天)|((?:上上|下下|上|下|本|这)?(?:周|星期|礼拜))([一二三四五六日天])|(?<![\d.])(?:(20\d\d)[年\-./]|(去年|今年|明年|后年))?(\d{1,2})[月\-/](\d{1,2})[日号]?(?!\d)/g
export function resolveDateTime(q,today){
  const dates=[]
  let year=today.slice(0,4),lastMonth,lastWeek
  q=q.replace(/(上上|上|下|本|这)个?月(\d{1,2})[号日]/g,(_,word,d)=>{
    const start=new Date(Date.UTC(+today.slice(0,4),+today.slice(5,7)-1+({上上:-2,上:-1,下:1}[word]||0),1))
    return start.toISOString().slice(0,7)+'-'+pad(d)
  }).replace(/(\d{1,2}月)(\d{1,2}[号日]?)(到|至|~|—)(\d{1,2}[号日])/g,'$1$2$3$1$4')
  for(const m of q.matchAll(dateToken)){
    let value
    if(m[1])value=nextDay(today,relatives[m[1]])
    else if(m[2]){
      const qualifier=m[2].replace(/周|星期|礼拜/,'')
      const offset=qualifier?({上上:-2,上:-1,下下:2,下:1})[qualifier]||0:lastWeek||0
      value=nextDay(monday(today,offset),'一二三四五六日'.indexOf(m[3].replace('天','日')))
      lastWeek=offset
    }else{
      if(m[4])year=m[4]
      else if(m[5])year=String(+today.slice(0,4)+yearOffset[m[5]])
      else if(lastMonth===12&&+m[6]===1)year=String(+year+1)
      lastMonth=+m[6]
      value=year+'-'+pad(m[6])+'-'+pad(m[7])
    }
    dates.push({date:value,dt:null,at:m.index})
  }
  const hours=[]
  const clocks=/(凌晨|早上|上午|中午|下午|晚上|晚间|傍晚)?\s*(?<!\d)(\d{1,2}|[一二两三四五六七八九十]{1,3})(?:[:：](\d\d)(?!\d)|[点时](半|一刻|三刻|\d{1,2}分?)?)/g
  let lastPrefix=''
  for(const m of q.matchAll(clocks)){
    const d=dates.findLast(x=>x.at<=m.index)
    const h=Number(chineseWhole(m[2])),mi=Number(m[3]??({半:30,一刻:15,三刻:45}[m[4]]??m[4]?.replace('分','')??0))
    const prefix=m[1]||lastPrefix
    const hour=h<12&&(/下午|晚|傍晚/.test(prefix)||prefix==='中午'&&h<6)?h+12:prefix==='凌晨'&&h===12?0:h
    const clock=pad(hour)+':'+pad(mi)
    lastPrefix=prefix
    hours.push(clock)
    if(d){
      if(d.dt)dates.push({date:d.date,dt:d.date+'T'+clock,at:m.index})
      else d.dt=d.date+'T'+clock
    }
  }
  return {dates:dates.map(({date,dt})=>({date,dt})),hours}
}
export const statedMinutes=q=>{
  const m=q.match(/(半|\d+(?:\.\d+)?|[一二两三四五六七八九十]{1,3})\s*(?:个)?小时/)
  return m?(m[1]==='半'?30:60*Number(/^\d/.test(m[1])?m[1]:chineseWhole(m[1]))):null
}
export function workingEnd(start,minutes,config){
  if(!minutes||!working(start.slice(0,10),config))return
  const [ls,le]=config.lunch.map(hm),h=hm(start.slice(-5))
  if(h<510||h>=1050||h>=ls&&h<le)return
  const end=h+minutes+(h<ls&&h+minutes>ls?le-ls:0)
  if(end<=1050&&Number.isInteger(end))return cn(time(start)+(end-h)*60000)
}

export function periodFor(q,today){
  const {dates}=resolveDateTime(q,today)
  if(dates.length>1&&/(?:到|至|~|—)/.test(q))return {from:dates[0].date,to:dates.at(-1).date}
  if(dates.length===1)return {from:dates[0].date,to:dates[0].date}
  const days=q.match(/(?:近|过去)(\d{1,3})天/)
  if(days&&+days[1])return {from:nextDay(today,1-Number(days[1])),to:today}
  const week=q.match(/(上上|上|本|这|下|下下)(?:周|星期|礼拜)/)
  if(week){
    const from=monday(today,({上上:-2,上:-1,下:1,下下:2})[week[1]]||0)
    return {from,to:nextDay(from,6)}
  }
  const year=q.match(/(20\d\d)(?:年|-)/)?.[1]||String(+today.slice(0,4)+(yearOffset[q.match(/去年|今年|明年|后年/)?.[0]]??0))
  const quarter=q.match(/(?:第?([一二三四1-4])|([上本这下])个?)季度|[Qq]([1-4])/)
  if(quarter){
    const n=quarter[1]||quarter[3],i=n?(Number(n)||'一二三四'.indexOf(n)+1)-1:Math.floor((+today.slice(5,7)-1)/3)+({上:-1,下:1}[quarter[2]]||0)
    const first=new Date(Date.UTC(+year,3*i,1)).toISOString().slice(0,10)
    return {from:first,to:nextDay(new Date(Date.UTC(+year,3*i+3,1)).toISOString().slice(0,10),-1)}
  }
  const ym=q.match(/(?:20\d\d[年-])?(\d{1,2})月|20\d\d-(\d{2})(?!\d)/)
  if(ym)return {month:year+'-'+pad(ym[1]||ym[2])}
  const relative=q.match(/(上上|上|这|本|下)个?月/)
  if(relative)return {month:new Date(Date.UTC(+today.slice(0,4),+today.slice(5,7)-1+({上上:-2,上:-1,下:1}[relative[1]]||0),1)).toISOString().slice(0,7)}
  return /20\d\d年|去年|今年|明年|后年/.test(q)?{year}:{}
}
export function interval(d){
  if(d.from||d.to){
    const from=date(d.from||d.to),to=date(d.to||d.from)
    check(from<=to,'请核对起止日期。')
    return {label:from+' 至 '+to,from,to}
  }
  const label=d.month||d.year
  if(!label)return
  check(/^20\d\d(?:-(?:0[1-9]|1[012]))?$/.test(label),'请核对统计月份或年份。')
  const from=label+(label.length===4?'-01-01':'-01')
  const to=nextDay(new Date(Date.UTC(+label.slice(0,4),label.length===4?12:+label.slice(5),1)).toISOString().slice(0,10),-1)
  return {label,from,to}
}
export const inPeriod=(when,range)=>!range||(typeof when==='number'?day(when):when)>=range.from&&(typeof when==='number'?day(when):when)<=range.to
