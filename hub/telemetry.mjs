import {inferScenario} from './ops-cases.mjs'
import {randomUUID} from 'node:crypto'
import {day,dayMS} from './core.mjs'
import {toolNames} from './agent-tools.mjs'
import {chatModels} from './chat-models.mjs'

// One collector per turn, passed explicitly across the shared Harness worker.
// Keep only enums, durations and counters. Arguments, identities, outputs,
// message hashes, model credentials and exception text are never events.
const catalog={...toolNames,delegate:'专业助手协查',travel:'个人差旅',notice:'未定位业务'}
const safeName=x=>typeof x==='string'&&Object.hasOwn(catalog,x)?x:'notice'
const elapsed=start=>Math.max(0,Math.round(performance.now()-start))
const counter=v=>Number.isSafeInteger(v)&&v>=0&&v<1e9?v:null
const code=e=>e?.name==='TimeoutError'?'timeout':e?.name==='AbortError'?'cancelled':
  [401,402,403,408,429].includes(e?.status)?String(e.status):e?.status>=500?'5xx':
  e?.code==='BAD_MODEL_RESPONSE'||e instanceof SyntaxError?'invalid':'network'
const normalize=s=>String(s||'').toLowerCase().replace(/[\s，。？、！,.!?]/gu,'')
const completeStatus=r=>r?.error?'failed':r?.missing_slots?.length||r?.choices?.length||r?.action==='help'?'clarify':r?.card?'preview':'ok'

export function usageOf(usage){
  const input=counter(usage?.prompt_tokens),output=counter(usage?.completion_tokens)
  const total=counter(usage?.total_tokens)??(input!==null&&output!==null?input+output:null)
  const cached=counter(usage?.prompt_cache_hit_tokens??usage?.prompt_tokens_details?.cached_tokens)
  return {input,output,total,cached:input!==null&&cached<=input?cached:null}
}

// Prices are configured per million tokens by the operator. An unknown price,
// split or discount never becomes a fictitious zero charge.
export function costOf({input,output,cached},price){
  if(!price||input==null||output==null)return null
  if(price.cached!==price.input&&cached==null)return null
  return Math.round(((input-(cached||0))*price.input+(cached||0)*price.cached+output*price.output)*1e6)/1e12
}
export function turnMeter({at,temporary,provider,signal}){
  const t0=performance.now()
  const e={id:randomUUID(),at,provider:Object.hasOwn(chatModels,provider)?provider:'local',tools:[],models:[],memory:[]}
  const remember=k=>{if(!e.memory.includes(k))e.memory.push(k)}
  let skip=temporary
  return {
    id:e.id,
    begin(thread,q,choice){
      if(thread.temporary)skip=true
      if(skip||choice)return
      e.hint=inferScenario(q)
      const key=normalize(q)
      if(key.length>=3&&!/^(确认办理|确认提交|允许一次|继续办理|重新核对|继续下一步|第.+个)$/.test(key)){
        const prior=thread.rows.filter(v=>v.user).slice(-3)
        if(prior.some(v=>normalize(v.message)===key))e.repeat=true
      }
      if(thread.rows.length&&/我问的是|我说的是|你理解错|不是这个意思|你搞错了|答非所问|我要查的不是|我要的是|你没听懂/.test(q))e.correction=true
    },
    remember,
    async tool(name,work){
      const start=performance.now(),row={name:safeName(name)}
      e.tools.push(row)
      try{
        const r=await work()
        row.status=completeStatus(r)
        return r
      }catch(err){
        row.status=err?.code===403?'blocked':'failed'
        throw err
      }finally{row.ms=elapsed(start)}
    },
    model(provider){
      const start=performance.now()
      return (usage,error)=>{
        if(!Object.hasOwn(chatModels,provider))return
        e.models.push({provider,model:chatModels[provider].model,ms:elapsed(start),
          status:error?code(error):'ok',...usageOf(usage)})
      }
    },
    finish(reply,error){
      if(skip||reply?.temporary||reply?.privateOps)return
      e.ms=elapsed(t0)
      e.action=safeName(reply?.action||e.tools.at(-1)?.name)
      e.mode=['local','model','fallback'].includes(reply?.mode)?reply.mode:e.models.length?'model':'local'
      if(reply?.applied_filter)remember('preference')
      if(reply?.continuation)remember('draft')
      const phase=reply?.trip?.phase
      if(reply?.intent==='blocked'||reply?.permission_passed===false||error?.code===403)e.status='blocked'
      else if(signal?.aborted||error?.name==='AbortError'||phase==='cancelled')e.status='stopped'
      else if(error||reply?.error||['unknown','stopped'].includes(phase)||reply?.execution?.checks?.some(v=>!v.ok))e.status='failed'
      else if(reply?.card||['review','withdrawReview','authorize'].includes(phase))e.status='preview'
      else if(reply?.missing_slots?.length||reply?.choices?.length||['choose','input','reuse','withdrawReason'].includes(phase))e.status='clarify'
      else if(phase==='switch'||['notice','help'].includes(reply?.action)&&!reply?.preference&&reply?.intent!=='capabilities')e.status='notice'
      else e.status='ok'
      if(e.correction)e.reason='correction'
      else if(e.repeat)e.reason='repeat'
      else if(e.status==='failed')e.reason='failure'
      else if(e.mode==='fallback'||e.models.some(v=>v.status!=='ok'&&v.status!=='cancelled'))e.reason='fallback'
      // Session controls (cancel, click-to-confirm reminders) are intentional
      // notices. Only unresolved agent routes become review candidates.
      else if(e.status==='notice'&&reply?.mode&&!phase&&!reply?.privateOA)e.reason='unresolved'
      if(['blocked','stopped'].includes(e.status))delete e.reason
      if(!e.reason)delete e.hint
      return structuredClone(e)
    }
  }
}

export const periodStart=(at,days)=>Date.parse(day(at)+'T00:00:00+08:00')-(days-1)*dayMS
const ratio=(n,d)=>d?Math.round(n/d*1000)/10:null
const timings=xs=>{
  const t=xs.map(r=>r.ms).sort((a,b)=>a-b)
  return {avg:t.length?Math.round(t.reduce((a,b)=>a+b,0)/t.length):null,p95:t[Math.ceil(t.length*.95)-1]??null}
}
const progress=list=>{
  const count=status=>list.filter(v=>v.status===status).length
  const total=list.length,blocked=count('blocked'),stopped=count('stopped'),notice=count('notice')
  const committed=list.filter(v=>v.status==='preview'&&v.committed).length
  const completed=count('ok')+committed,eligible=total-blocked-stopped-notice
  return {total,completed,eligible,committed,rate:ratio(completed,eligible),blocked,stopped,notice,failed:count('failed'),
    clarify:count('clarify'),pending:count('preview')-committed,fallback:list.filter(v=>v.mode==='fallback').length,
    repeat:list.filter(v=>v.repeat).length,correction:list.filter(v=>v.correction).length,...timings(list)}
}
const modelTotals=rows=>{
  const success=rows.filter(v=>v.status==='ok').length
  const errors={}
  for(const row of rows)if(row.status!=='ok')errors[row.status]=(errors[row.status]||0)+1
  const priced=rows.filter(v=>Number.isFinite(v.cost))
  return {calls:rows.length,success,errors,failRate:ratio(rows.length-success,rows.length),...timings(rows),
    tokens:rows.reduce((n,v)=>n+(v.total||0),0),reported:rows.filter(v=>v.total!=null).length,
    split:rows.filter(v=>v.input!=null&&v.output!=null).length,
    input:rows.reduce((n,v)=>n+(v.input||0),0),output:rows.reduce((n,v)=>n+(v.output||0),0),
    priced:priced.length,cost:priced.length?Number(priced.reduce((n,v)=>n+v.cost,0).toFixed(10)):null}
}
export function totals(rows,at,days){
  const models=rows.flatMap(v=>v.models),tools=new Map()
  for(const r of rows)for(const t of r.tools){
    if(!tools.has(t.name))tools.set(t.name,[])
    tools.get(t.name).push(t)
  }
  const cloud=rows.filter(r=>r.models.length||r.mode==='fallback')
  const memory=rows.filter(v=>v.memory.some(k=>k!=='history'))
  const groups=new Map()
  for(const r of rows){
    const k=day(r.at)
    if(!groups.has(k))groups.set(k,[])
    groups.get(k).push(r)
  }
  return {
    ...progress(rows),cloud:cloud.length,fallbackRate:ratio(cloud.filter(r=>r.mode==='fallback').length,cloud.length),model:modelTotals(models),
    providers:Object.entries(chatModels).map(([provider,{label}])=>({provider,label,...modelTotals(models.filter(v=>v.provider===provider))})),
    tools:Array.from(tools,([name,list])=>{
      const success=list.filter(t=>['ok','preview'].includes(t.status)).length
      return {name,label:catalog[name],calls:list.length,success,rate:ratio(success,list.length),...timings(list),
        clarify:list.filter(t=>t.status==='clarify').length,blocked:list.filter(t=>t.status==='blocked').length,failed:list.filter(t=>t.status==='failed').length}
    }).sort((a,b)=>b.calls-a.calls||a.name.localeCompare(b.name)),
    memory:{used:progress(memory),other:progress(rows.filter(v=>!v.memory.some(k=>k!=='history'))),
      counts:Object.fromEntries(['reference','draft','preference','resume','history'].map(k=>[k,rows.filter(v=>v.memory.includes(k)).length]))},
    trend:Array.from({length:days},(_,i)=>{
      const date=day(at-(days-i-1)*dayMS)
      return {date,...progress(groups.get(date)||[])}
    })
  }
}
