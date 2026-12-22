import {existsSync,lstatSync,readFileSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'

// Keep existing local accounts, keys, ledgers and the Harness runtime together.
// Never create a second profile for someone upgrading in place.
export function workRoot(home=homedir()){
  const share=join(home,'.local/share')
  const previous=join(share,'yunfan-work')
  return existsSync(previous)?previous:join(share,'lzx-work')
}

export function oaConfig(root=workRoot()){
  const file=join(root,'config/lzx.env')
  const previous=join(root,'config/yunfan.env')
  return existsSync(file)||!existsSync(previous)?file:previous
}

// Pick URL and key from one namespace. A partial new configuration must not
// silently borrow a previously installed account's key.
export function serviceConfig(env,service){
  const name='LZX_'+service+'_'
  const prefix=env[name+'URL']!==undefined||env[name+'KEY']!==undefined?name:'YUNFAN_'+service+'_'
  return {url:env[prefix+'URL'],key:env[prefix+'KEY']}
}

// The signed-in employee, the model and an uploaded file never select an OA
// server. New installations have no binding. Only the operator can opt in.
export function officeService(env,service){
  const {url,key}=serviceConfig(env,service)
  if(!key||!url||!['OA','KB'].includes(service))return
  let parsed
  try{parsed=new URL(url)}catch{return}
  if(parsed.username||parsed.password||url!==parsed.origin+(service==='OA'?'/mcp':''))return
  let uid=env.LZX_OA_USER_ID
  if(parsed.protocol!=='https:'){
    // A previous classroom installation may have an exact endpoint allow-list.
    // It is local, private, outside the sources and absent from distributions.
    if(parsed.protocol!=='http:')return
    const path=join(import.meta.dirname,'..','secrets','oa-compat.local.json')
    try{
      const info=lstatSync(path)
      if(!info.isFile()||info.size>2048||(info.mode&0o077)||info.uid!==process.getuid())return
      const approved=JSON.parse(readFileSync(path,'utf8'))
      if(approved[service]!==url)return
      uid=approved.user
    }catch{return}
  }
  return {url,key,origin:parsed.origin,uid:typeof uid==='string'?uid.trim().toUpperCase():undefined}
}
