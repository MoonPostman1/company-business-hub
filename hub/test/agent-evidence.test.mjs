import test from 'node:test'
import assert from 'node:assert/strict'
import {workspace,model,callsFor,initial} from './agent-fixture.mjs'
import {demo} from '../seed.mjs'
import {fallback} from '../knowledge.mjs'
import {mergeLedgers} from '../agent-queries.mjs'

const cloud={deepseekKey:'fixture'}
const fresh={new_turn:true}
const choice='帮我看看项目的设备和回款情况'
const reply=prev=>({conversation_id:prev.conversation_id})
const mock=(t,...responses)=>model(t,(_,n)=>responses[n-1]??'')
const flowCall=callsFor(['flow',{all_projects:true}])

test('设备和回款缺项目先选，选范围只汇总范围内的账，再看全部才含其余项目',async t=>{
  const w=await workspace(t,'B71',cloud)
  mock(t,callsFor(['projectInfo',{}],['flow',{all_projects:true}]),'库存为零，以下为全公司总计。',
    flowCall,'全公司待收 422000 元。',flowCall,'都已经到期。')
  const first=await w.ask(choice,fresh)
  assert.deepEqual(first.missing_slots,['project_id'])
  assert.ok(first.choices.length>1&&!first.flow&&!first.inventory)
  assert.doesNotMatch(first.reply_to_user,/库存|合计|总计|元/)
  const part=await w.ask('只看 P002 至 P004',reply(first))
  const f=part.flow
  const ids=['P002','P003','P004']
  assert.deepEqual(f.projects.map(p=>p.id),ids)
  assert.ok(f.entries.every(x=>ids.includes(x.project_id)))
  assert.equal(f.public_expense,undefined)
  assert.deepEqual([f.contract_amt,f.received_amt,f.outstanding],[81000000,58000000,23000000])
  assert.match(part.reply_to_user,/230,000/)
  assert.doesNotMatch(part.reply_to_user,/422,000|全公司/)
  const all=await w.ask('看全部',reply(part))
  assert.equal(all.flow.outstanding,42200000)
  assert.deepEqual([all.flow.overdue,all.flow.due_today,all.flow.not_due],[4500000,0,5200000])
  assert.equal(all.flow.overdue+all.flow.not_due+all.flow.due_today,all.flow.outstanding_with_due)
  assert.match(all.reply_to_user,/EQ-1001/)
  assert.match(all.reply_to_user,/未到期.*52,000/)
  assert.equal((await w.store.audit()).length,0)
})

test('误选草稿或报错金额时重新取同一项目已付报销，负责人和设备不附带猜测的库存',async t=>{
  const w=await workspace(t,'B71',cloud)
  mock(t,callsFor(['expense',{project_id:'P002'}]),
    callsFor(['projectInfo',{project_id:'P002'}]),'没有库存，耗材为零。')
  const a=await w.ask('海川智造项目报销了多少钱？')
  assert.equal(a.flow.expense_breakdown.expense,1460000)
  assert.match(a.reply_to_user,/14,600/)
  assert.ok(!a.card&&!a.form)
  const b=await w.ask('那它的负责人和设备呢？',reply(a))
  assert.equal(b.project.id,'P001')
  assert.match(b.reply_to_user,/吴航/)
  assert.match(b.reply_to_user,/EQ-1001/)
  assert.doesNotMatch(b.reply_to_user,/没有库存|耗材为零/)
})

test('请假审批规则与个人申请流转分开，追问工作时间也要重新检索',async t=>{
  const w=await workspace(t,'I71',cloud)
  mock(t,callsFor(['requestQuery',{kind:'请假'}]),'你没有申请。','不需要查制度。','08:00 上班。')
  const a=await w.ask('谁审批我的请假记录？')
  assert.equal(a.reply_to_user,fallback)
  const b=await w.ask('我的请假单现在到谁手里了？',reply(a))
  assert.equal(b.action,'requestQuery')
  assert.equal(b.fields.scope,'mine')
  assert.equal(b.fields.kind,'请假')
  const c=await w.ask('工作日几点上班？',reply(b))
  assert.equal(c.chunks[0].chunk_id,'POL-01-1')
  assert.match(c.reply_to_user,/08:30/)
  assert.equal((await w.ask('沈怡今天签到了吗？',reply(c))).permission_passed,false)
  assert.equal((await w.ask('我的请假单现在到谁手里了？',{provider:'local',new_turn:true})).action,'requestQuery')
})

test('立项模型漏传姓名时仍按原话列出所有同名客户，不代选或改成内部项目',async t=>{
  const w=await workspace(t,'S71',cloud)
  mock(t,callsFor(['init',{project_name:'实验室扩建'}]),'请问项目类型？',
    callsFor(['init',{project_type:'内部项目',project_name:'实验室扩建'}]),'已建内部项目。')
  for(let i=0;i<2;i++){
    const r=await w.ask('为张伟立项，项目名是实验室扩建',fresh)
    assert.deepEqual(r.matches.map(c=>c.id),['C001','C002'])
    assert.deepEqual(r.missing_slots,['customer_id'])
    assert.ok(!r.card)
  }
  assert.equal((await w.store.audit()).length,0)
})

test('归库只展示本人扣除待审后能退的项目，模型猜错项目仍须用户选择',async t=>{
  const seed=demo(initial)
  seed.alloc.push(...[['P001','I71',24,9],['P002','I71',17,3],['P003','I72',20,0]].map(([project_id,holder,qty,pending])=>
    ({id:'alloc-'+project_id,sku:'MAT-01',project_id,holder,qty,pending})))
  const w=await workspace(t,'I71',cloud,seed)
  mock(t,callsFor(['warehouse',{action_type:'归库',sku:'MAT-01',qty:1,project_id:'P002'}]),'已经归库。')
  const a=await w.ask('退六类网线 15 米')
  assert.ok(!a.card)
  assert.deepEqual(a.choices.map(x=>x.id),['P001'])
  const b=await w.ask('第一个',reply(a))
  assert.equal(b.card.data.project_id,'P001')
  assert.equal(b.card.data.qty,15)
  assert.equal((await w.store.audit()).length,0)
})

test('审批模型代填说明、单号或报价时拒绝无依据字段，追问不换单',async t=>{
  const w=await workspace(t,'I71',cloud)
  const ret=await w.ask('归库设备 EQ-1001',{provider:'local'})
  await w.confirm(ret.card)
  await w.login('W71')
  const invented=callsFor(['review',{decision:'同意',quality:'人为损坏可修',note:'屏幕破裂',amount:900}])
  mock(t,invented,'请核对。',invented,'已审批。','还缺维修报价。')
  const a=await w.ask('同意苏航的设备归库，质检人为损坏可修',fresh)
  assert.deepEqual(a.missing_slots,['note','amount'])
  const b=await w.ask('维修报价 350 元',reply(a))
  assert.deepEqual(b.missing_slots,['note'])
  assert.ok(!b.card&&!b.fields.note)
  const c=await w.ask('电源接口松动',reply(b))
  assert.equal(c.card.data.follow.amount,35000)
  assert.equal(c.card.data.apply_id,a.fields.apply_id)
  assert.equal(c.card.data.note,'电源接口松动')
  assert.equal((await w.store.audit()).length,1)
})

test('应收和分配台账合并空集、重复和同名持有人，明细与小计一致',()=>{
  const bill={project_id:'P001',bill_id:'b1',project:'甲',name:'尾款',outstanding:13000,followups:[]}
  const alloc={project_id:'P001',sku:'M1',holder_id:'I71',holder:'张三',name:'连接线',qty:10,pending:1,returnable:9}
  const receipts=receivables=>({fields:{include_pending_tail:true},receivables})
  const stock=(...rows)=>({fields:{},inventory:{assets:[],stock:[],alloc:rows}})
  const [b,m]=mergeLedgers([receipts([]),receipts([bill]),stock(alloc),
    receipts([bill,{...bill,bill_id:'b2',outstanding:7000}]),stock(alloc,{...alloc,holder_id:'I72'})])
  assert.deepEqual(b.receivableSummary,{total:2,amount:20000})
  assert.equal(b.items.length,2)
  assert.equal(m.inventory.alloc.length,2)
  assert.equal(m.items.length,2)
  assert.match(m.reply_to_user,/可退余料合计 18/)
})
