import {mkdtemp,rm,writeFile,readFile,readdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {deflateRawSync,inflateRawSync} from 'node:zlib'
import {invokeHosted} from './harness.mjs'
import {application} from '../server.mjs'
import {memory,threadBody} from '../store.mjs'
import {demo} from '../seed.mjs'
import {hash,Problem} from '../core.mjs'
import {readDocument} from '../documents.mjs'

// This entry point never launches the desktop server or loads machine credentials.
// Cache values are disposable demo snapshots, never a production ledger.
const cookie='__Host-yf_preview'
const key=id=>'yunfan-demo-v1-'+hash(id)
const filePattern=/^[a-f0-9-]{36}(?:\.json)?$/
const queues=new Map()
const operations=new Map()
function stopChannel(cache,sid){
  const operationKey=(uid,op)=>'yunfan-op-'+hash(JSON.stringify([sid,uid,op]))
  const options={name:'yunfan-preview',ttl:180}
  return {
    async watch(uid,op,controller){
      const ref=operationKey(uid,op)
      operations.set(ref,controller)
      // Cancellation must not queue behind the model request. Only the
      // operation marker crosses instances, never an API key or prompt.
      let active=true,timer
      const poll=async()=>{
        try{if(await cache.get(ref)==='stop'&&active)controller.abort()}catch{}
        if(active&&!controller.signal.aborted)timer=setTimeout(poll,500)
      }
      try{
        await cache.set(ref,'running',options)
        timer=setTimeout(poll,500)
      }catch{}
      return async()=>{
        active=false
        clearTimeout(timer)
        operations.delete(ref)
        try{await cache.delete(ref)}catch{}
      }
    },
    async stop(uid,op){
      const ref=operationKey(uid,op)
      const local=operations.get(ref)
      if(local){local.abort();return true}
      if(await cache.get(ref)!=='running')return false
      await cache.set(ref,'stop',options)
      return true
    }
  }
}

async function readUpload(root,bytes,ext){
  if(['.pdf','.png','.jpg','.jpeg'].includes(ext))
    throw new Problem('线上预览未启用 Mac 图片和 PDF 文字识别。',503)
  return readDocument(root,bytes,ext)
}

async function respond(req,res,cache,id,root){
  const raw=id&&await cache.get(key(id))
  const snapshot=raw?JSON.parse(inflateRawSync(Buffer.from(raw,'base64'),{maxOutputLength:12*1024*1024})):null
  const prior=snapshot?.expires>Date.now()?snapshot:{}
  const log=prior.log||[],done=new Map(prior.done)
  const threads=new Map((prior.threads||[]).map(([uid,rows])=>[uid,new Map(rows)]))
  const preferences=new Map(prior.preferences)
  const checkpoints=new Map((prior.checkpoints||[]).map(([uid,rows])=>[uid,new Map(rows)]))
  const store=memory(prior.state||demo(),{log,done,threads,visitor:true,preferences,checkpoints})
  const sessions=new Map(),cards=new Map(prior.cards)
  if(prior.user){
    const rows=await store.readThreads(prior.historyOwner||prior.user)
    sessions.set(id,{user:prior.user,id,historyOwner:prior.historyOwner||prior.user,expires:prior.expires,active:prior.active,
      threads:new Map([...rows,...(prior.temporary||[])].map(t=>[t.id,t])),operations:new Map()})
  }
  for(const [name,content] of prior.files||[]){
    if(!filePattern.test(name))throw Error('Invalid demo attachment')
    await writeFile(join(root,name),Buffer.from(content,'base64'),{mode:0o600,flag:'wx'})
  }

  // Delay the HTTP response until the confirmation card or receipt is saved.
  const {api,handle}=application({store,root,isDemo:true,readUpload,preview:{cards,sessions,runHarness:invokeHosted,...stopChannel(cache,id)}})
  const headers={}
  let status,body
  const buffer={
    setHeader:(name,value)=>{headers[name]=value},
    writeHead:(code,extra)=>{status=code;Object.assign(headers,extra)},
    end:data=>{body=data}
  }
  if(!prior.state)await api.tick()
  await handle(req,buffer)
  const session=sessions.values().next().value
  if(session&&status<400&&(req.method==='POST'&&!['/api/model-settings','/api/agent/cancel'].includes(req.url.split('?')[0])||!prior.state)){
    const {user,active,expires}=session
    const files=[]
    for(const name of await readdir(root)){
      if(filePattern.test(name))files.push([name,await readFile(join(root,name),'base64')])
    }
    const temporary=[...(session.threads?.values()||[])].filter(t=>t.temporary&&t.id===active)
      .map(t=>({...threadBody({...t,title:'临时对话',rows:t.rows.slice(-16)},true),temporary:true}))
    const json=JSON.stringify({user,historyOwner:session.historyOwner,active,expires,temporary,preferences:[...preferences],files,log,state:await store.read(),done:[...done],
      cards:[...cards].filter(([,card])=>card.session===session.id&&card.expires>Date.now()),
      checkpoints:[...checkpoints].map(([uid,rows])=>[uid,[...rows]]),
      threads:[...threads].map(([uid,rows])=>[uid,[...rows]])})
    const value=deflateRawSync(json).toString('base64')
    if(value.length>1900000||Buffer.byteLength(json)>12*1024*1024)
      throw new Problem('临时演示空间已满，请使用更小的测试文件或重新开启预览。',413)
    await cache.set(key(session.id),value,{name:'yunfan-preview',ttl:Math.max(1,Math.ceil((expires-Date.now())/1000))})
  }
  if(id&&session?.id!==id&&prior.state)await cache.delete(key(id))
  res.writeHead(status,headers)
  res.end(body)
}

export async function preview(req,res,cache){
  const id=req.headers.cookie?.split(/;\s*/).find(c=>c.startsWith(cookie+'='))?.slice(cookie.length+1)
  const sid=/^[a-f0-9-]{36}$/.test(id)?id:null
  const run=async()=>{
    const root=await mkdtemp(join(tmpdir(),'yf-preview-'))
    try{await respond(req,res,cache,sid,root)}
    finally{await rm(root,{force:true,recursive:true}).catch(()=>{})}
  }
  // Serialize same-session requests on a warm instance. Separate sessions
  // always receive their own seed, confirmation cards and scratch directory.
  const bypass=req.method==='POST'&&req.url.split('?')[0]==='/api/agent/cancel'
  const work=(bypass?Promise.resolve():queues.get(sid)||Promise.resolve()).then(run)
  const tail=work.catch(()=>{})
  if(sid&&!bypass)queues.set(sid,tail)
  try{await work}
  catch(err){
    const known=err instanceof Problem
    if(!known)console.warn('Preview unavailable',err.name)
    if(!res.headersSent){
      res.writeHead(known?err.code:503,{'Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8'})
      res.end(JSON.stringify({error:known?err.message:'临时演示会话不可用，请刷新后重试。'}))
    }
  }finally{if(sid&&queues.get(sid)===tail)queues.delete(sid)}
}
