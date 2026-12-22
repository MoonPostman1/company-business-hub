import test from 'node:test'
import assert from 'node:assert/strict'
import {callsFor,initial,model,workspace} from './agent-fixture.mjs'
import {demo} from '../seed.mjs'
import {time} from '../core.mjs'

const cloud={deepseekKey:'fixture'}
const start={new_turn:true}
const coords={lat:31.211119,lng:121.471119,address:'测试工位'}
const locate=(w,r)=>w.request('/api/attendance/checkin',{...r.fields,...coords,conversation_id:r.conversation_id})
const echo='请提供经纬度。\n上下文 {"action":"checkin","fields":{"kind":"签退"},"missing":["lat"]}'
function hasLocation(r,kind){
  assert.equal(r.form,'checkin')
  assert.equal(r.fields.kind,kind)
  assert.deepEqual(r.missing_slots,['lat'])
  assert.match(r.reply_to_user,new RegExp('获取定位并核对'+kind))
  assert.doesNotMatch(r.reply_to_user,/经纬度|上下文|lat|lng|提交成功/)
  assert.ok(!r.card&&!r.fields.lat&&!r.fields.address)
  assert.ok(r.trace.some(t=>t.tool==='checkin'))
}

test('复现老板签到后连续三次签退只得到文字，均能恢复定位且确认前不落账',async t=>{
  const w=await workspace(t,'B71',cloud)
  const calls=model(t,(_,n)=>n===1?callsFor(['checkin',{kind:'签到'}]):echo)
  const first=await w.ask('签到')
  hasLocation(first,'签到')
  const a=await locate(w,first)
  await w.confirm(a.card)
  w.advance(6*3600000)
  let out
  for(let i=0;i<3;i++){
    out=await w.ask('签退')
    hasLocation(out,'签退')
    assert.equal(out.mode,'fallback')
    assert.match(out.reply_to_user,/11:30/)
  }
  const records=async()=>(await w.store.read()).clock.filter(x=>x.uid==='B71')
  const b=await locate(w,out)
  assert.equal(b.card.data.kind,'签退')
  assert.equal((await records()).length,1)
  await w.confirm(b.card)
  const again=await w.ask('下班打卡')
  assert.match(again.reply_to_user,/已签退.*17:30/)
  assert.ok(!again.form&&!again.card)
  assert.equal((await records()).length,2)
  assert.doesNotMatch(JSON.stringify(calls),/测试工位|31\.211119|121\.471119/)
  assert.ok(!(await w.thread(out.conversation_id)).rows.some(x=>/上下文|经纬度/.test(x.message)))
})

test('方向切换重新定位，模型不能复用此前的坐标、虚构项目或声称成功',async t=>{
  const w=await workspace(t,'I71',cloud)
  model(t,body=>body.messages.at(-1).role==='tool'?'已成功为你签退':callsFor(['checkin',{kind:'签到',lat:1,lng:1,address:'伪造'}]))
  const original=await w.ask('我要外勤签到，项目是海川智造')
  hasLocation(original,'签到')
  assert.equal(original.fields.project_id,'P001')
  const old=await locate(w,original)
  const out=await w.ask('改成内勤签退')
  hasLocation(out,'签退')
  assert.ok(!out.fields.project_id)
  await w.confirm(old.card,409)
  const fresh=await locate(w,out)
  await w.ask('别签退')
  await w.confirm(fresh.card,409)
  assert.equal((await w.store.read()).clock.filter(r=>r.uid==='I71').length,0)
})

test('漏打、查询、咨询、取消和代打在本地及模型误发写工具时不会要求定位',async t=>{
  const w=await workspace(t,'I71',cloud)
  model(t,body=>body.messages.at(-1).role==='tool'?echo:callsFor(['checkin',{kind:'签退'}]))
  for(const provider of ['local','deepseek']){
    const fresh=q=>w.ask(q,{provider,...start})
    for(const q of ['别签退','不要签到','取消打卡','先不签退了']){
      const r=await fresh(q)
      assert.ok(!r.form&&!r.card,q)
    }
    for(const q of ['昨天忘记签退了','昨天下班忘了打卡','昨天漏签退了']){
      const r=await fresh(q)
      assert.equal(r.form,'attendance',q)
      assert.equal(r.fields.apply_type,'补签')
      assert.equal(r.fields.target_date,'2026-12-15')
      assert.equal(r.fields.kind,'签退')
      assert.ok(r.missing_slots.includes('clock_time')&&!r.missing_slots.includes('lat'))
    }
    for(const q of ['我签退了吗？','怎么签退','昨天忘了打卡怎么办？','帮沈怡签退','谁没签退']){
      const r=await fresh(q)
      assert.ok(!r.form&&!r.card,q)
      if(q==='谁没签退')assert.equal(r.permission_passed,false)
      if(q==='我签退了吗？')assert.equal(r.staff.rows[0].uid,'I71')
    }
  }
})

test('非打卡回复剔除模型回显的内部字段，业务查询保留可信结果',async t=>{
  const w=await workspace(t,'B71',cloud)
  model(t,(_,n)=>n===1?callsFor(['todo']):echo)
  const todo=await w.ask('我的待办')
  assert.match(todo.reply_to_user,/待你审批/)
  assert.doesNotMatch(todo.reply_to_user,/上下文|fields|lat|经纬度/)
  const r=await w.ask('在吗')
  assert.doesNotMatch(r.reply_to_user,/上下文|fields|lat|经纬度/)
})

test('旧会话重连也隐藏内部回显，保留用户原话和原始存档',async t=>{
  const w=await workspace(t,'B71')
  const rows=[{user:true,message:'签退'},{message:echo,data:{action:'notice',mode:'model',reply_to_user:echo}}]
  await w.store.writeThread('B71',{id:'old-session',title:'签退',rows,at:initial})
  await w.login('B71')
  const restored=await w.thread('old-session')
  assert.equal(restored.rows[0].message,'签退')
  assert.doesNotMatch(JSON.stringify(restored),/上下文|经纬度|lat/)
  assert.equal((await w.store.readThreads('B71'))[0].rows[1].message,echo)
})

test('自然口语和顺序颠倒的打卡要求在模型漏调时仍按用户方向处理',async t=>{
  const w=await workspace(t,'I72',cloud)
  model(t,()=>echo)
  for(const q of ['我现在想签退','打卡签退','帮我打一下下班卡','我下班了，打个卡'])
    hasLocation(await w.ask(q,start),'签退')
  hasLocation(await w.ask('上班打个卡',start),'签到')
})

test('打卡未指定上下班时可点选，口头同意或提交不能替代定位和二次确认',async t=>{
  const w=await workspace(t,'I71',cloud)
  const calls=model(t,()=>callsFor(['checkin',{kind:'签到'}]))
  const which=await w.ask('打卡')
  assert.equal(which.choiceSlot,'kind')
  assert.deepEqual(which.choices.map(c=>c.id),['签到','签退'])
  const out=await w.ask('签退',{choice:'签退'})
  hasLocation(out,'签退')
  for(const q of ['同意','允许定位','确认提交'])hasLocation(await w.ask(q),'签退')
  const card=(await locate(w,out)).card
  assert.match((await w.ask('确认提交')).reply_to_user,/点击上方确认卡/)
  assert.equal((await w.store.read()).clock.filter(x=>x.uid==='I71').length,0)
  await w.confirm(card)
  assert.equal(calls.length,2)
})

test('跨夜签退按原班次查询，已批半天假、补签待审在页面和对话中一致',async t=>{
  const seed=demo(initial)
  const leave={...seed.requests[0],id:'leave',kind:'请假',by:'I71',status:'已通过',
    data:{type:'事假',minutes:270,segments:[{date:'2026-12-16',minutes:270,ranges:[{from:'13:00',to:'17:30'}]}]}}
  seed.requests.push(leave)
  seed.clock.push({uid:'I71',kind:'签到',stamp:'2026-12-16T08:21',date:'2026-12-16',status:'正常'})
  const w=await workspace(t,'I71',{},seed)
  const state=()=>w.request('/api/state')
  assert.equal((await state()).punches[1].expected,'12:00')
  assert.match((await w.ask('签退')).reply_to_user,/12:00/)
  w.advance(time('2026-12-17T01:15')-initial)
  await w.login('I71')
  const out=await w.ask('下班打卡')
  assert.equal(out.punch.date,'2026-12-16')
  assert.match(out.reply_to_user,/06:00.*08:21/)
  const {card}=await locate(w,out)
  assert.equal(card.data.status,'正常')
  assert.equal(card.data.is_overtime_eligible,true)
  await w.confirm(card)
  const repeat=await w.ask('签退')
  assert.match(repeat.reply_to_user,/2026-12-16.*次日 01:15/)
  assert.equal(repeat.form,undefined)
  assert.deepEqual((await state()).punches.map(p=>p.date),['2026-12-17','2026-12-16'])
  w.advance(285*60000)
  const next=await w.ask('签退')
  assert.equal(next.punch.date,'2026-12-17')
  const claim=await w.request('/api/attendance/apply',{apply_type:'补签',target_date:'2026-12-17',kind:'签到',clock_time:'05:59',reason:'漏打'})
  await w.confirm(claim)
  assert.equal((await state()).punches[0].pending,true)
  const pending=await w.ask('签到')
  assert.match(pending.reply_to_user,/补签正在审批中/)
  assert.ok(!pending.form&&!pending.card)
})

test('漏打先补充方向，再给时间和事由即可出补签确认卡',async t=>{
  const w=await workspace(t,'I71')
  const miss=await w.ask('昨天忘打卡了')
  assert.ok(miss.missing_slots.includes('kind'))
  const type=await w.ask('签退')
  assert.equal(type.fields.target_date,'2026-12-15')
  assert.equal(type.fields.kind,'签退')
  const correction=await w.ask('18:05，原因是手机没电')
  assert.equal(correction.card.data.kind,'签退')
  assert.equal(correction.card.data.stamp,'2026-12-15T18:05')
  assert.equal(correction.card.action,'attendance')
})

test('外勤项目消歧只列本人在办项目，重选内勤不会保留项目',async t=>{
  const seed=demo(initial)
  seed.projects.find(p=>p.id==='P004').members.push('I71')
  const w=await workspace(t,'I71',{},seed)
  const first=await w.ask('外勤签退')
  assert.deepEqual(first.choices.map(p=>p.id),['P001','P004'])
  const second=await w.ask('第二个')
  assert.equal(second.fields.project_id,'P004')
  assert.match(second.punch.title,/星海医疗/)
  const indoor=await w.ask('改成内勤签退')
  assert.equal(indoor.fields.project_id,undefined)
  assert.match(indoor.punch.title,/内勤/)
  await w.login('B71')
  assert.equal((await w.ask('在海川智造签退')).permission_passed,false)
})

test('模型不可代选虚构外勤项目或诱导非打卡请求预览，降级后仍可定位',async t=>{
  const w=await workspace(t,'I71',cloud)
  const answers=[callsFor(['checkin',{kind:'签到',project_id:'海川智造'}]),'已经签退成功',new Response('',{status:429}),callsFor(['myClock'])]
  model(t,()=>answers.shift())
  const indoor=await w.ask('签退',start)
  hasLocation(indoor,'签退')
  assert.equal(indoor.fields.project_id,undefined)
  const limited=await w.ask('在海川智造签退',start)
  hasLocation(limited,'签退')
  assert.equal(limited.fields.project_id,'P001')
  assert.equal(limited.mode,'fallback')
  hasLocation(await w.ask('我要签到',start),'签到')
})
