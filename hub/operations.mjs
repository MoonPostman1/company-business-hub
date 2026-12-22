import {randomUUID} from 'node:crypto'
import {B,allowed,permit,check,number,hash,cn} from './core.mjs'
import {turnMeter,periodStart,totals} from './telemetry.mjs'
import {retention,eventLimit} from './ops-store.mjs'
import {scenarios,exportCases,sample} from './ops-cases.mjs'
import {checks,warnings} from './ops-health.mjs'
import {chatModels} from './chat-models.mjs'
import {demo} from './seed.mjs'
import {dispatch} from './agent.mjs'

const types=['pending','approved','dismissed'],batch=10
const providerName=id=>{
  check(typeof id==='string'&&Object.hasOwn(chatModels,id),'请选择模型服务。')
  return chatModels[id].label
}
function price(value){
  check(typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=100000&&Math.abs(Math.round(value*1e6)-value*1e6)<0.0001,'每百万 Token 单价应为 0 至 100000 元，最多六位小数。')
  return value
}
function interval(value){
  check(['1','7','30'].includes(value),'统计期间只支持今天、近 7 天或近 30 天。')
  return Number(value)
}
const probeQuestion='海川智造项目现在的实施进度是多少？只查询。'
async function probe(model,now,runHarness){
  // No production records, history, identity, files, directory or preview
  // capability. This is a read-only smoke test of the actual agent pipeline.
  const s=demo(now),u=s.users.find(v=>v.id==='I71')
  const meter=turnMeter({at:now,provider:model.provider})
  const response=await dispatch({...model,q:probeQuestion,now,u,s,runHarness,meter,isDemo:true,history:[]})
  const stats=totals([meter.finish(response)],now,1)
  const project=s.projects.find(v=>v.id==='P001')
  const percentages=[...String(response.reply_to_user).matchAll(/(-?\d+(?:\.\d+)?)\s*[%％]/g)].map(m=>Number(m[1]))
  const passed=response.mode==='model'&&stats.model.calls>=2&&stats.model.failRate===0&&
    response.project_id===project.id&&stats.tools.some(t=>t.name==='projectInfo'&&t.success)&&
    !response.card&&percentages.length>0&&percentages.every(x=>x===project.progress)
  const status=Object.keys(stats.model.errors)[0]
  return {passed,calls:stats.model.calls,tokens:stats.model.reported?stats.model.tokens:null,
    message:passed?'验证通过，已用演示数据核对项目进度。':'未通过。'+(status?'模型响应异常（'+status+'）。':'请检查运行组件、工具调用和回复中的进度。')}
}
export function operationsCenter({store,now,backups,root,runHarness}){
  const repo=store.operations
  if(!repo)return
  const cards=new Map()
  let lost=false,lastCheck,inspecting
  async function record(meter,reply,error){
    try{if(meter)await repo.record(meter.finish(reply,error))}
    catch{lost=true;lastCheck=undefined}
  }
  async function inspect(){
    const [settings,health,backup]=await Promise.all([repo.settings(),checks({store,root,embedded:!!runHarness}),
      backups?backups.status().catch(()=>({enabled:false,error:true})):{enabled:false}])
    return {settings,health,backup,lost}
  }
  // Only the boss session polls this. Coalesce tabs and cap sampling so the
  // agent's normal request path never performs a system health scan.
  async function indicators(){
    const at=now()
    if(lastCheck&&at-lastCheck.at<60000)return lastCheck.count
    if(!inspecting)inspecting=(async()=>{
      try{
        const [data,rows]=await Promise.all([inspect(),repo.list(at,1,500)])
        const count=warnings({...data,stats:totals(rows,at,1)}).length
        lastCheck={count,at}
        return count
      }catch{return 1}
      finally{inspecting=undefined}
    })()
    return inspecting
  }
  async function dashboard(arg,exporting=false){
    const at=now(),days=interval(arg('days')||'7')
    const range=await repo.list(at,days)
    const truncated=range.length>eventLimit
    const rows=truncated?range.slice(0,eventLimit):range
    if(exporting)return exportCases(rows)
    const status=arg('review')||'pending'
    check(types.includes(status),'请选择审核状态。')
    const matched=rows.filter(r=>r.review===status)
    const pages=Math.ceil(matched.length/batch)||1
    const page=Math.min(pages,number(arg('page')||'1','页码',1,eventLimit))
    const cases={status,page,pages,scenarios,
      counts:Object.fromEntries(types.map(k=>[k,rows.filter(r=>r.review===k).length])),
      rows:matched.slice((page-1)*batch,page*batch).map(r=>sample(r))}
    const data={at,days,stats:totals(rows,at,days),cases,...await inspect(),truncated}
    return {...data,alerts:warnings(data)}
  }
  function forget(session){
    for(const [id,c] of cards)if(c.session===session)cards.delete(id)
  }
  async function preview(session,u,input,chat){
    permit(allowed(u,B))
    const {operation,provider}=input,at=now()
    const settings=await repo.settings()
    const details={operation},binding={revision:settings.revision}
    let title,description
    if(operation==='prices'){
      const label=providerName(provider)
      const rates=input.clear===true?null:{input:price(input.input),cached:price(input.cached),output:price(input.output)}
      title='更新费用估算'
      description=label+(rates?' 每百万 Token 输入 '+rates.input+' 元、缓存命中 '+rates.cached+' 元、输出 '+rates.output+' 元。':' 将停止估算费用。')+'仅影响之后的请求。'
      Object.assign(details,{provider,rates})
    }else if(operation==='review'){
      check(typeof input.id==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(input.id)&&['approved','dismissed'].includes(input.verdict),'请核对案例和审核结果。')
      const row=await repo.find(input.id)
      check(row?.review==='pending'&&row.at>=periodStart(at,retention),'此案例已审核或已过期。',409)
      const example=sample(row,input.scenario)
      Object.assign(details,{id:row.id,scenario:example.scenario,verdict:input.verdict,example:example.example})
      title=input.verdict==='approved'?'通过案例审核':'忽略这条案例'
      description=input.verdict==='approved'?'通过后可随题集导出。仅包含以下合成问题和检查项，不会自动发送或调用模型。':'忽略后不会随题集导出。'
    }else if(operation==='probe'){
      const label=providerName(provider)
      binding.keyDigest=hash(chat.choose({provider}).key)
      title='验证模型与工具调用'
      description='将用当前账号的 '+label+' 运行一道合成题，可能产生费用。仅发送演示数据，不读取公司账本。测试题为「'+probeQuestion+'」'
      details.provider=provider
    }else{
      check(backups,'当前环境未启用持久备份。',409)
      if(operation==='automatic'){
        check(typeof input.enabled==='boolean','请选择自动备份状态。')
        title=input.enabled?'开启每日备份':'关闭每日备份'
        description='服务运行时按北京时间每天 02:00 备份，保留最近 7 份自动备份。手动备份不会被清理。'
        details.enabled=input.enabled
      }else if(operation==='backup'){
        title='立即备份'
        description='在当前主机加密保存账本、对话和附件。登录凭据及个人模型密钥不随备份导出。'
      }else{
        check(operation==='restore'||operation==='verify','不支持的运行操作。')
        const file=(await backups.list()).find(f=>f.id===input.id)
        check(file,'备份不存在，请刷新。',404)
        title=operation==='restore'?'恢复为独立副本':'校验备份'
        description=cn(file.at).replace('T',' ')+' · '+file.size+' 字节。'+(operation==='restore'?
          '复核完整性并恢复到新账本。不会覆盖、切换当前账本或恢复登录凭据。':'校验整包、附件和业务引用，不改动账本。')
        details.id=file.id
      }
    }
    for(const [id,c] of cards)if(c.expires<at&&(!c.running||c.finished))cards.delete(id)
    check(cards.size<500,'待核对操作较多，请稍后再试。',429)
    const token='ops-'+randomUUID(),request_id=randomUUID(),expires=at+600000
    cards.set(token,{request_id,expires,details,binding,session:session.id,user:u.id,authority:session.historyOwner})
    return {action:'operations',title,description,data:details,confirm_card_id:token,request_id,expires,preview:true,need_human_confirm:true}
  }
  async function execute(card,chat){
    const {operation,provider,rates,verdict,id,scenario,enabled}=card.details
    if(operation==='prices'||operation==='automatic'){
      const config=await repo.settings()
      check(config.revision===card.binding.revision,'设置已更新，请重新核对。',409)
      if(operation==='automatic')config.automatic=enabled
      else if(rates)config.prices[provider]=rates
      else delete config.prices[provider]
      await repo.configure(config.revision,config)
      return {message:'运行设置已更新。'}
    }
    if(operation==='review'){
      check((await repo.find(id))?.at>=periodStart(now(),retention),'案例已过期。',409)
      await repo.review(id,verdict,scenario)
      return {message:verdict==='approved'?'审核通过，可导出至评测台。':'该案例已忽略。'}
    }
    if(operation==='probe'){
      const model=chat.choose({provider})
      check(hash(model.key)===card.binding.keyDigest,'模型密钥已变更，请重新核对。',409)
      return probe(model,now(),runHarness)
    }
    const file=operation==='backup'?await backups.create():await backups.processFile(operation,id)
    if(operation==='restore')return {...file,message:'副本已恢复并校验。当前账本未切换。'}
    return {id:file.id,attachments:file.attachments,documents:file.counts.hub_documents,
      message:operation==='backup'?'加密备份已保存并校验。':'备份完整性校验通过。'}
  }
  async function decide(session,u,d,chat,commit){
    permit(allowed(u,B))
    const card=cards.get(d.confirm_card_id)
    check(card&&card.expires>=now(),'运行确认卡已失效，请重新核对。',409)
    permit(card.session===session.id&&card.user===u.id&&card.authority===session.historyOwner&&card.request_id===d.request_id)
    if(!commit){
      check(!card.running,'此操作已确认。',409)
      cards.delete(d.confirm_card_id)
      return {ok:true}
    }
    // The promise itself is the replay barrier for double clicks and retries.
    if(!card.running)card.running=(async()=>{
      try{
        const data=await execute(card,chat)
        await store.logOperation(u.id,card.request_id,card.details.operation,now()).catch(()=>{lost=true})
        return {action:'operations',request_id:card.request_id,committed:true,need_human_confirm:false,data}
      }finally{card.finished=true;lastCheck=undefined}
    })()
    return card.running
  }
  async function summary(days){
    const rows=await repo.list(now(),days)
    const stats=totals(rows.slice(0,eventLimit),now(),days)
    const pct=n=>n==null?'暂无样本':n+'%'
    return (days===1?'今天':'近 '+days+' 天')+'共 '+stats.total+' 次对话请求，完成 '+stats.completed+' 次，完成率 '+pct(stats.rate)+'。'+
      '权限拦截 '+stats.blocked+' 次，重复提问 '+stats.repeat+' 次，降级 '+stats.fallback+' 次。'+
      '模型调用 '+stats.model.calls+' 次，失败率 '+pct(stats.model.failRate)+'。'+(rows.length>eventLimit?'本期为最近 5 万次请求。':'')+
      '请在运行中心核对统计口径、费用和备份。'
  }
  return {record,dashboard,indicators,summary,preview,decide,forget}
}
