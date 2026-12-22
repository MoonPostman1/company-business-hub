import {invokeHarness} from './runtime.mjs'
import {chatModels} from '../chat-models.mjs'

// Personal travel intentionally has no access to enterprise memory, any tool,
// or a pending grant. Only copy-checked spans may leave this extraction step.
export async function extractJSON({provider,key,meter,runHarness=invokeHarness},messages,send,limit){
  const {model,url}=chatModels[provider]
  const signal=AbortSignal.timeout(12000)
  let parsed
  const safe=messages.map(m=>({...m,content:m.content.replaceAll(key,'[已隐藏]').replace(/(?:sk-|yf_)[\w-]{8,}/g,'[已隐藏]')}))
  await runHarness({q:'差旅字段核对',tools:[],signal,handle:async packet=>{
    if(packet.type!=='model'||parsed)throw Error('意外的差旅工具调用')
    const done=meter?.model(provider)
    let usage
    try{
      const r=await send(url,{method:'POST',redirect:'error',signal,
      headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
      body:JSON.stringify({model,messages:safe,temperature:0,max_tokens:limit,stream:false,response_format:{type:'json_object'},
        ...(provider==='deepseek'?{thinking:{type:'disabled'}}:{})})})
      if(!r.ok)throw Object.assign(Error('模型连接失败'),{status:r.status})
      const data=await r.json()
      usage=data.usage
      parsed=JSON.parse(data.choices?.[0]?.message?.content)
      done?.(usage)
      return {text:'解析结束'}
    }catch(err){done?.(usage,err);throw err}
  }})
  if(!parsed)throw Error('未取得字段')
  return parsed
}
