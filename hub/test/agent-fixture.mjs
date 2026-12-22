import assert from 'node:assert/strict'
import {application} from '../server.mjs'
import {memory} from '../store.mjs'
import {demo} from '../seed.mjs'
import {time} from '../core.mjs'
const initial=time('2026-12-16T11:30')
const callsFor=(...specs)=>({tool_calls:specs.map(([name,args={}],i)=>({id:'step_'+i,type:'function',function:{name,arguments:JSON.stringify(args)}}))})
const toolResult=body=>JSON.parse(body.messages.at(-1).content)
function model(t,respond){
  const original=globalThis.fetch,calls=[]
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(String(url).startsWith('http://127.0.0.1:'))return original(url,options)
    const body=JSON.parse(options.body)
    calls.push(body)
    const message=await respond(body,calls.length,options.signal)
    if(message instanceof Response)return message
    return Response.json({choices:[{message:typeof message==='string'?{content:message}:message}]})
  })
  return calls
}
async function workspace(t,person='B71',modelConfig={},seed=demo(initial)){
  let now=initial,cookie=''
  const store=memory(seed)
  const {server}=application({store,isDemo:true,now:()=>now,...modelConfig})
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  t.after(()=>new Promise(r=>server.close(r)))
  const request=async(path,body,status=200,headers={})=>{
    const r=await fetch('http://127.0.0.1:'+server.address().port+path,{
      method:body===undefined?'GET':'POST',headers:{cookie,'content-type':'application/json','x-lzx-hub':'1',...headers},body:Buffer.isBuffer(body)?body:JSON.stringify(body)})
    if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0]
    const value=await r.json()
    assert.equal(r.status,status,path+' '+(value.error||''))
    return value
  }
  const login=user_id=>request('/api/demo',{user_id})
  await login(person)
  const download=(spec,path='report')=>fetch('http://127.0.0.1:'+server.address().port+'/api/'+path+'?'+new URLSearchParams(spec),{headers:{cookie}})
  return {store,request,login,download,ask:(message,extra={})=>request('/api/agent',{message,...extra}),
    thread:id=>request('/api/conversation?id='+id),confirm:(card,status)=>request('/api/confirm',card,status),advance:ms=>{now+=ms}}
}
export {initial,callsFor,toolResult,model,workspace}
