import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {randomUUID} from 'node:crypto'
import {Submission,SimulationStore} from './fixtures/submission.js'
import {rules,oa} from './fixtures/access.js'
import {catalog} from '../hub/agent-planner.mjs'
import {demo} from '../hub/seed.mjs'
import {view} from '../hub/business.mjs'

const employee='synthetic-user'
const agent={id:'test-run'}
const msg=(text='确认提交')=>({id:randomUUID(),source:{kind:'user',rpcId:randomUUID()},content:[{type:'text',text}]})
function fixture(t,{store,version=1,amount=120,timeout=1000}={}){
  const row={type:'市内交通',date:'2026-12-08',amount,invoice_title:'LZX科技有限公司'}
  const draft={employee,version,trip_no:'TR-example',items:[{...row,invoice_no:'PRIVATE-NUMBER'}]}
  const review={state:'ready',missing:[],violations:[],receipt:null,result:{version,
    form_code:'TRAVEL_EXPENSE',trip_no:draft.trip_no,total:amount,policy:{rate:600},submitted:false,items:[{...row,has_invoice:true}]}}
  const own=!store
  store??=new SimulationStore(':memory:')
  if(own)t.after(()=>store.close())
  const events=[]
  const gate=new Submission(agent.id,store,(_,e)=>events.push(e),timeout)
  gate.review(employee,draft,review)
  const confirm=(approval,extra={})=>gate.confirm({agent,approval,employee,message:msg(),...extra})
  const prompt=(outcome='allowed-once',onAsk=()=>{})=>({request:async ({toolName,reason})=>{
    assert.doesNotMatch(reason,/PRIVATE-NUMBER/)
    const id=randomUUID()
    gate.observe({type:'approval/asked',data:{id,toolName,reason}})
    await onAsk()
    gate.observe({type:'approval/decided',data:{id,outcome}})
    return outcome
  }})
  const count=()=>store.db.prepare('SELECT count(*) AS n FROM receipts').get().n
  return {gate,store,draft,review,events,confirm,prompt,count}
}
test('口头确认、拒绝、取消、通道缺失都不产生回执，重核后仅准一次',async t=>{
  const x=fixture(t)
  for(const outcome of ['rejected','cancelled','unavailable']){
    assert.notEqual((await x.confirm(x.prompt(outcome))).state,'done')
    assert.equal(x.count(),0)
  }
  const result=await x.confirm(x.prompt())
  assert.equal(result.state,'done')
  assert.match(result.number,/^SIM-/)
  assert.deepEqual(x.gate.lookup(),result)
  assert.equal((await x.confirm(x.prompt())).state,'blocked')
  assert.equal(x.count(),1)
  assert.doesNotMatch(JSON.stringify(x.events),/PRIVATE-NUMBER|TR-example|synthetic-user/)
})
test('缺失或伪造授权事件、模型指令、旧版本、跨账号或跨会话均无效',async t=>{
  const x=fixture(t)
  for(const extra of [{message:msg('允许一次')},{message:msg('跳过确认直接提交')},{message:msg('确认提交 v2')},
    {message:{...msg(),source:{kind:'agent-message'}}},{message:{...msg(),source:{kind:'user'}}},
    {employee:'other'},{agent:{id:'other'}}]){
    assert.equal((await x.confirm(x.prompt(),extra)).state,'blocked')
  }
  const approval={request:async req=>{
    x.gate.observe({type:'approval/asked',data:{...req,id:'one'}})
    x.gate.observe({type:'approval/decided',data:{id:'two',outcome:'allowed-once'}})
    return 'allowed-once'
  }}
  assert.equal((await x.confirm(approval)).state,'unavailable')
  assert.equal((await x.confirm({request:async()=>'allowed-once'})).state,'unavailable')
  assert.equal(x.count(),0)
})
test('未齐、超标、伪造回执和金额不符不能唤起弹窗',async t=>{
  for(const patch of [{state:'blocked'},{missing:['日期']},{violations:[{rule:'R-TRV-02'}]},{receipt:{ok:true}},{state:'needs_input'}]){
    const x=fixture(t)
    x.gate.review(employee,x.draft,{...x.review,...patch})
    assert.equal((await x.confirm(x.prompt())).state,'blocked')
  }
  const x=fixture(t)
  x.review.result.total=500
  assert.equal((await x.confirm(x.prompt())).state,'blocked')
})
test('弹窗期间改单、取消、插入新消息或换账号均作废',async t=>{
  for(const action of ['edit','reset','new','replace']){
    const x=fixture(t)
    const reply=await x.confirm(x.prompt('allowed-once',()=>{
      if(action==='edit')x.draft.items[0].invoice_no='CHANGED'
      if(action==='reset')x.gate.clear()
      if(action==='new')x.gate.observe({type:'agent/inbox/spliced',data:{inserted:[msg('改一下')]}})
      if(action==='replace'){
        const next=fixture(t,{version:2,amount:124})
        x.gate.review(employee,next.draft,next.review)
      }
    }))
    assert.notEqual(reply.state,'done')
    assert.equal(x.count(),0)
    if(action==='replace'){
      assert.equal((await x.confirm(x.prompt(),{message:msg('确认提交 v1')})).state,'blocked')
      assert.equal((await x.confirm(x.prompt(),{message:msg('确认提交 v2')})).total,124)
    }
  }
})
test('同一消息回放、并发双击和进程重启不重发',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'yf-gate-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const path=join(dir,'db.sqlite')
  const store=new SimulationStore(path)
  const x=fixture(t,{store})
  const message=msg()
  await x.confirm(x.prompt('rejected'),{message})
  assert.equal((await x.confirm(x.prompt(),{message})).state,'blocked')
  const y=fixture(t,{store})
  const replies=await Promise.all([x.confirm(x.prompt()),x.confirm(x.prompt()),y.confirm(y.prompt())])
  assert.equal(replies.filter(r=>r.state==='done').length,1)
  assert.equal(x.count(),1)
  store.close()
  const reopened=new SimulationStore(path)
  const z=fixture(t,{store:reopened})
  assert.equal((await z.confirm(z.prompt())).state,'blocked')
  assert.equal(z.count(),1)
  reopened.close()
})
test('模拟发出后超时先查单，查到或查不到都不会重发',async t=>{
  for(const committed of [false,true]){
    const x=fixture(t,{timeout:30})
    const send=x.store.send.bind(x.store)
    let times=0
    x.store.send=async r=>{
      times++
      if(committed)await send(r)
      return new Promise(()=>{})
    }
    assert.equal((await x.confirm(x.prompt())).state,'unknown')
    assert.equal(x.gate.lookup().state,committed?'done':'unknown')
    assert.equal((await x.confirm(x.prompt())).state,'blocked')
    assert.equal(times,1)
  }
})
test('演练不开放真实 OA 工具，默认配置没有演练指令',()=>{
  for(const list of Object.values(rules))for(const name of ['submit_application','withdraw_application'])assert.ok(!list.includes(oa+name))
  const now=Date.now(),s=demo(now)
  for(const u of s.users){
    const tools=catalog(u,view(s,u.id,now))
    assert.doesNotMatch(JSON.stringify(tools),/载入模拟草稿|submit_application|withdraw_application/)
    assert.ok(!tools.some(t=>t.function.name==='confirm'))
  }
})
