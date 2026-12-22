import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fixture,tripRow} from './travel-fixture.mjs'
import {TripRecovery} from '../trip-recovery.mjs'
import {Ledger} from '../oa/oa-ledger.js'
import {connectOA} from '../oa/oa-client.js'

const q='申请出差，2090年12月22日至24日去深圳拜访华南电子谈续约，坐飞机'
const check='查询提交结果'
const restore='重新核对原草稿'
const age=db=>db.exec("UPDATE operations SET created=datetime('now','-3 minutes')")
async function lost(t,options={}){
  const ledger=new Ledger(':memory:')
  const f=await fixture(t,{ledger,...options})
  const send=f.client.submit
  let payload
  f.client.submit=async v=>{
    payload=v
    f.writes.push(v)
    throw Error('disconnect',{cause:{code:'UND_ERR_SOCKET'}})
  }
  f.rows.push(tripRow('上海',7,'2090-12-21','2090-12-25'))
  const original=await f.ask(q)
  assert.match(original.trip.overlaps[0],/上海/)
  const response=await f.grant(await f.ask('提交'))
  assert.equal(response.trip.phase,'unknown')
  assert.match(response.reply_to_user,/连接中断.*\n.*1 张出差单/)
  assert.equal(response.trip.restore,undefined)
  assert.equal(response.trip.original.total,4650)
  f.client.submit=send
  return {...f,ledger,payload,response}
}

test('出差提交中断，换对话按原始指纹恢复，不继承授权，两次回查后才可由本人重新授权',async t=>{
  const {ask,grant,login,response,ledger,writes,payload}=await lost(t)
  const before=await ask(check)
  assert.equal(before.trip.awaiting,true)
  assert.equal(before.trip.restore,undefined)
  assert.match(before.reply_to_user,/两分钟/)
  assert.equal((await ask(restore)).trip.restore,undefined)
  age(ledger.db)
  const other=await login('B71')
  assert.equal((await other.ask(check)).trip.phase,'switch')
  const fresh=await login()
  const list=await fresh.ask('我的出差单')
  assert.equal(list.trip.pending[0].query,response.trip.query)
  const result=await fresh.ask(check,{new_turn:true})
  assert.equal(result.trip.restore,true)
  assert.equal(result.trip.overlaps.length,1)
  assert.equal((await fresh.ask(restore)).trip.recovered,true)
  const auth=await fresh.ask('确认提交出差申请 v1')
  assert.match(auth.trip.auth.reason,/上次未收到回执/)
  assert.match(auth.trip.auth.reason,/日期重叠提醒.*上海/)
  assert.equal((await fresh.grant(auth,'reject')).trip.phase,'cancelled')
  assert.equal(writes.length,1)
  const recovered=await ask(response.trip.query,{new_turn:true})
  assert.equal(recovered.trip.restore,true)
  assert.deepEqual((await ask(restore)).trip.review.data,payload.data)
  const next=await ask('确认提交出差申请 v1')
  assert.equal(writes.length,1)
  const verified=await grant(next)
  assert.equal(verified.trip.phase,'receipt')
  assert.equal(writes.length,2)
  assert.deepEqual(writes[0],writes[1])
  assert.equal((await ask('我的出差单')).trip.pending.length,0)
  assert.equal((await ask(response.trip.query,{new_turn:true})).trip.phase,'verified')
})
test('延迟出单后回查匹配原单，已打开的重新授权也不能再写',async t=>{
  const {ask,grant,client,ledger,payload,writes,response}=await lost(t)
  age(ledger.db)
  await ask(check)
  await ask(restore)
  const dialog=await ask('提交')
  const delayed=await client.submit(payload)
  const result=await grant(dialog)
  assert.equal(result.trip.phase,'stopped')
  assert.match(result.reply_to_user,/变化/)
  assert.equal(writes.length,2) // first request and simulated delayed entry
  const verified=await ask(response.trip.query,{new_turn:true})
  assert.equal(verified.trip.phase,'verified')
  assert.equal(verified.trip.detail.no,delayed.application_no)
  assert.equal(writes.length,2)
})
test('回查失败、历史数据不完整、已返回单号、未匹配的新单，均不能重新申请授权',async t=>{
  const {ask,client,ledger,rows,response,writes}=await lost(t)
  age(ledger.db)
  const orig=client.list
  client.list=async()=>{throw Error('offline')}
  const offline=await ask(check)
  assert.match(offline.reply_to_user,/连不上/)
  assert.equal(offline.trip.restore,undefined)
  client.list=async()=>({...await orig(),truncated:true})
  assert.match((await ask(check)).reply_to_user,/完整/)
  client.list=orig
  rows.push(tripRow('深圳',19,'2090-12-22','2090-12-24'))
  const uncertain=await ask(check)
  assert.equal(uncertain.trip.restore,undefined)
  assert.match(uncertain.reply_to_user,/唯一匹配/)
  rows.pop()
  ledger.db.exec("UPDATE operations SET reference='TR-20901216-001'")
  const ack=await ask(response.trip.query)
  assert.match(ack.reply_to_user,/TR-20901216-001/)
  assert.equal(ack.trip.restore,undefined)
  assert.equal(writes.length,1)
})
test('仅允许一份恢复草稿成功占用原提交记录，即使两边都收到单次授权',async t=>{
  const {login,ledger,writes,client}=await lost(t)
  age(ledger.db)
  const prepare=async()=>{
    const s=await login()
    await s.ask('核实上次出差申请')
    await s.ask(restore)
    const dialog=await s.ask('提交')
    return ()=>s.grant(dialog)
  }
  client.submit=async p=>{writes.push(p);throw Error('response lost')}
  const [a,b]=await Promise.all([prepare(),prepare()])
  const results=await Promise.all([a(),b()])
  assert.deepEqual(results.map(x=>x.trip.phase).sort(),['stopped','unknown'])
  assert.equal(writes.length,2)
})
test('按本人工号和原始内容验签，重启后能查回，损坏或改名的草稿不被接受',async t=>{
  const root=mkdtempSync(join(tmpdir(),'trip-recovery-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const path=join(root,'private.sqlite')
  const first=new TripRecovery(path)
  const {ledger,me}=await lost(t,{recovery:first})
  assert.equal(statSync(path).mode&0o777,0o600)
  const second=new TripRecovery(path)
  assert.equal(second.list(ledger,'someone else').length,0)
  assert.equal(second.list(ledger,me.工号).length,1)
  second.db.exec("UPDATE pending SET total=1")
  assert.equal(second.list(ledger,me.工号).length,0)
  second.close()
})
test('MCP 明确返回校验未通过时保留修改建议，未结构化错误不能当作未出单',async()=>{
  let value={ok:false,violations:[{rule:'A',fix:'修改出发日期'}]}
  const env={LZX_OA_URL:'https://oa.example.invalid/mcp',LZX_OA_KEY:'test'}
  const client=await connectOA(null,env,async(url,options)=>{
    const {method,id}=JSON.parse(options.body)
    if(method==='initialize')return Response.json({id,result:{protocolVersion:'2025-03-26'}})
    return Response.json({id,result:{isError:true,content:[{type:'text',text:JSON.stringify(value)}]}})
  })
  assert.equal((await client.submit({})).violations[0].fix,'修改出发日期')
  value={ok:false,error:'network'}
  await assert.rejects(client.submit({}),/可核对结果/)
})
