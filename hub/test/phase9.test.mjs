import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm,unlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {workspace,model,callsFor,initial} from './agent-fixture.mjs'
import {demo} from '../seed.mjs'
import {catalog,draftSchemas} from '../agent-planner.mjs'
import {insights,canInspect} from '../insights.mjs'
import {normalizeAmount,amountIn,resolveDateTime,periodFor} from '../business-input.mjs'
import {roleMatrix,view} from '../business.mjs'
const fresh={new_turn:true}
const cloud={deepseekKey:'fixture'}
const confirmCard=(r,form)=>{
  assert.equal(r.form,form,r.reply_to_user)
  assert.ok(r.card?.confirm_card_id,r.reply_to_user)
  return r.card
}

test('一个目录覆盖 26 种业务办理，新增的 14 种工具随角色过滤，不开放确认和记忆写入工具',()=>{
  const s=demo(initial),names=new Set()
  assert.equal(Object.keys(insights).length,14)
  assert.deepEqual(Object.keys(draftSchemas).sort(),Object.keys(roleMatrix).sort())
  assert.equal(Object.keys(draftSchemas).length,26)
  for(const u of s.users){
    const tools=catalog(u,view(s,u.id,initial)).map(t=>t.function.name)
    assert.equal(new Set(tools).size,tools.length)
    for(const name of tools)names.add(name)
    for(const name of Object.keys(insights))assert.equal(tools.includes(name),canInspect(u,name),name+' / '+u.id)
    assert.ok(!tools.some(x=>/confirm|remember|forget/i.test(x)))
  }
  assert.equal(names.size,70)
})
test('金额单位按十进制核对，拒绝截断小数、负数和含糊尾数',()=>{
  for(const [input,expected] of Object.entries({'3万':'30000','1.5万':'15000','三万元':'30000','三万零三百':'30300',
    '三点五万':'35000','3万5千':'35000','两万五千元':'25000','12,345.67':'12345.67','叁万元':'30000','0.03':'0.03',
    '3 万元':'30000','3.4 万':'34000','三 万 元':'30000','3W':'30000','３ 万元':'30000','2.000001万':'20000.01','一万零一':'10001','三千五百元':'3500','一百二十三':'123'})){
    assert.equal(normalizeAmount(input),expected,input)
    assert.equal(amountIn('回款'+input),expected,input)
  }
  for(const raw of ['3万5','三万五','-3万','1.003','1,00','1.0000001万','三万万']){
    assert.throws(()=>normalizeAmount(raw),/金额/,raw)
    assert.throws(()=>amountIn('回款'+raw),/金额/,raw)
  }
})
test('相对日期支持跨年、连续周和季度，明确的工作时长不一致需重新核对',async t=>{
  const date='2026-12-28'
  assert.deepEqual(resolveDateTime('下周三上午九点到十二点',date).dates.map(x=>x.dt),['2027-01-06T09:00','2027-01-06T12:00'])
  assert.deepEqual(periodFor('下周一到周五',date),{from:'2027-01-04',to:'2027-01-08'})
  assert.deepEqual(periodFor('12月31日到1月2日',date),{from:'2026-12-31',to:'2027-01-02'})
  assert.deepEqual(periodFor('上个季度','2027-01-05'),{from:'2026-10-01',to:'2026-12-31'})
  assert.equal(resolveDateTime('下个月5号',date).dates[0].date,'2027-01-05')
  const w=await workspace(t,'I71')
  const r=await w.ask('下周三上午九点到十二点请事假两小时，原因搬家')
  assert.ok(!r.card)
  assert.match(r.reply_to_user,/180.*120.*核对/)
  const card=confirmCard(await w.ask('改成上午九点至十一点，事由搬家'),'leave')
  assert.equal(card.data.minutes,120)
  assert.equal((await w.store.read()).requests.length,2)
})
test('多笔审批按原话绑定，逐一预览。否定、咨询和未指明对应关系时不审批',async t=>{
  const w=await workspace(t)
  for(const message of ['不要同意REQ-0001','暂时不要驳回 REQ-0002','先不通过 REQ-0002','如果批准REQ-0001会怎样？','同意REQ-0001和REQ-0002','同意REQ-0001，驳回REQ-0001']){
    const result=await w.ask(message,fresh)
    assert.ok(!result.card&&!result.plan,message)
  }
  const a=await w.ask('同意 REQ-0001，驳回 REQ-0002，原因是说明不清楚',fresh)
  const first=confirmCard(a,'review')
  assert.deepEqual([first.data.apply_id,first.data.decision],['REQ-0001','同意'])
  assert.deepEqual(a.plan.actions,['review','review'])
  assert.ok(!(await w.ask('确认提交')).card)
  assert.deepEqual((await w.store.read()).requests.map(x=>x.status),['审批中','审批中'])
  await w.confirm(first)
  const second=confirmCard(await w.ask('继续'),'review')
  assert.deepEqual([second.data.apply_id,second.data.decision,second.data.note],['REQ-0002','驳回','说明不清楚'])
  assert.deepEqual((await w.store.read()).requests.map(x=>x.status),['已通过','审批中'])
  await w.confirm(second)
  assert.deepEqual((await w.store.read()).requests.map(x=>x.status),['已通过','已驳回'])
})
test('云端模型不能调换审批对象或结论、凭空确认成功',async t=>{
  const w=await workspace(t,'B71',cloud)
  const calls=model(t,(_,n)=>n===1?callsFor(['review',{apply_id:'REQ-0002',decision:'驳回',note:'杜撰'}]):'成功办结，已驳回并提交成功。')
  const denied=await w.ask('先别同意REQ-0001')
  assert.ok(!denied.card)
  assert.equal(calls.length,0)
  const r=await w.ask('同意 REQ-0001',fresh)
  const card=confirmCard(r,'review')
  assert.deepEqual([card.data.apply_id,card.data.decision],['REQ-0001','同意'])
  assert.equal(card.data.note,'')
  assert.ok(!/办结|成功|已驳回/.test(r.reply_to_user))
  assert.equal((await w.store.read()).requests[0].status,'审批中')
})
test('财务口述三万，先核对余款，再补凭证，云端给错单位也以用户原话为准',async t=>{
  const w=await workspace(t,'H71',cloud)
  model(t,(_,n)=>n===1?callsFor(['finance',{action:'核销',project_id:'P002',bill_id:'尾款',received_amount:3}]):'已登记3元。')
  for(const [i,amount] of ['3万','三万元','3万元'].entries()){
    const r=await w.ask('青禾今天又回了'+amount+'。',{...fresh,provider:i?'local':'deepseek'})
    assert.equal(r.action,'finance')
    assert.equal(Number(r.fields.received_amount),30000)
    assert.match(r.reply_to_user,/45,000.*30,000.*15,000/)
    assert.deepEqual(r.missing_slots,['voucher'])
  }
  const card=confirmCard(await w.ask('银行流水号Z12345',{provider:'local'}),'finance')
  assert.equal(card.data.amount,3000000)
  assert.equal(card.data.remaining,1500000)
  assert.equal((await w.store.audit()).length,0)
  await w.confirm(card)
  await w.confirm(card)
  assert.equal((await w.store.audit()).length,1)
})
test('人员排期和客户跟进引用的是本人看到的候选，点选后仍需确认',async t=>{
  const w=await workspace(t,'P71')
  const r=await w.ask('下周海川需要两个人过去实施，帮我看看谁有空。')
  assert.deepEqual(r.workload.candidates.map(x=>x.id),['I71','I72'])
  const card=confirmCard(await w.ask('就安排前两个。'),'schedule')
  assert.deepEqual(card.data.members,['苏航','沈怡'])
  assert.deepEqual([card.data.project_id,card.data.start,card.data.end],['P001','2026-12-21','2026-12-25'])
  await w.login('S71')
  const pick=await w.ask('今天又和张伟聊了一下，他说月底前能定下来，帮我记一下。')
  assert.equal(pick.choices.length,2)
  const note=confirmCard(await w.ask('第二个'),'follow')
  assert.equal(note.data.customer_id,pick.choices[1].id)
  assert.match(note.data.note,/月底前能定下来/)
  assert.equal((await w.store.audit()).length,0)
})

const ride='昨天去客户现场打车花了86块，帮我报了。'
async function invoiceDesk(t,projects,config={}){
  const root=await mkdtemp(join(tmpdir(),'hub-invoices-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const s=demo(initial)
  for(const project_id of projects)s.clock.push({uid:'I71',kind:'签到',status:'正常',date:'2026-12-15',stamp:'2026-12-15T08:00',project_id})
  const readUpload=(_dir,bytes)=>[{text:bytes.toString().split('%PDF-1.7\n')[1],source:'PDF'}]
  const w=await workspace(t,'I71',{root,readUpload,...config},s)
  async function invoice(no,amount=86){
    const body=Buffer.from('%PDF-1.7\n电子发票\n发票号码：'+no+'\n购买方名称：LZX科技有限公司\n开票日期：2026年12月15日\n打车费\n价税合计（小写）¥'+amount+'.00')
    const result=await w.request('/api/upload?kind=invoice&name=original.pdf',body)
    assert.equal(Number(result.fields.amount),amount)
    return result.attachment.id
  }
  return {...w,root,invoice}
}
test('昨天外勤打车报销，只关联本人同日同额原件和签到项目，同票不能再次自动绑定',async t=>{
  const w=await invoiceDesk(t,['P001'])
  await w.login('I72')
  await w.invoice('11111111111111111111')
  await w.login('I71')
  await w.invoice('22222222222222222222',80)
  const incomplete=await w.ask(ride)
  assert.ok(!incomplete.card&&incomplete.missing_slots.includes('attachment'))
  assert.equal(incomplete.fields.project_id,'P001')
  const id=await w.invoice('33333333333333333333')
  const card=confirmCard(await w.ask(ride,fresh),'expense')
  assert.deepEqual([card.data.attachment.id,card.data.amount,card.data.date,card.data.project_id],[id,8600,'2026-12-15','P001'])
  assert.equal(card.checkin_warning,false)
  await w.confirm(card)
  const repeated=await w.ask(ride,fresh)
  assert.ok(!repeated.card)
  assert.ok(repeated.missing_slots.includes('attachment'))
})
test('同日多项目需要消歧，多票不代选，失效原件恢复时重新上传',async t=>{
  const w=await invoiceDesk(t,['P001','P002'])
  const id=await w.invoice('12345678901234567890')
  const first=await w.ask(ride)
  assert.deepEqual(first.choices.map(x=>x.id),['P001','P002'])
  const one=confirmCard(await w.ask('第一个'),'expense')
  assert.equal(one.data.attachment.id,id)
  assert.equal(one.data.project_id,'P001')
  await w.invoice('23456789012345678901')
  const several=await w.ask(ride,fresh)
  assert.ok(!several.fields.attachment&&!several.card)
  assert.match(several.reply_to_user,/多张/)
  await w.login('I72')
  await unlink(join(w.root,id))
  await w.login('I71')
  const retry=await w.ask('继续任务',{resume_task:first.conversation_id})
  assert.ok(!retry.card&&retry.missing_slots.includes('attachment'))
})
test('同日多项目时云端模型填入猜测项目及伪造附件仍需选择',async t=>{
  const w=await invoiceDesk(t,['P001','P002'],cloud)
  const real=await w.invoice('12345678901234567890')
  model(t,(_,n)=>n===1?callsFor(['expense',{date:'2026-12-15',project_id:'P002',amount:86,attachment:'fake-file'}]):'已经提交')
  const r=await w.ask(ride)
  assert.ok(!r.card)
  assert.equal(r.fields.attachment,real)
  assert.equal(r.fields.project_id,undefined)
  assert.deepEqual(r.missing_slots,['project_id'])
})

test('经营、周期、客户、进度、风险和仓库均从当前角色可见账本重新计算',async t=>{
  const s=demo(initial)
  s.stock[0].min_stock=700
  s.assets[0].due='2026-12-14'
  const w=await workspace(t,'B71',{},s)
  const compare=await w.ask('这个月比上个月回款下降了多少？')
  assert.equal(compare.comparison.current.received_amt,0)
  assert.equal(compare.comparison.previous.received_amt,86800000)
  assert.match(compare.reply_to_user,/100%/)
  const all=await w.ask('公司目前整体经营情况怎么样？')
  const list=await w.ask('把有问题的三个项目单独拿出来')
  assert.equal(all.riskProjects[0].id,all.risks[0].project_id)
  assert.deepEqual(list.projects.map(p=>p.id),all.riskProjects.slice(0,3).map(p=>p.id))
  assert.equal((await w.ask('第一个')).project.id,all.riskProjects[0].id)
  const flow=await w.ask('哪些项目已经收款但还没有开票？',fresh)
  assert.equal(flow.billing.rows.reduce((n,b)=>n+b.unbilled,0),86800000)
  const top=await w.ask('我今天最应该处理哪三件事？',fresh)
  assert.equal(top.risks.length,3)
  assert.equal(top.risks[0].kind,'回款逾期')
  assert.ok((await w.ask('现在有哪些异常事项需要关注？',fresh)).risks.length>3)
  await w.login('W71')
  const stock=await w.ask('哪些耗材不足，哪些设备借用超期？')
  assert.ok(stock.alerts.some(a=>a.code==='MAT-01'&&a.kind==='库存不足'))
  assert.ok(stock.alerts.some(a=>a.code==='EQ-1001'&&a.kind==='借用超期'))
  await w.login('I71')
  for(const text of ['这个月和上个月回款对比','公司整体经营情况怎么样？','哪些客户最值得优先跟进？','下周哪些实施人员有空？','哪些项目已收款但未开票？','准备设备归还催办消息']){
    const r=await w.ask(text,fresh)
    assert.equal(r.permission_passed,false,text)
    assert.ok(!r.card)
  }
  const timeline=await w.ask('海川智造项目从立项到现在发生了什么？',fresh)
  assert.ok(timeline.timeline.length>0)
  assert.doesNotMatch(JSON.stringify(timeline),/gross|利润|原值|成本金额|合同金额/)
  await w.login('S71')
  assert.ok((await w.ask('哪些客户最值得优先跟进？')).opportunities.length)
})
const compound='帮我查一下所有回款逾期的项目，看看销售最近有没有跟进，整理成一份汇报，再给没有跟进的人准备催办消息。'
for(const provider of ['local','deepseek'])test(provider+' 查逾期、查跟进、做汇报、准备站内催办。只在本人二次确认后发送一次',async t=>{
  const w=await workspace(t,'B71',provider==='local'?{}:cloud)
  const calls=model(t,(_,n)=>n===1?callsFor(['receivables',{overdue_only:true}]):'全部发送成功。')
  const r=await w.ask(compound)
  assert.equal(r.mode,provider==='local'?'local':'model')
  assert.equal(calls.length>0,provider==='deepseek')
  assert.deepEqual([...new Set(r.trace.map(x=>x.tool))],['receivables','reportBuilder','reminderDraft'])
  assert.equal(r.download.overdue_only,true)
  assert.equal(r.execution.checks.length,5)
  assert.ok(r.execution.checks.every(c=>c.ok))
  assert.match(r.execution.checks[2].detail,/1 条草稿，未发送/)
  assert.equal(r.download.topic,'应收')
  assert.equal((await w.download(r.download)).status,200)
  assert.equal(r.reminders.length,1)
  assert.doesNotMatch(r.reply_to_user,/发送成功/)
  const [draft]=r.reminders
  const data={type:draft.type,source:draft.id,unfollowed_only:true,target_user_id:'W71',text:'不能由前端指定正文'}
  const path='/api/reminder/preview'
  const card=await w.request(path,data)
  assert.ok(card.confirm_card_id)
  assert.equal(card.data.target_user_id,'S71')
  assert.doesNotMatch(JSON.stringify(card),/不能由前端/)
  const sent=async()=>(await w.store.read()).messages.filter(m=>m.type==='催办')
  assert.equal((await sent()).length,0)
  await w.confirm(card)
  await w.confirm(card)
  assert.deepEqual((await sent()).map(m=>m.to),[['S71']])
  await w.request(path,data,409)
  await w.login('I71')
  await w.request(path,data,403)
})

test('分离金额和单位仍安全核价，多笔金额、角分混写、负数需先澄清',async t=>{
  const w=await workspace(t,'H71')
  for(const q of ['青禾到账 3 万，银行流水号 AB-897','收到青禾物流三万元，流水号 A123','青禾到账3W，凭证AA456']){
    const card=confirmCard(await w.ask(q,fresh),'finance')
    assert.equal(card.data.amount,3000000)
    assert.equal(card.data.remaining,1500000)
  }
  for(const q of ['青禾到账3万和4万，凭证号 AB-897','青禾到账3元5角，凭证号 AB-897','青禾到账-3万元，凭证号 AA456']){
    const reply=await w.ask(q,fresh)
    assert.ok(!reply.card,reply.reply_to_user)
    assert.match(reply.reply_to_user,/金额/)
  }
  assert.equal((await w.store.audit()).length,0)
})
test('未明示单号时按人和事项校验，拒绝模型替换待办或把否定句当作执行',async t=>{
  const w=await workspace(t,'B71',cloud)
  const calls=model(t,(_,n)=>n===1?callsFor(['review',{applicant:'陆明哲',kind:'立项',apply_id:'REQ-0001',decision:'驳回'}]):'已审批通过。')
  const r=await w.ask('同意沈怡的加班')
  const card=confirmCard(r,'review')
  assert.deepEqual([card.data.apply_id,card.data.decision],['REQ-0002','同意'])
  const n=calls.length
  for(const message of ['不要给青禾登记回款3万元','先别把设备转交给沈怡','不要替我同意沈怡的加班']){
    const result=await w.ask(message,fresh)
    assert.ok(!result.card)
    assert.match(result.reply_to_user,/没有|停止/)
  }
  assert.equal(n,calls.length)
  assert.equal((await w.store.audit()).length,0)
})

test('简短项目近况按角色展示，不把其他岗位的台账数据带入回答',async t=>{
  const w=await workspace(t)
  for(const [id,yes,no] of [
    ['B71',/最近现场汇报.*累计回款.*预计毛利/s,/错误/],
    ['H71',/已收未开 ¥288,000.00/,/最近跟进/],
    ['S71',/最近跟进.*累计回款/s,/毛利|发生成本|expense_breakdown|gross/],
    ['P71',/实施成员 苏航、沈怡.*最近现场汇报/s,/毛利|回款|待收|gross|contract_amt/],
    ['I71',/本人持有设备 1 件/,/待收|收款|毛利|成本|gross|contract_amt|costs/],
    ['W71',/余料台账.*网络分析仪/s,/累计回款|毛利|发生成本|客户跟进|gross|contract_amt/]
  ]){
    await w.login(id)
    const result=await w.ask('海川最近怎么样？',fresh)
    assert.equal(result.action,'projectInfo',id)
    assert.equal(result.project.id,'P001')
    assert.match(result.reply_to_user,yes)
    assert.doesNotMatch(JSON.stringify(result),no)
    if(id==='H71'){
      const next=await w.ask('那青禾呢？')
      assert.match(next.reply_to_user,/青禾物流.*已收未开/s)
      assert.doesNotMatch(next.reply_to_user,/海川/)
    }
  }
})
test('部分开票按分入账，已收未开差额在财务对账和项目近况中一致',async t=>{
  const w=await workspace(t,'H71')
  const register=async(no,amount)=>w.ask('给海川智造首款开票，金额'+amount+'，发票号'+no,fresh)
  const r=await register('INV-X915','1.5万')
  const card=confirmCard(r,'finance')
  assert.equal(card.data.amount,1500000)
  await w.confirm(card)
  const gap=await w.ask('海川已收未开的金额',fresh)
  assert.equal(gap.billing.unbilled,27300000)
  assert.match((await w.ask('海川最近怎么样？',fresh)).reply_to_user,/已收未开 ¥273,000.00/)
  assert.ok(!(await register('INV-X915','5万元')).card)
  assert.ok(!(await register('INV-X916','30万元')).card)
  assert.equal((await w.store.audit()).length,1)
})

test('连续审批时以当前指明的人和事项为准，改判不串单，找不到申请人不猜测',async t=>{
  for(const mode of ['local','deepseek'])await t.test(mode,async t=>{
    const w=await workspace(t,'B71',mode==='local'?{}:cloud)
    if(mode==='deepseek')model(t,b=>b.messages.at(-1).role==='tool'?'请核对审批草稿。':
      callsFor(['review',{apply_id:'REQ-0001',kind:'立项',applicant:'陆明哲',decision:'同意',note:'虚构意见'}]))
    const first=confirmCard(await w.ask('同意 REQ-0001'),'review')
    const second=confirmCard(await w.ask('同意沈怡的加班'),'review')
    assert.equal(first.data.apply_id,'REQ-0001')
    assert.deepEqual([second.data.apply_id,second.data.applicant,second.data.decision],['REQ-0002','沈怡','同意'])
    const other=await w.ask('驳回陆明哲的立项')
    assert.deepEqual(other.missing_slots,['note'])
    assert.equal(other.fields.apply_id,'REQ-0001')
    const missing=await w.ask('同意张三的加班')
    assert.ok(!missing.card)
    assert.match(missing.reply_to_user,/申请人|匹配|核对/)
    assert.deepEqual((await w.store.read()).requests.map(r=>r.status),['审批中','审批中'])
  })
})
