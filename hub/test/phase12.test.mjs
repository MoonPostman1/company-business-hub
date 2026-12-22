import test from 'node:test'
import assert from 'node:assert/strict'
import {initial,workspace,model,callsFor} from './agent-fixture.mjs'
import {time,day,dayMS,H,B} from '../core.mjs'
import {demo} from '../seed.mjs'
import {attentionFor,sendAttention,updateSubscription} from '../attention.mjs'
import {mayReview} from '../business.mjs'
import {service,memory} from '../store.mjs'

const who=(s,uid)=>s.users.find(x=>x.id===uid)
const rows=(s,uid,at=initial)=>attentionFor(s,who(s,uid),at,mayReview)
const change=(s,uid,d,now=initial)=>updateSubscription({s,u:who(s,uid),now,d},mayReview)
const has=(s,uid,key,at)=>rows(s,uid,at).some(v=>v.rule===key)
const at=text=>time(day(initial)+'T'+text)
const send=(s,stamp=initial)=>sendAttention(s,stamp,mayReview)
function fixture(){
  const s=demo(initial)
  s.requests[0].at-=2*dayMS
  s.requests.push({id:'leave',kind:'请假',by:'I72',at:initial-dayMS,status:'已通过',step:1,chain:[H],history:[],
    data:{type:'事假',reason:'私密事由',segments:[{date:day(initial),minutes:210,ranges:[{from:'08:30',to:'12:00',minutes:210}]}]}},
    {id:'payout',kind:'报销',by:'S71',at:initial-6*dayMS,status:'已通过',step:2,chain:[H,B],paid:false,
      history:[{result:'同意',at:initial-2*dayMS,by:'B71'}],data:{amount:99000,reason:'私密票据'}})
  s.progress[0].at=initial-4*dayMS
  s.customers[0].next_contact=day(initial)
  s.assets[0].due=day(initial-dayMS)
  s.stock[0].min_stock=700
  s.projects.push({...s.projects[0],id:'inside',name:'内部调研',project_type:'内部项目',members:[],plan:[],budget:1000000})
  s.events.push({id:'inside-cost',project_id:'inside',amount:900000,type:'报销',at:initial})
  return s
}
test('事件监听只提醒业务相关人，私密事由、单价、他人未签到不进入清单或通知',()=>{
  const s=fixture()
  for(const [rule,uids] of Object.entries({schedule:['B71','P71'],progress:['B71','P71'],budget:['P71','B71','H71','H72'],
    contact:['S71'],receivable:['S71','H71','H72','B71'],asset:['I71','I72','W71','H71','P71'],
    approval:['B71'],payout:['H71','H72'],stock:['W71','H71']})){
    assert.deepEqual(s.users.filter(u=>has(s,u.id,rule)).map(u=>u.id).sort(),uids.sort(),rule)
  }
  assert.doesNotMatch(rows(s,'B71').find(v=>v.rule==='schedule').detail,/沈怡|请假|事假|私密/)
  assert.match(rows(s,'P71').find(v=>v.rule==='schedule').detail,/沈怡/)
  s.projects[0].budget=10000
  assert.equal(rows(s,'P71').filter(x=>x.rule==='budget').length,1)
  assert.equal(has(s,'I71','signin',at('08:59')),false)
  assert.equal(has(s,'I72','signin'),false)
  assert.ok(has(s,'I72','signin',at('13:30')))
  assert.equal(has(s,'I71','signin',at('17:30')),false)
  assert.equal(has(s,'I71','signin',initial+3*dayMS),false)
  assert.equal(rows(s,'B71').filter(v=>v.rule==='approval'&&v.ready).length,1)
  assert.ok(rows(s,'P71').some(v=>v.rule==='budget'&&v.detail.includes('90.0%')))
  assert.ok(rows(s,'H72').some(v=>v.rule==='receivable'&&v.kind==='尾款即将到期'))
  send(s);send(s)
  const alerts=s.messages.filter(m=>m.attention_id)
  assert.ok(alerts.length>12)
  assert.equal(new Set(alerts.map(m=>m.attention_id)).size,alerts.length)
  for(const m of alerts){
    assert.equal(m.to.length,1)
    assert.ok(rows(s,m.to[0]).some(v=>v.id===m.attention_id))
    assert.doesNotMatch(JSON.stringify(m),/私密事由|私密票据|658000|139000000/)
  }
  assert.ok(rows(s,'I71').every(v=>!v.detail.includes('210')&&!v.detail.includes('45,000')))
  assert.equal(alerts.filter(x=>x.to.includes('B71')&&x.title.includes('签到')).length,1)
  s.clock.push({uid:'I71',kind:'签到',date:day(initial)})
  s.requests.find(r=>r.id==='payout').paid=true
  s.assets[0].status='待质检'
  s.requests[2].status='已撤回'
  assert.ok(!has(s,'I71','signin')&&!has(s,'H71','payout')&&!has(s,'I71','asset')&&!has(s,'P71','schedule'))
  who(s,'P71').disabled=true
  assert.deepEqual(rows(s,'P71'),[])
})
test('免打扰可跨午夜，错过的事项重查，按个人及公司的较低频率去重',()=>{
  const s=fixture()
  change(s,'B71',{operation:'免打扰',scope:'company',quiet_start:'21:00',quiet_end:'09:00'})
  change(s,'S71',{operation:'免打扰',quiet_start:'22:00',quiet_end:'11:30'})
  change(s,'B71',{operation:'规则',scope:'company',rule:'contact',frequency:'每周',threshold:'1',recipients:['负责销售']})
  change(s,'S71',{operation:'规则',rule:'contact',frequency:'每天'})
  const sent=()=>s.messages.filter(x=>x.title.includes('客户跟进'))
  send(s,at('08:59'));assert.equal(s.messages.length,0)
  send(s,at('10:00'));assert.equal(sent().length,0)
  send(s);assert.equal(sent().length,1)
  send(s,initial+dayMS);assert.equal(sent().length,1)
  send(s,initial+7*dayMS);assert.equal(sent().length,2)
  change(s,'S71',{operation:'规则',rule:'contact',frequency:'仅一次'})
  send(s,initial+14*dayMS);assert.equal(sent().length,2)
  const count=s.messages.length
  send(s,at('21:00')+15*dayMS);assert.equal(s.messages.length,count)
  change(s,'B71',{operation:'规则',scope:'company',rule:'receivable',threshold:1,recipients:['人事财务']})
  assert.ok(rows(s,'S71').filter(r=>r.rule==='receivable').every(v=>!v.enabled))
  assert.ok(!rows(s,'H72').some(v=>v.project_id==='P003'&&v.rule==='receivable'))
})
test('工作清单可按原顺序推迟，跨身份不能修改，事件消失后不再发送',async t=>{
  const w=await workspace(t,'S71',{},fixture())
  const query=await w.ask('查看我的工作清单')
  const i=query.agenda.findIndex(a=>a.rule==='contact')
  assert.ok(i>=0)
  const event_id=query.agenda[i].id
  const res=await w.ask('第'+(i+1)+'件事稍后提醒我')
  assert.deepEqual(res.missing_slots,['until'])
  const {card}=await w.ask('下午3点')
  assert.equal(card.data.event_id,event_id)
  assert.equal(card.data.until,'2026-12-16T15:00')
  assert.deepEqual((await w.store.read()).subscriptions,[])
  await w.confirm(card)
  const personal=await w.request('/api/state')
  assert.ok(personal.agenda.find(v=>v.id===event_id).snoozed)
  assert.ok(!personal.reminderSettings.company)
  const tick=service(w.store,()=>initial).tick
  await Promise.all([tick(),tick()])
  assert.ok(!(await w.store.read()).messages.some(x=>x.attention_id===event_id))
  const restore=await w.request('/api/subscription',{operation:'恢复提醒',event_id})
  await w.login('I71')
  await w.confirm(restore,403)
  await w.request('/api/subscription',{operation:'恢复提醒',event_id},409)
  assert.ok(!(await w.request('/api/state')).agenda.some(a=>a.id===event_id))
  await w.login('S71')
  const followed=await w.request('/api/crm/follow',{customer_id:'C001',note:'已经对齐交付日期'})
  await w.confirm(followed)
  assert.ok(!has(await w.store.read(),'S71','contact'))
  await service(w.store,()=>at('15:01')).tick()
  assert.ok(!(await w.store.read()).messages.some(x=>x.attention_id===event_id))
})
test('同日推迟到点复核，自动通知只新增一次，已处理或失效的卡片不可覆盖新设置',async()=>{
  const s=fixture(),db=memory(s)
  let now=initial
  const api=service(db,()=>now)
  const event_id=rows(s,'S71').find(v=>v.rule==='contact').id
  const count=async()=>(await db.read()).messages.filter(x=>x.attention_id===event_id).length
  await api.tick()
  assert.equal(await count(),1)
  const config={operation:'稍后提醒',until:'2026-12-16T13:00',event_id}
  const a=await api.preview('S71','tab','subscription',config)
  const b=await api.preview('S71','tab','subscription',{...config,until:'2026-12-16T14:00'})
  await api.confirm('S71','tab',a)
  await assert.rejects(api.confirm('S71','tab',b),{code:409})
  now=at('12:59');await api.tick()
  assert.equal(await count(),1)
  now=at('13:00');await Promise.all([api.tick(),api.tick(),api.tick()])
  assert.equal(await count(),2)
  await assert.rejects(api.preview('S71','tab','subscription',config),/未来/)
  const old=await api.preview('S71','tab','subscription',{...config,until:'2026-12-16T14:00'})
  const change=await api.preview('S71','tab','follow',{customer_id:'C001',note:'已确认交付',next_contact:'2027-01-12'})
  await api.confirm('S71','tab',change)
  await assert.rejects(api.confirm('S71','tab',old),{code:409})
})
test('公司规则、个人偏好均先核对，权限和接收范围不能绕过，私有草稿只出现于自己的清单',async t=>{
  const w=await workspace(t)
  const q=await w.ask('公司设置应收提醒规则提前5天，只提醒人事财务')
  assert.equal(q.card.data.target,'全公司')
  assert.equal(q.card.data.audience,'人事财务')
  assert.equal(q.card.data.condition,'5 天前')
  assert.equal((await w.store.read()).subscriptions.length,0)
  await w.confirm(q.card)
  assert.equal((await w.ask('我的提醒设置')).action,'workAgenda')
  const f={scope:'company',operation:'规则',rule:'receivable',recipients:['全体员工']}
  await w.request('/api/subscription',f,400)
  await w.request('/api/subscription',{...f,recipients:['人事财务'],threshold:-1},400)
  await w.login('I71')
  assert.equal((await w.ask('关闭公司提醒规则里的签到提醒')).permission_passed,false)
  await w.request('/api/subscription',f,403)
  await w.request('/api/subscription',{operation:'规则',rule:'contact',enabled:true},403)
  const {card}=await w.ask('关闭我的签到提醒',{new_turn:true})
  await w.confirm(card)
  const data=await w.store.read()
  assert.equal(has(data,'I71','signin'),true)
  assert.equal(rows(data,'I71').find(v=>v.rule==='signin').enabled,false)
  assert.equal(rows(data,'I72').find(v=>v.rule==='signin').enabled,true)
  const leave=await w.ask('明天请假',{new_turn:true})
  assert.ok((await w.request('/api/state')).agenda.some(v=>v.thread_id===leave.conversation_id))
  await w.login('I72')
  assert.ok(!(await w.request('/api/state')).agenda.some(v=>v.thread_id===leave.conversation_id))
})
test('云端不能把个人签到账户偏好改成公司设置，提醒不调用外部消息渠道',async t=>{
  const w=await workspace(t,'B71',{deepseekKey:'fixture'})
  const calls=model(t,(_,n)=>n===1?callsFor(['subscription',{rule:'receivable',operation:'规则',scope:'company',enabled:false}]):'请核对。')
  const r=await w.ask('关闭我的签到提醒')
  assert.equal(r.card.data.topic,'上班未签到')
  assert.match(r.card.data.target,/仅本人/)
  assert.equal((await w.store.read()).subscriptions.length,0)
  assert.ok(calls.length>=2)
})

test('按清单序号一次安排两人并推迟另一件事，逐步补齐、逐步核对，同一项不会因重排错派',async t=>{
  const s=fixture()
  const w=await workspace(t,'B71',{},s)
  const q=await w.ask('我的工作清单')
  const item=rule=>q.agenda.findIndex(a=>a.rule===rule&&(rule!=='progress'||a.project_id==='P001'))+1
  const sale=item('receivable'),pm=item('progress'),later=item('approval')
  assert.ok(sale&&pm&&later)
  const r=await w.ask('第'+sale+'件事让陆明哲今天给我反馈，第'+pm+'件事让项目经理协调，第'+later+'件事下午再提醒我。')
  assert.equal(r.action,'taskCreate',r.reply_to_user)
  assert.ok(!r.card&&r.missing_slots.length)
  const now=await w.ask('明天截止')
  assert.deepEqual(now.card?.data.assignments.map(a=>[a.project_id,a.assignee,a.due]),[['P002','S71','2026-12-16'],['P001','P71','2026-12-17']],now.reply_to_user)
  assert.equal((await w.store.read()).tasks.length,0)
  assert.equal((await w.store.read()).subscriptions.length,0)
  await w.confirm(now.card)
  const next=await w.ask('继续下一步')
  assert.equal(next.card?.data.event_id,q.agenda[later-1].id,next.reply_to_user)
  assert.equal(next.card.data.until,'2026-12-16T14:00')
  assert.equal((await w.store.read()).tasks.length,2)
  assert.equal((await w.store.read()).subscriptions.length,0)
  await w.confirm(next.card)
  const confirmed=await w.request('/api/state')
  assert.equal(confirmed.agenda.filter(x=>x.snoozed).length,1)
  assert.equal(confirmed.agenda.find(x=>x.snoozed).id,q.agenda[later-1].id)
  await w.login('S71')
  assert.equal((await w.request('/api/state')).assignments.length,1)
  await w.login('P71')
  assert.equal((await w.request('/api/state')).assignments.length,1)
})
test('首页焦点编号只有匹配当前账号的可见事件才能推迟，不沿用过时或伪造编号',async t=>{
  const s=fixture(),w=await workspace(t,'B71',{},s)
  const ids=user=>rows(s,user).filter(a=>a.enabled&&a.ready&&!a.snoozed).slice(0,3).map(a=>a.id)
  const q='第一件事下午3点再提醒我'
  const start=await w.ask(q,{new_turn:true,focus_ids:ids('B71')})
  assert.equal(start.card.data.event_id,ids('B71')[0])
  await w.ask('取消')
  const stale=await w.ask(q,{new_turn:true,focus_ids:ids('S71')})
  assert.ok(!stale.card)
  assert.match(stale.reply_to_user,/已更新/)
  const before=await w.ask('今日关注',{new_turn:true})
  const i=before.agenda.findIndex(a=>a.rule==='receivable')
  assert.ok(i>=0)
  await w.store.run('system',null,null,state=>{
    const bill=state.projects[1].plan.at(-1)
    bill.received=bill.amount
    return {audit:{uid:'system',at:initial,changes:[]},result:true}
  })
  const changed=await w.ask('第'+(i+1)+'项让陆明哲今天给我反馈')
  assert.ok(!changed.card)
  assert.match(changed.reply_to_user,/事项已变化/)
  assert.equal((await w.store.read()).tasks.length,0)
})

test('定时提醒和立即打卡区分处理，跨天免打扰、阈值单位与个人最早接收时间均以北京时间核对',async t=>{
  const w=await workspace(t)
  const fresh={new_turn:true,provider:'local'}
  assert.equal((await w.ask('今天我有什么要优先处理的？',fresh)).action,'workAgenda')
  const quiet=await w.ask('公司所有人晚上8点到次日9点免打扰',fresh)
  assert.equal(quiet.card.data.quiet,'20:00 至 09:00（跨天）')
  await w.confirm(quiet.card)
  const hours=await w.ask('把公司审批超时提醒改为两天',fresh)
  assert.equal(hours.card.data.condition,'48 小时后')
  await w.confirm(hours.card)
  const audience=await w.ask('帮我把公司的尾款提醒改为提前7天，只提醒销售和财务',fresh)
  assert.equal(audience.card.data.condition,'7 天前')
  assert.equal(audience.card.data.audience,'负责销售、人事财务')
  await w.confirm(audience.card)
  assert.ok(!rows(await w.store.read(),'B71').find(v=>v.rule==='receivable').enabled)
  await w.login('I71')
  const r=await w.ask('帮我安排每天上午十点提醒我签到',fresh)
  assert.equal(r.card.action,'subscription')
  assert.match(r.card.data.earliest,/10:00/)
  assert.ok(!r.fields.lat)
  await w.confirm(r.card)
  const s=await w.store.read(),inbox=()=>s.messages.filter(m=>m.to.includes('I71')&&m.title.includes('签到')&&m.attention_id)
  send(s,at('09:59'))
  assert.equal(inbox().length,0)
  send(s,at('10:00'));send(s,at('10:02'))
  assert.equal(inbox().length,1)
  assert.equal((await w.ask('调整公司签到提醒为2小时后',fresh)).permission_passed,false)
  assert.equal((await w.ask('取消我的签到提醒',fresh)).card.data.delivery,'关闭')
  assert.equal((await w.ask('签到',fresh)).form,'checkin')
  await w.request('/api/subscription',{operation:'规则',rule:'signin',not_before:'26:15'},400)
})
