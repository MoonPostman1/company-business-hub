import {setTimeout as wait} from 'node:timers/promises'
import {officeService} from '../installation.mjs'

// Server-side MCP connection. No automatic HTTP retry, redirect or fall-back
// transport for calls whose outcome may already have changed the OA.
const protocol='2025-03-26'
const disconnected=e=>['UND_ERR_SOCKET','ECONNRESET','ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT','EPIPE','ECONNREFUSED'].includes(e?.cause?.code)
export function writeIssue(error){
  if(error?.name==='TimeoutError'||error?.name==='AbortError')return '等待 OA 回执超时或中断。'
  if(disconnected(error))return '与 OA 的连接中断，未收到完整回执。'
  if(error?.httpStatus)return 'OA 请求异常（HTTP '+error.httpStatus+'），未收到有效回执。'
  return '未收到可核对的 OA 回执。'
}
export async function connectOA(signal,env=process.env,send=fetch){
  const {url:endpoint,key}=officeService(env,'OA')||{}
  if(!endpoint||!key)throw Error('OA 连接配置不完整')
  const headers={Authorization:'Bearer '+key,'Content-Type':'application/json',Accept:'application/json, text/event-stream'}
  let seq=0
  async function rpc(method,params,notify=false){
    const read=['initialize','notifications/initialized','tools/list'].includes(method) ||
      (method==='tools/call' && ['whoami','query_expense_stats','list_my_applications','get_application','get_form_schema'].includes(params.name))
    for(let n=0;;n++){
      try{return await request(method,params,notify,read&&params?.name!=='query_expense_stats'?10000:30000)}
      catch(error){
        const transient=error.name==='TimeoutError'||disconnected(error)||[502,503,504].includes(error.httpStatus)
        if(!read||signal?.aborted||!transient||n>=2)throw error
        await wait(200*(n+1),undefined,{signal:signal??undefined})
      }
    }
  }
  async function request(method,params,notify,timeoutMs){
    const id=++seq
    const timeout=AbortSignal.timeout(timeoutMs)
    const res=await send(endpoint,{method:'POST',headers:{...headers},redirect:'error',
      signal:signal?AbortSignal.any([signal,timeout]):timeout,
      body:JSON.stringify({jsonrpc:'2.0',method,params,...(notify?{}:{id})})})
    if(!res.ok){
      await res.body?.cancel()
      throw Object.assign(Error('OA 请求失败 '+res.status),{httpStatus:res.status})
    }
    if(notify){await res.body?.cancel();return}
    if(method==='initialize'){
      const sid=res.headers.get('mcp-session-id')
      if(sid)headers['Mcp-Session-Id']=sid
    }
    const json=await res.json()
    if(json.id!==id || json.error || !json.result)throw Error('OA 未返回有效的 MCP 响应')
    return json.result
  }
  const init=await rpc('initialize',{protocolVersion:protocol,clientInfo:{name:'lzx-work',version:'1.0'},capabilities:{}})
  if(!init.protocolVersion)throw Error('OA 握手失败')
  headers['MCP-Protocol-Version']=init.protocolVersion
  await rpc('notifications/initialized',{},true)
  async function call(name,args={}){
    const result=await rpc('tools/call',{name,arguments:args})
    if(result.isError&&name==='query_expense_stats'&&result.content?.some(b=>b.type==='text'&&/暂无(?:费用)?数据|没有费用数据/.test(b.text)))return {ok:false,error:'暂无数据'}
    let value=result.structuredContent
    if(!value){
      try{value=JSON.parse(result.content?.find(b=>b.type==='text')?.text)}catch{/* unstructured error */}
    }
    // Only a structured business refusal can release a write reservation.
    if(result.isError&&!(name==='submit_application'&&value?.ok===false&&
      Array.isArray(value.violations)&&value.violations.length&&!value.application_no))throw Error('OA 工具未返回可核对结果')
    if(!value || typeof value!=='object')throw Error('OA 数据异常')
    return value
  }
  return {
    tools:async()=>(await rpc('tools/list',{})).tools,
    identity:()=>call('whoami'),
    stats:quarter=>call('query_expense_stats',{quarter}),
    list:()=>call('list_my_applications'),
    detail:application_no=>call('get_application',{application_no}),
    schema:()=>call('get_form_schema',{form_code:'TRAVEL_EXPENSE'}),
    tripSchema:()=>call('get_form_schema',{form_code:'TRIP'}),
    submit:payload=>call('submit_application',payload),
    withdraw:payload=>call('withdraw_application',payload)
  }
}
