import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {prepare,today} from '../hub/oa/expense.js'
import {Ledger} from '../hub/oa/oa-ledger.js'
import {LiveOA} from './fixtures/oa-events.js'
import {connectOA} from '../hub/oa/oa-client.js'
import {schema} from './form.mjs'

const tr='TR-20260101-010',ex='EX-20260102-010'
const item={type:'市内交通',date:today(),amount:86,invoice_no:'QATEST',invoice_title:'LZX科技有限公司'}
const payload={form_code:'TRAVEL_EXPENSE',data:{trip_no:tr,items:[item]}}
function setup(t,ledger=new Ledger(':memory:')){
  t.after(()=>ledger.close())
  const me={工号:'TEST',姓名:'测试',职级:'P6'}
  const trip={application_no:tr,form_code:'TRIP',status:'已通过',amount:2990,submitted_at:'2026-01-01 12:00:00',
    reimbursed:false,destination:'上海',dates:today()+' 至 '+today(),
    data:{destination:'上海',start_date:today(),end_date:today(),purpose:'测试'}}
  const expense={application_no:ex,...structuredClone(payload),trip_no:tr,title:'测试报销',amount:86,
    status:'审批中',submitted_at:'2026-01-02 12:00:00',approval_flow:[
      {状态:'已通过',节点:'主管',审批人:'甲'},{状态:'审批中',节点:'财务',审批人:'乙'}]}
  const docs=[trip],writes=[],asks=[],reads=[]
  const api={
    identity:async()=>structuredClone(me),
    list:async()=>({count:docs.length,applications:structuredClone(docs)}),
    detail:async n=>{reads.push(n);return structuredClone(docs.find(d=>d.application_no===n))},
    schema:async()=>schema,
    submit:async p=>{
      writes.push(p);docs.push(expense)
      return {ok:true,status:'审批中',application_no:ex,approval_chain:['主管：甲','财务：乙']}
    },
    withdraw:async p=>{
      writes.push(p);docs.find(d=>d.application_no===p.application_no).status='已撤回'
      return {ok:true,status:'已撤回',application_no:p.application_no}
    }
  }
  const agent={id:randomUUID()},gate=new LiveOA(agent.id,ledger,undefined,async()=>api)
  const review=()=>{
    const {draft,...result}=prepare({employee:me,rows:[trip],details:new Map([[tr,trip]]),
      policy:{grade:'P6',rate:600,effective:'2025-01-01'},schema,asOf:today(),turn:'init',
      message:Object.values(item).join(' ')},{items:[item]})
    assert.equal(result.state,'ready')
    gate.review(me.工号,draft,result)
  }
  const send=(text,{outcome='allowed-once',during,rpcId=randomUUID(),fake=false,kind='user'}={})=>{
    const msg={id:randomUUID(),source:{kind,rpcId},content:[{type:'text',text}]}
    return gate.handle(agent,[msg],null,{request:async({toolName,reason})=>{
      const id=randomUUID()
      asks.push({toolName,reason})
      gate.observe({type:'approval/asked',data:{id,toolName,reason}})
      await during?.()
      gate.observe({type:'approval/decided',data:{id:fake?'other':id,outcome}})
      return outcome
    }})
  }
  return {gate,ledger,api,docs,trip,expense,me,writes,asks,reads,review,send}
}

test('真实模式提交精确入参，回查当前节点，原单防重，撤回后重新查单',async t=>{
  const {review,send,writes,asks,reads}=setup(t)
  review()
  const r=await send('确认提交 v1')
  assert.equal(r.state,'done',r.reason)
  assert.equal(r.detail.current_approver,'乙（财务）')
  assert.deepEqual(writes,[payload])
  assert.deepEqual(reads,[tr,tr,ex])
  assert.match(asks[0].reason,/86\.00.*\n.*QATEST/)
  assert.equal((await send('到谁了')).detail.application_no,ex)
  review()
  assert.equal((await send('确认提交')).state,'blocked')
  assert.equal((await send('撤回 '+ex+' 原因：票号需要更正')).state,'withdraw_review')
  assert.equal(asks.length,1)
  assert.equal((await send('确认撤回 '+ex)).state,'done')
  assert.equal(asks[1].toolName,'yunfan_oa__withdraw_application')
  assert.deepEqual(writes[1],{application_no:ex,reason:'票号需要更正'})
  assert.equal((await send('查询审批进度')).detail.status,'已撤回')
  assert.equal((await send('确认撤回')).state,'blocked')
  assert.equal(writes.length,2)
})

test('查询按提交日期和本人单号过滤，不泄露其他申请或错误复用旧单',async t=>{
  const {docs,expense,send,reads,asks}=setup(t)
  docs.push(expense,{form_code:'LEAVE',application_no:'LV-20260102-002'})
  assert.equal((await send('查询审批进度')).choices.length,2)
  assert.equal((await send('查询审批进度 2026-01-02')).detail.application_no,ex)
  assert.equal((await send('查询 '+tr+' 进度')).detail.application_no,tr)
  for(const s of ['查询审批进度 EX-1','查询审批进度 LV-20260102-002','查询审批进度 EX-20260102-999',
    '撤回 '+tr+' 测试','撤回 '+ex+' 原因：','撤回 '+ex+' 和 '+tr,'确认撤回']){
    assert.equal((await send(s)).state,'blocked',s)
  }
  assert.deepEqual(reads,[ex,tr,tr])
  expense.status='已驳回'
  expense.approval_flow=[{审批人:'丙',状态:'已驳回',意见:'缺票',时间:'昨日'}]
  const {detail}=await send(ex)
  assert.deepEqual([detail.reject_reason,detail.rejected_by,detail.rejected_at],['缺票','丙','昨日'])
  assert.equal(asks.length,0)
})

test('伪造确认、旧版本、拒绝、重放和非一次性授权均被拦截',async t=>{
  const {review,send,writes,asks}=setup(t)
  review()
  assert.equal(await send('确认提交',{kind:'agent-message'}),undefined)
  assert.equal((await send('确认提交 v2')).state,'blocked')
  assert.equal(asks.length,0)
  assert.equal((await send('确认提交',{outcome:'rejected',rpcId:'once'})).state,'blocked')
  assert.equal((await send('确认提交',{rpcId:'once'})).state,'blocked')
  assert.equal(asks.length,1)
  assert.equal((await send('确认提交',{fake:true})).state,'blocked')
  assert.equal((await send('确认提交',{outcome:'allowed-always'})).state,'blocked')
  await send('取消')
  assert.equal((await send('确认提交')).state,'blocked')
  assert.equal(writes.length,0)
})

test('授权中变更账号、原单、明细、表单或取消，全部停止',async t=>{
  for(const mutate of [x=>x.me.工号='NEW',x=>x.trip.reimbursed=true,x=>x.gate.plan.draft.items[0].amount=99,
    x=>x.api.schema=async()=>({}),x=>x.gate.invalidate()]){
    const x=setup(t);x.review()
    assert.equal((await x.send('确认提交',{during:()=>mutate(x)})).state,'blocked')
    assert.equal(x.asks.length,1)
    assert.equal(x.writes.length,0)
  }
})

test('撤回仅限本人审批中的差旅单，二次核对节点和状态',async t=>{
  for(const mutate of [d=>d.status='已通过',d=>d.current_approver='他人',d=>d.amount=100]){
    const {docs,expense,send,writes}=setup(t)
    docs.push(expense)
    await send('撤回 '+ex+' 票据错误')
    assert.equal((await send('确认撤回 '+tr)).state,'blocked')
    assert.equal((await send('确认撤回',{during:()=>mutate(expense)})).state,'blocked')
    assert.equal(writes.length,0)
  }
  const {trip,send}=setup(t)
  trip.status='审批中'
  await send('撤回 '+tr+' 日期调整')
  assert.equal((await send('确认撤回')).state,'done')
})

test('提交丢失回执只查单，相同金额不同票号不认领，恢复核对后不重发',async t=>{
  const {api,send,review,writes,expense}=setup(t)
  const accept=api.submit
  api.submit=async p=>{await accept(p);expense.data.items[0].invoice_no='OTHER';throw Error('lost')}
  review()
  assert.equal((await send('确认提交')).state,'unknown')
  review()
  assert.equal((await send('确认提交')).state,'blocked')
  expense.data.items[0].invoice_no=item.invoice_no
  assert.equal((await send('查询提交结果 '+tr)).state,'verified')
  assert.equal(writes.length,1)
})

test('撤回丢失回执从本人详情核实，不能将查单称为成功回执',async t=>{
  const {api,docs,expense,send,writes}=setup(t)
  docs.push(expense)
  const accept=api.withdraw
  api.withdraw=async p=>{await accept(p);throw Error('lost')}
  await send('撤回 '+ex+' 补票')
  assert.equal((await send('确认撤回')).state,'verified')
  assert.equal((await send('查询撤回结果 '+ex)).detail.status,'已撤回')
  assert.equal(writes.length,1)
})

test('OA 校验拒绝逐条返回，业务错误单独处理，均不自动重试',async t=>{
  const {api,review,send,writes}=setup(t)
  const v={rule:'R',title:'测试',detail:'超标',basis:'制度',field:'items',fix:'请核对'}
  api.submit=async p=>{writes.push(p);return {ok:false,violations:[v]}}
  review()
  assert.deepEqual((await send('确认提交')).violations,[v])
  api.submit=async p=>{writes.push(p);return {ok:false,error:'无权限'}}
  review()
  assert.match((await send('确认提交')).reason,/无权限/)
  assert.equal(writes.length,2)
})

test('MCP 写调用不跟随重定向、不重试，携带正确会话和精确参数',async()=>{
  const calls=[]
  const transport=async(url,options)=>{
    assert.equal(options.redirect,'error')
    const {method,id,params}=JSON.parse(options.body)
    if(method==='initialize')return Response.json({id,result:{protocolVersion:'2025-03-26'}},{headers:{'mcp-session-id':'qa'}})
    assert.equal(options.headers['Mcp-Session-Id'],'qa')
    if(method==='notifications/initialized')return new Response(null,{status:202})
    calls.push(params)
    if(params.name==='submit_application')throw Error('lost',{cause:{code:'ECONNRESET'}})
    return Response.json({id,result:{content:[{type:'text',text:JSON.stringify({ok:true,status:'已撤回'})}]}})
  }
  const api=await connectOA(null,{LZX_OA_URL:'https://oa.example.invalid/mcp',LZX_OA_KEY:'test'},transport)
  await assert.rejects(api.submit(payload),/lost/)
  const w={application_no:ex,reason:'更正'}
  assert.equal((await api.withdraw(w)).status,'已撤回')
  assert.deepEqual(calls,[{name:'submit_application',arguments:payload},{name:'withdraw_application',arguments:w}])
})

test('跨会话并发授权后仅有一份请求，未返回回执也不能重新提交',async t=>{
  const a=setup(t)
  const b=setup(t)
  b.gate.ledger=a.ledger
  const writes=[]
  a.api.submit=b.api.submit=async p=>{writes.push(p);throw Error('lost')}
  a.review();b.review()
  const r=await Promise.all([a.send('确认提交'),b.send('确认提交')])
  assert.deepEqual(r.map(x=>x.state).sort(),['blocked','unknown'])
  a.review()
  assert.equal((await a.send('确认提交')).state,'blocked')
  assert.equal(writes.length,1)
})

test('OA 连接超时仅重试只读步骤，提交超时不得重发',async()=>{
  const attempts={}
  const env={LZX_OA_URL:'https://oa.example.invalid/mcp',LZX_OA_KEY:'test-only'}
  const client=await connectOA(null,env,async(url,o)=>{
    const {method,params,id}=JSON.parse(o.body)
    const name=params?.name??method
    attempts[name]=(attempts[name]??0)+1
    if(name==='submit_application'||name==='whoami'&&attempts[name]===1)throw new DOMException('timeout','TimeoutError')
    const result=method==='initialize'?{protocolVersion:'2025-03-26'}:{structuredContent:{工号:'TEST'}}
    return Response.json({result,id})
  })
  assert.equal((await client.identity()).工号,'TEST')
  await assert.rejects(client.submit({form_code:'TRIP',data:{}}),/timeout/)
  assert.equal(attempts.whoami,2)
  assert.equal(attempts.submit_application,1)
})

test('原对话先拦截异地报销，不核对错误原单',async t=>{
  const {send,writes,reads}=setup(t)
  const result=await send('上周深圳那趟帮我报一下，酒店住了两晚，一共 1180 块。')
  assert.match(result.reason,/只支持上海.*财务/)
  assert.equal(writes.length+reads.length,0)
})
test('丢回执存在多个候选时核验票据明细，仅唯一相符时认领',async t=>{
  const {send,api,docs,review,writes,expense}=setup(t)
  review()
  const accept=api.submit
  api.submit=async p=>{
    await accept(p)
    const other=structuredClone(expense)
    other.application_no='EX-20260102-011'
    other.data.items[0].invoice_no='OTHER'
    docs.push(other)
    throw Error('lost')
  }
  await send('确认提交 v1')
  const r=await send('查询提交结果 '+tr)
  assert.equal(r.state,'verified')
  assert.equal(r.detail.application_no,ex)
  assert.equal(writes.length,1)
})
