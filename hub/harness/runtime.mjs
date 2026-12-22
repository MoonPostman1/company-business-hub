import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {workRoot} from '../installation.mjs'
import {join} from 'node:path'
import {rmSync,existsSync} from 'node:fs'
import {createInterface} from 'node:readline'
import {profile} from './profile.mjs'

export const binary=()=>process.env.LZX_DSH_BIN||process.env.YUNFAN_DSH_BIN||join(workRoot(),'bin/dsh')
// A fresh checkout includes the same Harness packages used by Docker. An
// explicitly configured CLI still fails closed if its path is incorrect.
export const bundled=()=>!process.env.LZX_DSH_BIN&&!process.env.YUNFAN_DSH_BIN&&!existsSync(binary())
let worker
function start(){
  const home=profile()
  const jobs=new Map()
  const {HOME,USER,PATH,TMPDIR,LANG}=process.env
  const child=spawn(binary(),['--profile','work'],{cwd:home,env:{HOME,USER,PATH,TMPDIR,LANG,DSH_HOME:home},stdio:['pipe','pipe','ignore']})
  let idle,ready=false
  const send=x=>{if(child.stdin.writable)child.stdin.write(JSON.stringify(x)+'\n')}
  const stop=()=>{
    clearTimeout(idle)
    if(worker?.child===child)worker=undefined
    child.stdin.end()
  }
  const removeHome=()=>rmSync(home,{recursive:true,force:true})
  process.once('exit',removeHome)
  const cleanup=()=>{
    stop()
    const error=Object.assign(Error('Harness 运行环境不可用'),{code:'HARNESS_UNAVAILABLE'})
    for(const job of [...jobs.values()])job.finish(error)
    process.off('exit',removeHome)
    removeHome()
  }
  child.once('close',cleanup)
  child.on('error',stop)
  child.stdin.on('error',stop)
  createInterface({input:child.stdout}).on('line',async line=>{
    if(!line.startsWith('YF '))return
    let packet
    try{packet=JSON.parse(line.slice(3))}catch{return}
    const {type,id,seq}=packet
    if(type==='ready'){
      ready=true
      for(const job of jobs.values())send(job.input)
      return
    }
    const job=jobs.get(id)
    if(!job){if(seq)send({seq,content:'已结束'});return}
    if(type==='end'||type==='error')return job.finish(type==='error'?Error('Harness 任务未完成'):null)
    try{
      const result=await job.handle(packet)
      send({...result,seq})
    }catch(err){
      send({seq,content:'操作未执行'})
      job.finish(err)
    }
  })
  return {child,run:({q,tools,signal,handle})=>new Promise((resolve,reject)=>{
    clearTimeout(idle)
    const id='session-'+randomUUID()
    const input={id,q,tools:tools.map(t=>t.function)}
    const unref=value=>{for(const x of [child,child.stdout,child.stdin])x[value]?.()}
    unref('ref')
    const abort=()=>finish(signal.reason)
    const finish=err=>{
      if(!jobs.delete(id))return
      signal.removeEventListener('abort',abort)
      if(err&&ready)send({id,cancel:true})
      if(!jobs.size){
        unref('unref')
        idle=setTimeout(stop,30000).unref()
      }
      if(err)reject(err)
      else resolve()
    }
    jobs.set(id,{input,finish,handle})
    signal.addEventListener('abort',abort,{once:true})
    if(signal.aborted)abort()
    else if(ready)send(input)
  }),stop}
}
process.on('beforeExit',()=>{
  if(worker){
    worker.child.ref()
    worker.stop()
  }
})
export function invokeHarness(request){
  if(bundled())return import('../vercel/harness.mjs').then(({invokeHosted})=>invokeHosted(request))
  worker??=start()
  return worker.run(request)
}

// Accept only ordinary text and the tool messages from the current DSH session.
// Never forward a DSH header, local path, session identity or event log.
export function trajectory(messages){
  return messages.slice(2).map(m=>{
    const content=m.content.filter(b=>b.type==='text').map(b=>b.text).join('')
    if(m.role==='tool')return {role:'tool',tool_call_id:m.toolCallId,content}
    if(m.role!=='assistant')throw Error('Unexpected Harness message')
    return {role:'assistant',content:content||null,tool_calls:m.content.filter(b=>b.type==='tool-call')
      .map(({id,name,arguments:args})=>({id,type:'function',function:{name,arguments:args}}))}
  })
}
