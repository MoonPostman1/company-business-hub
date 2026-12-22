import {homedir} from 'node:os'
import {workRoot} from './installation.mjs'
import {join} from 'node:path'
import {readFile,stat} from 'node:fs/promises'
import {parse} from 'yaml'
import {check} from './core.mjs'

// The client can select only a configured provider name, never an endpoint.
export const chatModels={
  deepseek:{label:'DeepSeek API · Flash',model:'deepseek-flash',url:'https://api.deepseek.com/chat/completions'},
  aihubmix:{label:'AIHubMix · DeepSeek V4.1 Flash',model:'deepseek-v4.1-flash',url:'https://aihubmix.com/v1/chat/completions'}
}
const clean=s=>typeof s==='string'?s.trim():''
export async function deepSeekKey({isDemo,local={},env=process.env,home=homedir()}){
  const configured=clean(env.DEEPSEEK_API_KEY)
  if(configured||!isDemo)return configured
  const own=clean(local.DEEPSEEK_API_KEY)
  if(own)return own
  // Reuse this application's existing DeepSeek Harness profile in demo mode.
  // Do not copy credentials to the repository, logs, browser or conversation.
  const path=join(workRoot(home),'1.0/reports/.credentials.yaml')
  try{
    const info=await stat(path)
    if(!info.isFile()||info.mode&0o077||info.uid!==process.getuid())return ''
    const config=parse(await readFile(path,'utf8'),{logLevel:'silent',maxAliasCount:0})
    return clean(config?.refs?.DEEPSEEK_API_KEY)
  }catch{return ''}
}

export function chatConfig({deepseekKey,aiKey}){
  const keys={deepseek:clean(deepseekKey),aihubmix:clean(aiKey)}
  const options=Object.keys(chatModels).filter(id=>keys[id]).map(id=>[id,chatModels[id].label])
  const defaultProvider=keys.deepseek?'deepseek':'local'
  const publicInfo={aiReady:options.length>0,defaultProvider,modelOptions:[...options,['local','本地模式']]}
  function choose(d){
    // Older clients used a boolean instead of a provider name.
    const provider=d.ai===false?'local':d.provider??(d.ai===true&&options.length?options[0][0]:defaultProvider)
    if(provider==='local')return {provider}
    check(typeof provider==='string'&&Object.hasOwn(keys,provider)&&keys[provider],'所选模型未配置，请刷新后重新选择。')
    return {provider,key:keys[provider]}
  }
  return {publicInfo,choose}
}
