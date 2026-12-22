import {homedir} from 'node:os'
import {workRoot} from './installation.mjs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {accessSync,constants,lstatSync,mkdirSync,readFileSync,renameSync,unlinkSync,writeFileSync} from 'node:fs'
import {check,hash,Problem} from './core.mjs'
import {chatConfig,chatModels,deepSeekKey} from './chat-models.mjs'
import {binary,bundled} from './harness/runtime.mjs'

// Paths and destinations never come from the browser. Only the isolated demo
// adapter below can read process-level credentials or legacy settings.
const valid=key=>typeof key==='string'&&/^[A-Za-z0-9._~+\/=-]{8,512}$/.test(key)&&!key.includes('://')
const privateFile=stat=>!(stat.mode&0o077)&&(!process.getuid||stat.uid===process.getuid())
function load(directory,file){
  try{
    const parent=lstatSync(directory)
    if(!parent.isDirectory()||!privateFile(parent))return {invalid:true}
    const info=lstatSync(file)
    if(!info.isFile()||!privateFile(info)||info.size>514)return {invalid:true}
    const key=readFileSync(file,'utf8').trim()
    return valid(key)?{key}:{invalid:true}
  }catch(err){return err.code==='ENOENT'?{}:{invalid:true}}
}
function store(directory,file,key){
  const temp=join(directory,'.'+randomUUID()+'.key')
  try{
    mkdirSync(directory,{recursive:true,mode:0o700})
    const parent=lstatSync(directory)
    if(!parent.isDirectory()||!privateFile(parent))throw Error()
    if(!key){unlinkSync(file);return}
    writeFileSync(temp,key+'\n',{mode:0o600,flag:'wx'})
    renameSync(temp,file)
  }catch{
    try{unlinkSync(temp)}catch{}
    throw new Problem('无法更新本机密钥，请检查当前系统账号对模型配置目录的访问权限。',500)
  }
}

async function testConnection(provider,key){
  const {model,url}=chatModels[provider]
  try{
    const response=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
      body:JSON.stringify({model,messages:[{role:'user',content:'Reply OK.'}],max_tokens:8,stream:false,
        ...(provider==='deepseek'?{thinking:{type:'disabled'}}:{})})})
    if(!response.ok){
      const reason=({401:'密钥无效或已过期。',402:'模型账户余额不足。',403:'没有该模型的访问权限。',
        404:'模型或接口不可用。',429:'请求过于频繁，请稍后再试。'})[response.status]||'请稍后再试。'
      throw new Problem('连接失败（HTTP '+response.status+'）。'+reason,422)
    }
    const content=(await response.json())?.choices?.[0]?.message?.content
    check(typeof content==='string'&&content.trim(),'接口未返回有效的对话回复，请核对模型权限。',422)
  }catch(err){
    if(err instanceof Problem)throw err
    throw new Problem(err.name==='TimeoutError'?'连接超时，请检查网络后重试。':'无法连接模型服务，请检查网络和提供商状态。',502)
  }
}

export async function demoModels({home=homedir(),env=process.env,local={}}={}){
  const directory=join(workRoot(home),'config/hub-models')
  const managed={deepseek:env.DEEPSEEK_API_KEY?.trim(),aihubmix:env.AIHUBMIX_API_KEY?.trim()}
  const legacy={deepseek:await deepSeekKey({isDemo:true,local,env:{},home}),aihubmix:local.AIHUBMIX_API_KEY?.trim()}
  return fileModels(directory,managed,legacy)
}

// Only the server's authenticated identity selects a personal key store. A
// reissued account starts with fresh keys, a normal password change keeps them.
export function personalModels(root){
  mkdirSync(root,{recursive:true,mode:0o700})
  const info=lstatSync(root)
  check(info.isDirectory()&&privateFile(info),'个人模型配置目录必须为当前用户所有且权限为 700。',500)
  const stores=new Map()
  return (uid,keyspace='')=>{
    check(typeof uid==='string'&&uid.length>0,'请先登录。',401)
    const id=hash(JSON.stringify([uid,keyspace]))
    if(!stores.has(id))stores.set(id,fileModels(join(root,id)))
    return stores.get(id)
  }
}

function fileModels(directory,managed={},legacy={}){
  const ids=Object.keys(chatModels)
  const path=id=>join(directory,id+'.key')
  const saved=Object.fromEntries(ids.map(id=>[id,load(directory,path(id))]))
  const effective=id=>managed[id]||saved[id].key||legacy[id]
  const config=()=>chatConfig({deepseekKey:effective('deepseek'),aiKey:effective('aihubmix')})
  let chat=config()
  function describe(){
    let harnessReady=true
    try{if(!bundled())accessSync(binary(),constants.X_OK)}catch{harnessReady=false}
    return {harnessReady,providers:ids.map(id=>({
      id,label:chatModels[id].label,model:chatModels[id].model,
      source:managed[id]?'environment':saved[id].key?'saved':legacy[id]?'legacy':'empty',
      invalid:!!saved[id].invalid,restoresLegacy:!!saved[id].key&&!!legacy[id]
    }))}
  }
  async function update({provider,action,key}){
    check(ids.includes(provider)&&['save','test','remove'].includes(action),'请选择支持的模型和操作。')
    const typed=typeof key==='string'?key.trim():''
    if(key!==undefined)check(valid(typed),'请粘贴完整的 API Key，不要添加引号、空格或 Bearer 前缀。')
    if(action==='test'){
      check(typed||effective(provider),'请先填写 API Key。')
      await testConnection(provider,typed||effective(provider))
      return {ok:true}
    }
    check(!managed[provider],'此项由启动环境管理，请在启动环境中修改。',403)
    if(action==='save')check(typed,'请先填写 API Key。')
    else check(!typed&&saved[provider].key,'没有可移除的本机密钥。')
    store(directory,path(provider),typed)
    saved[provider]=typed?{key:typed}:{}
    chat=config()
    return {...chat.publicInfo,...describe()}
  }
  return {get publicInfo(){return chat.publicInfo},choose:d=>chat.choose(d),describe,update,
    containsKey:data=>ids.some(id=>effective(id)&&data.includes(effective(id)))}
}

// Hosted demo. No process-wide credentials or disk storage. Return the fixed
// provider catalog to every role, but accept credentials only for this request.
const providers=Object.entries(chatModels).map(([id,{label,model}])=>({id,label,model,source:'empty'}))
function visitorKey(provider,key){
  check(typeof provider==='string'&&Object.hasOwn(chatModels,provider),'请选择支持的模型。')
  check(valid(key),'请在「API 设置」填入自己的 API Key。')
  return key
}
export const visitorModels={
  publicInfo:{...chatConfig({}).publicInfo,visitorProviders:providers},
  describe:()=>({hostedPreview:true,harnessReady:true,providers}),
  choose({provider='local',visitor_key:key}){
    if(provider==='local'){
      check(key===undefined,'本地模式无需密钥。')
      return {provider}
    }
    return {provider,key:visitorKey(provider,key)}
  },
  async update({action,provider,key}){
    check(action==='test','线上演示不提供服务器密钥存储。',403)
    await testConnection(provider,visitorKey(provider,key))
    return {ok:true}
  }
}
