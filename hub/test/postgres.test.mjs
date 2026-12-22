import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {accountLogin,issueInvitation,provisionAccounts,newCompany,setupFile} from '../accounts.mjs'
import {postgres,service} from '../store.mjs'
import {view} from '../business.mjs'
import {serviceURLs} from '../infra.mjs'
import {demo} from '../seed.mjs'
import {application} from '../server.mjs'
import {I,hash,time} from '../core.mjs'

test('新公司首次设置跨连接互斥，重新连接不会创建默认用户，个人登录名原子去重',{skip:process.env.HUB_INTEGRATION!=='1'},async t=>{
  const {url}=serviceURLs(),space='fresh-'+randomUUID()
  const tmp=await mkdtemp(join(tmpdir(),'first-run-')),dir=join(tmp,'codes')
  const open=()=>postgres(url,space,newCompany(),undefined,{syncDirectory:false})
  const db=await open(),peer=await open()
  const all=[db,peer]
  t.after(async()=>{
    try{
      for(const table of ['audit_log','hub_accounts','hub_documents','hub_org'])
        await db.pool.query('DELETE FROM '+table+' WHERE space=$1',[space])
    }finally{await Promise.all(all.map(c=>c.close()));await rm(tmp,{recursive:true,force:true})}
  })
  const id=await provisionAccounts(db,dir)
  const read=async(file,label)=>(await readFile(join(dir,file),'utf8')).split(label+'\n')[1].split('\n')[0]
  const code=await read(setupFile,'一次性设置码'),token=randomUUID()
  const auth=store=>accountLogin({store,dir})
  const attempts=await Promise.allSettled(all.map((store,index)=>auth(store).setup({
    code,token,employee_name:'测试管理员',user_id:'Custom'+index},id)))
  assert.equal(attempts.filter(r=>r.status==='fulfilled').length,1)
  assert.equal(attempts.find(r=>r.status==='rejected').reason.code,409)
  const reopened=await open()
  all.push(reopened)
  const {users,setupId}=await reopened.read()
  assert.equal(users.length,1)
  assert.equal(setupId,undefined)
  assert.equal(await provisionAccounts(reopened,dir),undefined)
  const user_id=users[0].id
  assert.equal((await auth(reopened).authenticate({user_id,token},users)).uid,user_id)
  const api=service(db)
  for(const target_user_id of ['T8','T9']){
    const card=await api.preview(user_id,'owner','organization',{operation:'入职',target_user_id,employee_name:'测试员工',dept:'实施部',roles:[I]})
    await api.confirm(user_id,'owner',card)
  }
  await provisionAccounts(peer,dir)
  const current=(await db.read()).users
  const results=await Promise.allSettled(['T8','T9'].map(async(uid,i)=>auth(all[i]).authenticate({
    action:'activate',user_id:uid,login_name:'colleague',code:await read(uid+'.txt','一次性激活码'),token},current)))
  const success=results.filter(r=>r.status==='fulfilled')
  assert.equal(success.length,1)
  assert.equal(results.find(r=>r.status==='rejected').reason.code,409)
  assert.equal((await auth(reopened).authenticate({user_id:'Colleague',token},current)).uid,success[0].value.uid)
})

test('独立 PostgreSQL 账本和 Redis，50 个独立登录、并发确认拦截、库存锁量', {skip:process.env.HUB_INTEGRATION!=='1'},async t=>{
  const {url,cache}=serviceURLs()
  assert.ok(url&&cache)
  const space='tests-'+randomUUID(),seed=demo()
  const accounts=Array.from({length:50},(_,i)=>({id:'X'+i,token:randomUUID()}))
  for(const {id} of accounts){
    seed.users.push({id,name:'测试'+id,dept:'测试',roles:[I]})
    seed.projects[0].members.push(id)
  }
  const db=await postgres(url,space,seed,cache)
  const {server,api}=application({store:db,accounts:accounts.map(({id,token})=>({id,token_sha256:hash(token)}))})
  t.after(async()=>{
    await new Promise(r=>server.close(r))
    try{
      const ids=await db.pool.query('SELECT user_id,request_id FROM audit_log WHERE space=$1',[space])
      if(ids.rows.length)await db.cache.del(ids.rows.map(r=>'yf:done:'+space+'/'+r.user_id+'/'+r.request_id))
      for(const table of ['hub_agent_events','hub_ops_settings','audit_log','hub_accounts','hub_preferences','hub_checkpoints','hub_threads','hub_documents','hub_org'])await db.pool.query('DELETE FROM '+table+' WHERE space=$1',[space])
    }finally{await db.close()}
  })
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  assert.ok(db.cache.isReady)
  const point={at:100,access:'scope',values:[['P001',{progress:10}]]}
  await db.writeCheckpoint('B71','P001',point)
  await db.writeCheckpoint('B71','P001',{...point,at:99})
  assert.deepEqual(await db.readCheckpoint('B71','P001'),point)
  assert.equal(await db.readCheckpoint('I71','P001'),undefined)
  await db.removeHistory('B71',[],true)
  assert.equal(await db.readCheckpoint('B71','P001'),undefined)
  const origin='http://127.0.0.1:'+server.address().port
  const post=(path,d,cookie='')=>fetch(origin+path,{method:'POST',headers:{'X-LZX-Hub':'1','content-type':'application/json',cookie},body:JSON.stringify(d)})
  const cookies=await Promise.all(accounts.map(async({id,token})=>{
    const r=await post('/api/login',{user_id:id,token})
    assert.equal(r.status,200)
    return r.headers.get('set-cookie').split(';')[0]
  }))
  const states=await Promise.all(cookies.map(async cookie=>(await fetch(origin+'/api/state',{headers:{cookie}})).json()))
  assert.deepEqual(states.map(s=>s.me.id),accounts.map(a=>a.id))
  const card=await api.preview('I71','a','checkin',{lat:31,lng:120,address:'现场',kind:'签到',project_id:'P001'})
  const results=await Promise.all(accounts.map(()=>api.confirm('I71','a',card)))
  assert.equal(new Set(results.map(r=>r.record_id)).size,1)
  const plans=await Promise.all(cookies.map(async cookie=>(await post('/api/warehouse/action',{action_type:'拿取',sku:'MAT-02',qty:5,project_id:'P001'},cookie)).json()))
  assert.ok(plans.every(p=>p.confirm_card_id))
  const writes=await Promise.all(cookies.map((cookie,i)=>post('/api/confirm',plans[i],cookie)))
  assert.equal(writes.filter(r=>r.ok).length,24)
  for(const response of writes.filter(r=>!r.ok))assert.match((await response.json()).error,/库存不足/)
  assert.equal((await db.read()).stock.find(s=>s.id==='MAT-02').reserved,120)
  assert.equal((await db.audit()).length,25)
  await t.test('跨进程账号一次激活、重启登录与重置，沿用原账本和角色，不影响其他人',async()=>{
    const dir=await mkdtemp(join(tmpdir(),'yf-pg-'))
    const codes=join(dir,'codes'),uid='S71',token=randomUUID()
    const users=(await db.read()).users
    const user=users.find(r=>r.id===uid)
    const peer=await postgres(url,space,demo(),undefined,{syncDirectory:false})
    try{
      assert.equal((await peer.read()).users.length,users.length)
      const issued=await Promise.all([db,peer].map(conn=>issueInvitation(conn,codes,user)))
      assert.equal(issued.filter(Boolean).length,1)
      const code=(await readFile(join(codes,uid+'.txt'),'utf8')).split('一次性激活码\n')[1].split('\n')[0]
      const login=store=>accountLogin({store,dir:codes})
      const results=await Promise.allSettled([db,peer].map(store=>login(store).authenticate({user_id:uid,action:'activate',code,token},users)))
      assert.equal(results.filter(x=>x.status==='fulfilled').length,1)
      assert.equal(results.find(x=>x.status==='rejected').reason.code,401)
      const reopened=await postgres(url,space,demo(),undefined,{syncDirectory:false})
      try{
        const session=await login(reopened).authenticate({user_id:uid,token},(await reopened.read()).users)
        assert.ok(await login(db).current({...session,user:uid}))
        const auth=await db.readAccount(uid)
        assert.ok(!JSON.stringify([await db.read(),await db.audit()]).includes(auth.verifier))
        assert.ok(!JSON.stringify(auth).includes(token))
        assert.equal(await db.readAccount('B71'),undefined)
        assert.ok(await issueInvitation(peer,codes,user,Date.now(),true))
        assert.ok(!await login(reopened).current({...session,user:uid}))
        await assert.rejects(login(db).authenticate({user_id:uid,token},users),{code:401})
      }finally{await reopened.close()}
    }finally{
      await peer.close()
      await rm(dir,{recursive:true,force:true})
    }
  })
  await t.test('两人同时为同一客户确认同名项目只生成一条待审记录',async()=>{
    const people=['H72','S71']
    const cards=await Promise.all(people.map(uid=>api.preview(uid,uid,'init',{
      customer_id:'C004',project_name:'并发立项',estimated_amount:300000,manager:'P71'
    })))
    const settled=await Promise.allSettled(cards.map((card,i)=>api.confirm(people[i],people[i],card)))
    assert.equal(settled.filter(r=>r.status==='fulfilled').length,1)
    assert.equal(settled.find(r=>r.status==='rejected').reason.code,409)
    const data=await db.read()
    const projects=data.projects.filter(p=>p.name==='并发立项')
    assert.equal(projects.length,1)
    const [p]=projects
    assert.deepEqual([p.stage,p.owner,p.estimated_amount,p.plan],[0,'S71',30000000,[]])
    assert.deepEqual(data.requests.filter(r=>r.data.project_id===p.id).map(r=>r.by),[p.initiator])
  })
  await t.test('协作任务跨连接持久化，两个确认卡并发接收只记一笔并且按参与人隔离',async()=>{
    const card=await api.preview('B71','boss','taskCreate',{assignee:'I72',title:'整理设备点检表',due:'2099-01-02'})
    const id=card.data.assignments[0].task_id
    assert.equal((await db.read()).tasks.length,0)
    await api.confirm('B71','boss',card)
    const sessions=['laptop','mobile']
    const previews=await Promise.all(sessions.map(session=>api.preview('I72',session,'taskUpdate',{task_id:id,operation:'接收'})))
    const results=await Promise.allSettled(previews.map((card,i)=>api.confirm('I72',sessions[i],card)))
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
    assert.equal(results.find(r=>r.status==='rejected').reason.code,409)
    const reopened=await postgres(url,space,seed)
    try{
      const data=await reopened.read()
      const forUser=uid=>view(data,uid,Date.now()).assignments
      assert.equal(data.tasks.length,1)
      assert.equal(forUser('I72')[0].id,id)
      assert.deepEqual(forUser('B71')[0].history.map(e=>e.operation),['交办','接收'])
      assert.deepEqual(forUser('I71'),[])
      assert.equal(data.messages.filter(m=>m.type==='任务').length,2)
    }finally{await reopened.close()}
  })
  await t.test('提醒设置重连保存，跨连接重复巡检只通知一次，不向另一员工泄漏个人偏好',async()=>{
    const second=await postgres(url,space,seed)
    const now=time('2026-12-16T11:30')
    try{
      const client=service(second,()=>now)
      const card=await client.preview('X1','x','subscription',{operation:'规则',rule:'signin',enabled:false})
      await client.confirm('X1','x',card)
      const current=await db.read()
      const enabled=id=>view(current,id,now).reminderSettings.personal.rules.find(v=>v.key==='signin').enabled
      assert.equal(enabled('X1'),false)
      assert.equal(enabled('X2'),true)
      await Promise.all([client.tick(),service(db,()=>now).tick()])
      const sent=(await db.read()).messages.filter(m=>m.attention_id&&m.title.includes('签到'))
      assert.equal(sent.filter(m=>m.to.includes('X1')).length,0)
      assert.equal(sent.filter(m=>m.to.includes('X2')).length,1)
    }finally{await second.close()}
  })
  await t.test('对话独立读写不等待组织行锁，重建连接与登录后消息仍在并按用户隔离',async()=>{
    const client=await db.pool.connect()
    const [owner,other]=accounts
    try{
      await client.query('BEGIN')
      await client.query('SELECT space FROM hub_org WHERE space=$1 FOR UPDATE',[space])
      const controller=AbortSignal.timeout(5000)
      const response=await fetch(origin+'/api/agent',{method:'POST',signal:controller,
        headers:{'X-LZX-Hub':'1','content-type':'application/json',cookie:cookies[0]},
        body:JSON.stringify({message:'我的待办',provider:'local'})})
      assert.equal(response.status,200)
      const {conversation_id:id}=await response.json()
      const preferences=await fetch(origin+'/api/memory',{method:'POST',signal:controller,
        headers:{'X-LZX-Hub':'1','content-type':'application/json',cookie:cookies[0]},
        body:JSON.stringify({action:'save',confirmed:true,enabled:true,values:{format:'Word'}})})
      assert.equal(preferences.status,200)
      assert.equal((await db.readPreferences(owner.id)).values.format,'Word')
      assert.equal(await db.readPreferences(other.id),undefined)
      const [saved]=await db.readThreads(owner.id)
      assert.equal(saved.id,id)
      assert.equal(saved.rows[0].message,'我的待办')
      const ask=async message=>{
        const reply=await post('/api/agent',{conversation_id:id,provider:'local',message},cookies[0])
        assert.equal(reply.status,200)
        return reply.json()
      }
      const draft=await ask('给海川智造项目报销住宿费1200元')
      assert.equal(draft.form,'expense')
      await assert.rejects(db.writeThread(owner.id,saved),{code:409})
      assert.equal((await db.readThreads(owner.id))[0].revision,saved.revision+1)
      const lookup=await ask('这个项目之前报销了多少？')
      assert.equal(lookup.resume.action,'expense')
      assert.equal((await db.readThreads(owner.id))[0].context.draft.fields.project_id,'P001')
      assert.deepEqual(await db.readThreads(other.id),[])
      await db.removeThread(other.id,id)
      assert.equal((await db.readThreads(owner.id)).length,1)
    }finally{
      await client.query('ROLLBACK')
      client.release()
    }
    const reopened=await postgres(url,space,seed)
    const {server:second}=application({store:reopened,accounts:[{id:owner.id,token_sha256:hash(owner.token)}]})
    try{
      await new Promise(r=>second.listen(0,'127.0.0.1',r))
      const base='http://127.0.0.1:'+second.address().port
      const login=await fetch(base+'/api/login',{method:'POST',headers:{'X-LZX-Hub':'1','content-type':'application/json'},
        body:JSON.stringify({user_id:owner.id,token:owner.token})})
      assert.equal(login.status,200)
      const headers={cookie:login.headers.get('set-cookie').split(';')[0]}
      const memory=await (await fetch(base+'/api/memory',{headers})).json()
      assert.deepEqual(memory.values,{format:'Word'})
      assert.equal(memory.tasks[0].action,'expense')
      const cleared=await fetch(base+'/api/memory',{method:'POST',headers:{...headers,'X-LZX-Hub':'1','content-type':'application/json'},
        body:JSON.stringify({action:'clear',confirmed:true})})
      assert.equal(cleared.status,200)
      assert.equal(await db.readPreferences(owner.id),undefined)
      const [prior]=await db.readThreads(owner.id)
      const history=await fetch(base+'/api/conversation?id='+prior.id,{headers})
      const restored=await history.json()
      assert.deepEqual(restored.rows,prior.rows)
      assert.equal(restored.resume.action,'expense')
      const edited=await fetch(base+'/api/agent',{method:'POST',headers:{...headers,'X-LZX-Hub':'1','content-type':'application/json'},
        body:JSON.stringify({conversation_id:prior.id,message:'把刚才的金额改成1000元',provider:'local'})})
      const result=await edited.json()
      assert.equal(result.fields.project_id,'P001')
      assert.equal(Number(result.fields.amount),1000)
      assert.equal(result.card,undefined)
      await reopened.writePreferences(owner.id,{enabled:true,values:{unit:'元'}})
      const forgotten=await fetch(base+'/api/memory',{method:'POST',headers:{...headers,'X-LZX-Hub':'1','content-type':'application/json'},
        body:JSON.stringify({action:'clearPersonal',confirmed:true,ids:[prior.id]})})
      assert.equal(forgotten.status,200)
      assert.equal(await db.readPreferences(owner.id),undefined)
      assert.deepEqual(await db.readThreads(owner.id),[])
    }finally{
      await new Promise(r=>second.close(r))
      await reopened.close()
    }
  })
  await t.test('组织变更跨进程复核，代理和账号持久化，停用与撤销凭据原子生效',async()=>{
    const clock=()=>time('2026-12-16T11:30')
    const from='2026-12-16',to='2026-12-20'
    const hire={operation:'入职',target_user_id:'NEW001',employee_name:'刘晨',dept:'实施部',roles:[I]}
    const org=service(db,clock)
    const one=await org.preview('H71','laptop','organization',hire)
    const two=await org.preview('B71','mobile','organization',hire)
    const results=await Promise.allSettled([org.confirm('H71','laptop',one),org.confirm('B71','mobile',two)])
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
    assert.equal(results.find(r=>r.status==='rejected').reason.code,409)
    const record={kind:'invite',revision:randomUUID(),verifier:hash(randomUUID()),expires:clock()+86400000}
    assert.ok(await db.setAccount(hire.target_user_id,undefined,record))
    const change=async data=>org.confirm('B71','boss',await org.preview('B71','boss','organization',data))
    const a=await change({operation:'设置代理',target_user_id:'I72',successor_id:'I71',from,to})
    const second=await postgres(url,space,demo(),undefined,{syncDirectory:false})
    try{
      const data=await second.read()
      assert.equal(data.users.filter(v=>v.id===hire.target_user_id).length,1)
      assert.equal(data.delegations.length,1)
      assert.equal(data.delegations[0].id,a.data.delegation_id)
      assert.ok(view(data,'I71',clock()).assignments.some(t=>t.on_behalf_of==='I72'))
      assert.equal(await second.accountRevision(hire.target_user_id),record.revision)
      await change({operation:'停用',target_user_id:hire.target_user_id})
      assert.equal(await second.accountRevision(hire.target_user_id),undefined)
      assert.equal(await second.setAccount(hire.target_user_id,undefined,record),false)
      assert.ok((await second.read()).users.find(v=>v.id===hire.target_user_id).disabled)
      await change({operation:'解除代理',target_user_id:'I72'})
      assert.ok((await second.read()).delegations[0].revoked)
    }finally{await second.close()}
  })
})
