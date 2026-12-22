import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {inflateRawSync} from 'node:zlib'
import {chatModels} from '../chat-models.mjs'
import {callsFor} from './agent-fixture.mjs'
import {preview} from '../vercel/preview.mjs'
const host='lzx-work-example.vercel.app'
export async function sandbox(t,handle){
  const cache=new Map()
  const server=createServer((req,res)=>{
    req.headers.host=host
    return (handle||preview)(req,res,cache)
  })
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  t.after(()=>new Promise(r=>server.close(r)))
  return ()=>{
    let cookie='',actor=''
    return async(path,body,status=200,headers={})=>{
      const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{
        method:body===undefined?'GET':'POST',
        headers:{cookie,origin:'https://'+host,'x-lzx-hub':'1','x-lzx-actor':actor,
          'content-type':'application/json',...headers},
        body:Buffer.isBuffer(body)?body:JSON.stringify(body)})
      const session=r.headers.get('set-cookie')
      if(session){
        assert.match(session,/^__Host-yf_preview=.*HttpOnly; SameSite=Strict;.*Secure/)
        cookie=session.split(';')[0]
      }
      const data=r.headers.get('content-type')?.startsWith('application/json')?await r.json():Buffer.from(await r.arrayBuffer())
      assert.equal(r.status,status,path+' '+(data?.error||''))
      if(data.me)actor=data.me.id
      return data
    }
  }
}

test('Vercel 预览按浏览器隔离，跨请求恢复草稿、确认卡、审批历史和各身份的对话',async t=>{
  const browser=await sandbox(t),a=browser(),b=browser()
  const initial=await a('state')
  assert.equal(initial.hostedPreview,true)
  assert.equal(initial.aiReady,false)
  assert.equal(initial.canManageModels,true)
  assert.equal(initial.travelUser,undefined)
  assert.deepEqual(initial.modelOptions,[['local','本地模式']])
  await b('state')
  assert.deepEqual((await a('model-settings')).providers,initial.visitorProviders)
  await a('model-settings',{action:'save',provider:'deepseek',key:'blocked-test-only'},403)
  await a('agent',{message:'测试',provider:'deepseek'},400)
  await a('agent',{message:'我的待办'},403,{origin:'https://other.vercel.app'})
  const answer=await a('agent',{message:'海川智造项目进度',new_turn:true})
  assert.match(answer.reply_to_user,/68%/)
  const reply=await a('agent',{message:'同意立项申请 REQ-0001',new_turn:true})
  const card=reply.card
  assert.ok(card?.confirm_card_id,reply.reply_to_user)
  const id=reply.conversation_id
  assert.equal((await a('conversation?id='+id)).rows.at(-1).data.card.confirm_card_id,card.confirm_card_id)
  await b('conversation?id='+id,undefined,404)
  await b('confirm',card,409)
  const result=await a('confirm',card)
  assert.equal(result.committed,true)
  assert.deepEqual(await a('confirm',card),result)
  const status=r=>r.requests.find(x=>x.id==='REQ-0001').status
  assert.equal(status(await a('state')),'已通过')
  assert.equal(status(await b('state')),'审批中')
  await a('demo',{user_id:'I71'})
  assert.equal((await a('state')).me.id,'I71')
  await a('conversation?id='+id,undefined,404)
  await a('demo',{user_id:'B71'})
  assert.equal(status(await a('state')),'已通过')
  assert.equal((await a('conversation?id='+id)).rows.at(-1).data.action,'receipt')
})

test('线上演示附件仅本人会话可读，导出和报表经过原有权限校验',async t=>{
  const browser=await sandbox(t),a=browser(),b=browser()
  await a('state')
  await b('state')
  await a('demo',{user_id:'H71'})
  await a('state')
  const body=Buffer.from('标题：测试通知\n第一条 本条用于演示。')
  const file=await a('upload?kind=policy&name=test.md',body)
  const path='file?id='+file.attachment.id
  assert.deepEqual(await a(path),body)
  await b(path,undefined,404)
  const report=await a('agent',{message:'生成全部项目进度 Excel',new_turn:true})
  const sheet=await a('report?'+new URLSearchParams(report.download))
  assert.equal(sheet.subarray(0,2).toString(),'PK')
})

test('线上访客各自提供密钥，跨会话并发调用 Harness，密钥不进入工具、对话和临时账本',async t=>{
  const original=globalThis.fetch,calls=[],visitors={deepseek:'fixture-key-one',aihubmix:'fixture-key-two'}
  let cache
  const browser=await sandbox(t,(req,res,data)=>{cache=data;return preview(req,res,data)})
  const a=browser(),b=browser()
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    if(String(url).startsWith('http://127.0.0.1:'))return original(url,init)
    const body=JSON.parse(init.body)
    calls.push({url,auth:init.headers.Authorization,body,redirect:init.redirect})
    if(init.headers.Authorization.endsWith('-invalid'))return new Response('no access',{status:401})
    const message=body.max_tokens===8?{content:'OK'}:body.messages.at(-1).role==='tool'?
      {content:'海川智造的项目进度为 68%。'}:callsFor(['projectInfo',{project_id:'P001'}])
    return Response.json({choices:[{message}]})
  })
  await a('state')
  await b('demo',{user_id:'I71'})
  assert.equal((await b('state')).canManageModels,true)
  assert.equal((await b('model-settings')).hostedPreview,true)
  await b('model-settings',{action:'save',provider:'aihubmix',key:visitors.aihubmix},403)
  await b('model-settings',{action:'test',provider:'constructor',key:visitors.aihubmix},400)
  await b('model-settings',{action:'test',provider:'aihubmix',key:visitors.aihubmix},403,{'x-lzx-actor':''})
  await a('agent',{message:'hi',provider:'local',visitor_key:visitors.deepseek},400)
  await a('agent',{message:visitors.deepseek,provider:'deepseek',visitor_key:visitors.deepseek},400)
  assert.equal(calls.length,0)
  assert.deepEqual(await b('model-settings',{action:'test',provider:'aihubmix',key:visitors.aihubmix}),{ok:true})
  const ask=(request,provider)=>request('agent',{message:'查看海川智造项目进度',new_turn:true,provider,visitor_key:visitors[provider]})
  const results=await Promise.all([ask(a,'deepseek'),ask(b,'aihubmix')])
  for(const [i,provider] of Object.keys(visitors).entries()){
    const r=results[i]
    assert.equal(r.mode,'model',r.notice)
    assert.equal(r.engine,'harness')
    assert.equal(r.provider,provider)
    assert.match(r.reply_to_user,/68%/)
    const providerCalls=calls.filter(x=>x.url===chatModels[provider].url)
    assert.equal(providerCalls.length,i+2)
    assert.ok(providerCalls.every(x=>x.auth==='Bearer '+visitors[provider]&&x.redirect==='error'))
    assert.equal(providerCalls.at(-1).body.messages.at(-1).role,'tool')
  }
  assert.equal(calls.length,5)
  await b('agent',{message:'查看项目',provider:'deepseek'},400)
  const retry=await a('agent',{message:'海川智造项目进度',new_turn:true,provider:'deepseek',visitor_key:'fixture-key-invalid'})
  assert.match(retry.notice,/401/)
  assert.equal(retry.mode,'fallback')
  assert.equal((await b('state')).aiReady,false)
  assert.equal((await a('model-settings')).providers.every(p=>p.source==='empty'),true)
  for(const value of cache.values())assert.doesNotMatch(inflateRawSync(Buffer.from(value,'base64')).toString(),/fixture-key-/)
  assert.doesNotMatch(JSON.stringify([results,retry,...calls.map(x=>x.body)]),/fixture-key-/)
})

test('托管环境停止不被模型请求排队阻塞，跨访客不能取消，停止后可从未完成任务重试',async t=>{
  const browser=await sandbox(t),a=browser(),b=browser(),original=globalThis.fetch
  await a('state')
  await b('state')
  const started=Promise.withResolvers()
  let aborted=false
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    if(String(url).startsWith('http://127.0.0.1:'))return original(url,init)
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>resolve(new Response('test timeout',{status:504})),4000)
      init.signal.addEventListener('abort',()=>{
        clearTimeout(timer)
        aborted=true
        reject(init.signal.reason)
      },{once:true})
      started.resolve()
    })
  })
  const operation_id=crypto.randomUUID()
  const request=a('agent',{provider:'deepseek',visitor_key:'fixture-stop-only',operation_id,new_turn:true,message:'查询海川智造项目进度'})
  await Promise.race([started.promise,request.then(()=>assert.fail('未进入模型环节'))])
  await b('agent/cancel',{operation_id},404)
  assert.equal(aborted,false)
  assert.equal((await a('agent/cancel',{operation_id})).stopped,true)
  const reply=await request
  assert.equal(aborted,true)
  assert.ok(!reply.card&&reply.retryable,reply.reply_to_user)
  assert.match(reply.reply_to_user,/已停止/)
  await a('agent/cancel',{operation_id},404)
  const task=(await a('memory')).tasks.find(x=>x.id===reply.conversation_id)
  assert.equal(task.stage,'可重试')
  const resumed=await a('agent',{provider:'local',message:'重新核对',resume_task:task.id})
  assert.equal(resumed.project_id,'P001')
  assert.deepEqual((await a('memory')).tasks,[])
})
test('访客偏好严格隔离，临时会话退出后立即失效',async t=>{
  const client=await sandbox(t),a=client(),b=client()
  await a('state')
  await b('state')
  const prefs=await a('memory',{action:'save',confirmed:true,enabled:true,values:{format:'Word'}})
  assert.equal(prefs.temporary,true)
  assert.deepEqual((await b('memory')).values,{})
  assert.equal((await a('memory')).values.format,'Word')
  const r=await a('agent',{new_turn:true,temporary:true,message:'按我习惯的格式出一份月报'})
  assert.equal(r.download.format,'pptx')
  assert.equal((await a('conversation?id='+r.conversation_id)).temporary,true)
  assert.equal((await a('conversations')).chats.length,0)
  await a('temporary/end',{id:r.conversation_id})
  await a('conversation?id='+r.conversation_id,undefined,404)
  await a('demo',{user_id:'S71'})
  await a('state')
  assert.deepEqual((await a('memory')).values,{})
  await a('demo',{user_id:'B71'})
  await a('state')
  assert.equal((await a('memory')).values.format,'Word')
})
