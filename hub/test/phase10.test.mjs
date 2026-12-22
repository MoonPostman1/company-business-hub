import test from 'node:test'
import assert from 'node:assert/strict'
import {workspace,initial,model,callsFor,toolResult} from './agent-fixture.mjs'
import {demo} from '../seed.mjs'
import {periodTotals} from '../projects.mjs'
const fresh={new_turn:true,provider:'local'}

test('个人筛选不改变公司总数，明确提示筛选，查看全部一次解除，验收日期可跨月追问',async t=>{
  const w=await workspace(t)
  await w.request('/api/memory',{action:'save',enabled:true,confirmed:true,values:{projects:'在建'}})
  assert.equal((await w.ask('我们公司有多少个项目？')).projects.length,5)
  const list=await w.ask('项目列表')
  assert.equal(list.projects.length,1)
  assert.match(list.reply_to_user,/个人偏好.*在建.*查看全部/)
  assert.equal((await w.ask('查看全部')).projects.length,5)
  assert.equal((await w.ask('本月有几个项目验收了？')).projects.length,0)
  const prior=await w.ask('上月呢？')
  assert.deepEqual(prior.projects.map(p=>p.id),['P002','P003'])
  assert.match(prior.reply_to_user,/2026-11.*验收日/)
  assert.equal((await w.ask('本月有多少个项目结项？')).projects.length,0)
  assert.equal((await w.ask('项目列表',fresh)).projects.length,1)
  assert.equal((await w.ask('青禾物流项目回款还有多少',fresh)).flow.project_id,'P002')
})
test('云端规划漏掉验收月份也按实际事件计算，不能用当前阶段推测日期',async t=>{
  const w=await workspace(t,'B71',{deepseekKey:'fixture'})
  const calls=model(t,(_,i)=>i===1?callsFor(['projectInfo',{all_projects:true}]):'项目全部验收。')
  const r=await w.ask('这个月有多少个项目验收了？')
  assert.equal(r.projects.length,0)
  assert.equal(toolResult(calls[1]).projects.length,0)
  assert.match(r.reply_to_user,/验收项目共 0 个/)
})
test('成本、预计毛利与现金分别统计。负耗材、维修、减免不会造成虚构银行收支',async t=>{
  const seed=demo(initial)
  seed.events=[['回款',100000],['报销',15000],['耗材',8000],['耗材',-2500],['维修',5500],['减免',18000],['报销',3000],['维修',1000]]
    .map(([type,amount],i)=>({id:'event'+i,type,amount,project_id:i<6?'P001':null,at:initial,by:'H71',detail:type}))
  assert.deepEqual(periodTotals(seed.events),{received_amt:100000,total_expense:18000,net_cashflow:82000,waived:18000,
    cost:26000,public_expense:4000,expense_breakdown:{expense:18000,materials:5500,repair:6500}})
  const w=await workspace(t,'B71',{},seed)
  for(const q of ['公司总收支','公司本月收支']){
    const {flow:f}=await w.ask(q,fresh)
    assert.deepEqual([f.net_cashflow,f.total_expense,f.cost],[82000,18000,26000])
  }
  const f=(await w.ask('海川智造项目资金流向',fresh)).flow
  assert.deepEqual([f.net_cashflow,f.gross],[85000,f.contract_amt-18000-26000])
  const pub=(await w.ask('查看公司公共费用流水',fresh)).flow
  assert.equal(pub.net_cashflow,-3000)
  assert.equal(pub.public_expense,4000)
})
test('排期忽略本项目、拒绝其他排期和不可见的已批请假，确认时重算',async t=>{
  const w=await workspace(t,'P71')
  const check=await w.ask('苏航下周排期有冲突吗？')
  assert.equal(check.action,'conflictCheck')
  assert.equal(check.workload.busy[0].occupied,5)
  const path='/api/project/schedule',plan={project_id:'P004',start:'2026-12-21',end:'2026-12-23',members:['I71']}
  await w.request(path,{...plan,check_conflicts:false},409)
  const own=await w.request(path,{...plan,project_id:'P001',members:['I71','I72']})
  assert.ok(own.confirm_card_id)
  const later={...plan,start:'2027-01-11',end:'2027-01-13'}
  const card=await w.request(path,later)
  await w.store.run('test',null,null,s=>{
    s.requests.push({id:'hidden',kind:'请假',by:'I71',at:initial,chain:['ROLE_HR_FIN'],status:'已通过',step:1,
      data:{reason:'不可见的隐私事由',segments:[{date:later.start,ranges:[['08:30','12:00']]}]}})
    return {audit:{},result:true}
  })
  const r=await w.ask('2027年1月11日苏航的排期有没有冲突？',fresh)
  assert.equal(r.workload.busy[0].occupied,1)
  assert.doesNotMatch(JSON.stringify(r),/隐私事由|hidden/)
  await w.confirm(card,409)
  assert.equal((await w.store.read()).projects.find(p=>p.id==='P004').stage,2)
  await w.login('I72')
  assert.equal((await w.ask('苏航下周的排期有无冲突？')).permission_passed,false)
})
test('16 条未完成草稿不会阻断新查询，清理普通历史不丢草稿',async t=>{
  const w=await workspace(t,'I71')
  const ids=[]
  for(let i=0;i<16;i++)ids.push((await w.ask('我要请事假',fresh)).conversation_id)
  const r=await w.ask('查看我的考勤',fresh)
  assert.equal((await w.request('/api/conversations')).chats.length,17)
  for(let i=0;i<17;i++){w.advance(100);await w.ask('我的待办',fresh)}
  const {chats,tasks}=await w.request('/api/memory')
  assert.equal(chats.length,32)
  assert.equal(tasks.length,16)
  assert.ok(ids.every(id=>tasks.some(t=>t.id===id)))
  assert.ok(!chats.some(x=>x.id===r.conversation_id))
})
test('设备催办按到期日、持有人、编号及上轮候选，不臆测无归还日资产，确认再校验',async t=>{
  const seed=demo(initial)
  seed.assets[0].due='2026-12-23'
  seed.assets[1].due='2026-12-12'
  const w=await workspace(t,'B71',{},seed)
  for(const q of ['仅给已超期的设备准备归还催办消息','只提醒沈怡归还设备','催办激光测距仪归还','设备 EQ-1002 归还催办']){
    const r=await w.ask(q,fresh)
    assert.deepEqual(r.reminders.map(x=>x.id),['EQ-1002'],q)
  }
  assert.ok(!(await w.ask('只给张三发设备归还催办',fresh)).reminders)
  await w.ask('哪些设备借用超期了？',fresh)
  const r=await w.ask('催一下他们')
  assert.deepEqual(r.reminders.map(x=>x.id),['EQ-1002'])
  const d=r.reminders[0],path='/api/reminder/preview'
  const card=await w.request(path,{...d,source:d.id})
  await w.request(path,{...d,source:'EQ-1001'},409)
  await w.store.run('test',null,null,s=>{delete s.assets[1].due;return {audit:{},result:true}})
  await w.confirm(card,409)
  assert.equal((await w.ask('今天我发出的催办有哪些',fresh)).reminderHistory.length,0)
})
test('催办记录仅凭正式发送结果和后续业务变化更新，不冒充已读，不重发',async t=>{
  const w=await workspace(t)
  const [draft]=(await w.ask('给青禾物流的逾期回款准备催办',fresh)).reminders
  const card=await w.request('/api/reminder/preview',{...draft,source:draft.id})
  const history=async()=>w.ask('查看我发出的催办记录',fresh)
  assert.deepEqual((await history()).reminderHistory,[])
  await w.confirm(card)
  await w.confirm(card)
  const sent=await history()
  assert.equal(sent.reminderHistory.length,1)
  assert.equal(sent.reminderHistory[0].status,'暂无后续记录')
  assert.equal(sent.reminders,undefined)
  await w.login('S71')
  assert.deepEqual((await history()).reminderHistory,[])
  const update=await w.request('/api/finance/project-flow',{project_id:'P002',action:'催收',bill_id:draft.id,note:'客户已确认下周付款'})
  await w.confirm(update)
  await w.login('B71')
  assert.match((await history()).reminderHistory[0].status,/新增催收/)
})
test('销售本人今日需联系的客户进入优先事项，不向其他人透露纪要',async t=>{
  const seed=demo(initial)
  seed.customers[0].next_contact='2026-12-16'
  const w=await workspace(t,'S71',{},seed)
  const r=await w.ask('今天最应该处理哪三件事？')
  assert.ok(r.risks.some(x=>x.customer_id===seed.customers[0].id))
  await w.login('I71')
  assert.ok(!(await w.ask('有哪些异常事项需要关注？')).risks.some(x=>x.customer_id))
})
