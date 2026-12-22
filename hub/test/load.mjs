// Real PostgreSQL / Redis / HTTP, synthetic employee directory. No cloud
// provider, external OA, model key, launcher session or existing workspace.
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import {application} from '../server.mjs'
import {postgres} from '../store.mjs'
import {demo} from '../seed.mjs'
import {serviceURLs} from '../infra.mjs'
import {I,hash,number,time} from '../core.mjs'
const total=number(process.env.HUB_LOAD_USERS||'50','并发用户数',2,150)
const {url,cache}=serviceURLs()
assert.ok(url&&cache,'请先启动本机数据库和缓存。')
const space='load-'+randomUUID(),clock=()=>time('2026-12-16T11:30')
const seed=demo(clock())
const people=Array.from({length:total},(_,i)=>({id:'LOAD'+i,token:randomUUID()}))
for(const {id} of people)seed.users.push({id,name:'测试人员'+id,dept:'实施部',roles:[I]})
const db=await postgres(url,space,seed,cache)
const {server}=application({store:db,accounts:people.map(({id,token})=>({id,token_sha256:hash(token)})),now:clock})
const stats=[]
async function batch(label,work){
  const times=[],start=performance.now()
  const results=await Promise.allSettled(people.map(async(p,i)=>{
    const before=performance.now()
    await work(p,i)
    times.push(performance.now()-before)
  }))
  const bad=results.filter(v=>v.status!=='fulfilled')
  times.sort((a,b)=>a-b)
  const p95=Math.round(times[Math.ceil(total*.95)-1])
  stats.push({label,passed:total-bad.length,p95,ms:Math.round(performance.now()-start)})
  assert.equal(bad.length,0,label+' 未通过 '+bad.length+' 次。首个失败 '+(bad[0]?.reason?.message||'').slice(0,90))
}
try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  assert.ok(db.cache.isReady)
  const base='http://127.0.0.1:'+server.address().port
  async function call(p,path,body,expect=200){
    const r=await fetch(base+'/api/'+path,{method:body?'POST':'GET',headers:{'x-lzx-hub':'1',
      'x-lzx-actor':p.id,'content-type':'application/json',cookie:p.cookie||''},
    body:body&&JSON.stringify(body),signal:AbortSignal.timeout(60000)})
    if(r.headers.get('set-cookie'))p.cookie=r.headers.get('set-cookie').split(';')[0]
    assert.equal(r.status,expect,path.split('?')[0]+' HTTP '+r.status)
    return r.json()
  }
  await batch('并发登录',async p=>{await call(p,'login',{user_id:p.id,token:p.token})})
  await batch('对话查询',async p=>{
    const r=await call(p,'agent',{message:'我的待办有哪些？',provider:'local',new_turn:true})
    assert.ok(r.permission_passed&&r.conversation_id)
    p.thread=r.conversation_id
  })
  await batch('跨账号隔离',async(p,i)=>{
    await call(p,'conversation?id='+people[(i+1)%total].thread,undefined,404)
  })
  await batch('生成请假卡',async p=>{
    const r=await call(p,'agent',{message:'明天下午请事假，因为陪诊',provider:'local',conversation_id:p.thread})
    assert.ok(r.card?.confirm_card_id)
    p.card=r.card
  })
  assert.equal((await db.read()).requests.length,seed.requests.length)
  await batch('跨账号拒绝确认',async(p,i)=>{await call(p,'confirm',people[(i+1)%total].card,403)})
  await batch('并发确认',async p=>{
    const r=await call(p,'confirm',p.card)
    assert.ok(r.committed&&r.apply_id)
    assert.equal(r.apply_id,p.card.apply_id)
    p.receipt=r.apply_id
  })
  await batch('重复确认幂等',async p=>{
    const r=await call(p,'confirm',p.card)
    assert.equal(r.apply_id,p.receipt)
  })
  const result=await db.read()
  assert.equal(result.requests.length,seed.requests.length+total)
  assert.equal(new Set(people.map(p=>p.receipt)).size,total)
  for(const p of people)assert.ok(result.requests.some(r=>r.id===p.receipt&&r.by===p.id&&r.kind==='请假'))
  assert.equal((await db.audit()).length,total)
  const records=await db.operations.list(clock(),1)
  assert.equal(records.length,total*2)
  assert.equal(records.filter(v=>v.committed).length,total)
  assert.ok(records.every(v=>v.models.length===0))
  console.log(JSON.stringify({users:total,operations:stats,verified:total*stats.length,commits:total,duplicates:0,externalRequests:0},null,2))
}finally{
  await new Promise(resolve=>server.close(resolve))
  try{
    const ids=await db.pool.query('SELECT user_id,request_id FROM audit_log WHERE space=$1',[space])
    if(ids.rows.length)await db.cache.del(ids.rows.map(r=>'yf:done:'+space+'/'+r.user_id+'/'+r.request_id))
    for(const table of ['hub_agent_events','hub_ops_settings','audit_log','hub_accounts','hub_preferences','hub_checkpoints','hub_threads','hub_documents','hub_org'])
      await db.pool.query('DELETE FROM '+table+' WHERE space=$1',[space])
  }finally{await db.close()}
}
