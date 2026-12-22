import test from 'node:test'
import assert from 'node:assert/strict'
import {workspace,model,callsFor} from './agent-fixture.mjs'
import {fallback,searchPolicy} from '../knowledge.mjs'
const sequences=[
  ['B71','青禾物流为什么没结项？','那海川呢？','risks','P001'],
  ['B71','查海川智造项目的实施进度','那青禾呢？','projectInfo','P002'],
  ['B71','海川智造的设备占用情况','负责人是谁？','projectInfo','P001'],
  ['B71','查青禾物流的回款','那海川呢？','flow','P001'],
  ['B71','公司本月回款多少？','那上个月呢？','flow','2026-11'],
  ['B71','公司上个月的总收支','那本月呢？','flow','2026-12'],
  ['B71','公司今年的收支','去年呢？','flow','2025'],
  ['B71','本月青禾物流的回款','上个月呢？','flow','2026-11'],
  ['B71','查客户张伟','第二个','customers','C002'],
  ['S71','查客户张伟','第一个','customers','C001'],
  ['S71','查星海医疗的许言','他的项目呢？','customers','C004'],
  ['B71','查看全部项目','第二个','projectInfo','P002'],
  ['B71','查看审批记录','第二笔','requestQuery','REQ-0002'],
  ['B71','查看逾期应收','第一个','projectInfo','P002'],
  ['B71','查看海川智造项目时间线','那青禾呢？','projectTimeline','P002'],
  ['I71','查看海川智造项目','那它的负责人和设备呢？','projectInfo','P001'],
  ['I71','查本月我的考勤','上个月呢？','staff','2026-11-01'],
  ['B71','查本月苏航的签到情况','那上月呢？','staff','2026-11-01'],
  ['P71','查看海川智造项目进度','实施成员有谁？','projectInfo','P001'],
  ['B71','查询青禾物流的结项风险','那海川智造呢？','risks','P001']
]
test('连续追问验收 · 切换对象、时间或候选序号，每次核对实际工具和对象',async t=>{
  for(const [uid,first,follow,tool,value] of sequences)await t.test(uid+' · '+first+' → '+follow,async t=>{
    const w=await workspace(t,uid)
    const a=await w.ask(first)
    const b=await w.ask(follow,{conversation_id:a.conversation_id})
    assert.equal(b.action,tool,b.reply_to_user)
    assert.equal(b.permission_passed,true)
    assert.deepEqual(b.missing_slots,[])
    assert.ok(!b.card)
    if(value.startsWith('P'))assert.equal(b.project?.id||b.diagnosis?.project_id||b.project_id||b.fields.project_id,value)
    else if(value.startsWith('C'))assert.equal(b.customer.id,value)
    else if(value.startsWith('REQ'))assert.equal(b.requests[0].id,value)
    else{
      assert.equal(b.fields.month||b.fields.year||b.fields.from,value)
      if(b.action==='staff')assert.equal(b.fields.employee_id,a.fields.employee_id)
      if(a.fields.project_id)assert.equal(b.fields.project_id,a.fields.project_id)
      if(b.action==='flow')assert.equal(b.flow.period,value)
    }
  })
})
const recoveries=[
  ['I71','给海川智造项目报销住宿费1200元','expense','project_id','P001'],
  ['I72','报销公司公共费用办公用品86元','expense','amount','86'],
  ['I71','下周三请事假，原因搬家','leave','leave_type','事假'],
  ['I72','明天下午请事假，原因是搬家','leave','start_dt','2026-12-17T13:00'],
  ['I71','申请补签昨天上午签到，原因是手机没电','attendance','target_date','2026-12-15'],
  ['I71','领用六类网线30米，项目海川智造','warehouse','qty','30'],
  ['I71','我要外勤签到，项目海川智造','checkin','project_id','P001'],
  ['I71','海川智造现场汇报进度75%，完成布线','progress','percent','75'],
  ['I72','申请归库激光测距仪','warehouse','asset_sn','EQ-1002'],
  ['P71','给海川智造项目排期，下周一至周五，苏航、沈怡','schedule','project_id','P001'],
  ['S71','给张伟新增跟进纪要，客户同意下周沟通','follow','note','客户同意下周沟通'],
  ['S71','给星海医疗记录跟进纪要，内容是客户已报价','follow','customer_id','C004'],
  ['S71','新建内部项目，项目名内部改造','init','project_type','内部项目'],
  ['S71','新建客户，姓名张强，公司华云','customer','name','张强'],
  ['H71','青禾物流尾款回款三万元','finance','received_amount','30000'],
  ['H71','把午休调整为11:45到13:15','calendar','lunch_start','11:45'],
  ['H71','登记苏航离职设备交接','departure','target_user_id','I71'],
  ['B71','驳回REQ-0002','review','apply_id','REQ-0002'],
  ['B71','同意REQ-0001','review','decision','同意'],
  ['W71','采购入库耗材六类网线，数量10米','warehouse','action_type','入库']
]
test('任务恢复验收 · 切换身份不泄露，重连只能恢复字段，旧授权失效',async t=>{
  for(const [uid,q,action,k,value] of recoveries)await t.test(uid+' · '+q,async t=>{
    const w=await workspace(t,uid)
    const r=await w.ask(q)
    assert.equal(r.action,action)
    const id=r.conversation_id
    assert.ok((await w.request('/api/memory')).tasks.some(x=>x.id===id&&x.action===action))
    await w.login(uid==='B71'?'I72':'B71')
    assert.deepEqual((await w.request('/api/memory')).tasks,[])
    await w.request('/api/agent',{message:'恢复任务',resume_task:id},404)
    await w.request('/api/conversation?id='+id,undefined,404)
    if(r.card)await w.confirm(r.card,403)
    await w.login(uid)
    const restored=await w.ask('继续选中的任务',{resume_task:id})
    assert.equal(restored.conversation_id,id)
    assert.equal(restored.action,action,restored.reply_to_user)
    assert.equal(String(restored.fields[k]),value)
    if(r.card){
      assert.ok(restored.card||restored.missing_slots.length,restored.reply_to_user)
      assert.notEqual(restored.card?.confirm_card_id,r.card.confirm_card_id)
    }
    assert.equal((await w.store.audit()).length,0)
  })
})
const memory='/api/memory'
const setting={action:'save',confirmed:true,enabled:true,values:{format:'Word',order:'风险优先',unit:'万元'}}
test('偏好经明确同意后才保存，优先本次要求，可暂停、逐项忘记或彻底清空',async t=>{
  const w=await workspace(t)
  const proposal=await w.ask('请记住以后我的汇报先说风险，格式用 Word，金额单位用万元')
  assert.deepEqual(proposal.preference,setting.values)
  assert.equal((await w.request(memory)).enabled,false)
  await w.request(memory,{...setting,confirmed:false},403)
  await w.request(memory,{...setting,values:{api_key:'x'}},400)
  await w.request(memory,{...setting,values:{format:'直接同意'}},400)
  await w.request(memory,setting)
  const r=await w.ask('按我习惯的格式出一份月报。',{new_turn:true})
  assert.equal(r.download.format,'docx')
  assert.match(r.reply_to_user.split('\n')[1],/回款风险.*万元/)
  assert.equal((await w.ask('按我的偏好出一份月报，格式这次用PPT')).download.format,'pptx')
  await w.login('I71')
  assert.deepEqual((await w.request(memory)).values,{})
  await w.request(memory,{...setting,values:{customers:'全部可见'}},400)
  await w.login('B71')
  assert.deepEqual((await w.request(memory)).values,setting.values)
  await w.request(memory,{...setting,enabled:false})
  assert.equal((await w.ask('按我习惯的格式出一份月报。')).download.format,'pptx')
  const forgotten=await w.request(memory,{action:'forget',field:'format',confirmed:true})
  assert.deepEqual(forgotten.values,{order:'风险优先',unit:'万元'})
  const cleared=await w.request(memory,{action:'clear',confirmed:true})
  assert.deepEqual(cleared.values,{})
  assert.equal(cleared.enabled,false)
})
test('临时对话不继承偏好、不读历史待办、不写入对话列表，退出时销毁确认卡',async t=>{
  const w=await workspace(t)
  await w.request(memory,setting)
  const stored=await w.ask('驳回 REQ-0002')
  const r=await w.ask('按我习惯的格式出一份月报',{new_turn:true,temporary:true})
  assert.equal(r.temporary,true)
  assert.equal(r.download.format,'pptx')
  assert.deepEqual((await w.ask('查看未完成任务')).tasks,[])
  const current=await w.ask('同意 REQ-0001')
  assert.ok(current.card)
  assert.deepEqual((await w.store.readThreads('B71')).map(x=>x.id),[stored.conversation_id])
  assert.deepEqual((await w.request('/api/conversations')).chats.map(x=>x.id),[stored.conversation_id])
  await w.request('/api/temporary/end',{id:stored.conversation_id},403)
  await w.request('/api/temporary/end',{id:r.conversation_id})
  await w.request('/api/conversation?id='+r.conversation_id,undefined,404)
  await w.confirm(current.card,409)
  assert.equal((await w.store.audit()).length,0)
})
test('跨日自然恢复，歧义时展示候选，过期卡只恢复草稿，银行卡流水不进持久化记忆',async t=>{
  const w=await workspace(t,'I71')
  const a=await w.ask('给海川智造项目报销住宿费1200元')
  await w.ask('报销办公费40元，公司公共费用',{new_turn:true})
  w.advance(86400000)
  await w.login('I71')
  const list=await w.ask('昨天那个报销继续办',{new_turn:true})
  assert.equal(list.tasks.length,2)
  const r=await w.ask('继续这项任务',{resume_task:a.conversation_id})
  assert.equal(r.fields.project_id,'P001')
  assert.equal(Number(r.fields.amount),1200)
  await w.login('H71')
  const bill=await w.ask('青禾物流尾款回款3万元，银行流水号Z456789')
  assert.ok(bill.card)
  const stored=JSON.stringify(await w.store.readThreads('H71'))
  assert.doesNotMatch(stored,/Z456789/)
  assert.ok(!stored.includes(bill.card.confirm_card_id))
  await w.login('H71')
  const retry=await w.ask('继续任务',{resume_task:bill.conversation_id})
  assert.deepEqual(retry.missing_slots,['voucher'])
  assert.ok(!retry.card)
  await w.ask('取消')
  assert.equal((await w.request(memory)).tasks.length,0)
})
test('经验摘要经人事财务核对发布，排除原始隐私，经验不作为正式条款，旧版按可见性查询',async t=>{
  const w=await workspace(t,'H71')
  const release='发布经验案例《现场验收交接》版本v1，正文：'
  const secret=await w.ask(release+'客户张伟和陆明哲同时在现场。')
  assert.ok(!secret.card)
  assert.match(secret.reply_to_user,/敏感|去除/)
  const draft=await w.ask(release+'验收时核对设备归还清单，提前检查安装照片。',{new_turn:true})
  assert.ok(draft.card)
  assert.equal((await w.store.read()).policies.length,1)
  await w.confirm(draft.card)
  const ask='海川项目准备验收了，之前类似项目有哪些容易出问题的地方？'
  const r=await w.ask(ask)
  assert.match(r.reply_to_user,/仅供参考.*\n.*《现场验收交接》/)
  assert.equal(r.examples.length,1)
  assert.equal(searchPolicy(await w.store.read(),'验收时核对设备归还清单','2026-12-16').reply,fallback)
  for(const v of ['V1','V2']){
    const policy=await w.ask('发布制度《领取规范》分类仓库管理，版本'+v+'，正文：领用耗材需要核对库存。',{new_turn:true})
    assert.ok(policy.card,policy.reply_to_user)
    await w.confirm(policy.card)
  }
  const old=await w.ask('查询制度《领取规范》历史版本',{new_turn:true})
  assert.equal(old.documents.length,2)
  assert.equal(old.documents.filter(x=>x.active).length,1)
  await w.login('I71')
  assert.deepEqual((await w.ask('查询制度《领取规范》历史版本')).documents.map(x=>x.version),['V2'])
  assert.match((await w.ask(ask)).reply_to_user,/安装照片/)
  for(const text of ['员工迟到算旷工吗？','迟到会扣钱吗？','出差宠物寄养可以报销吗']){
    const result=await w.ask(text,{new_turn:true})
    assert.equal(result.reply_to_user,fallback)
  }
  const s=await w.store.read()
  s.policies[0].vectors=[[1,0]]
  assert.equal(searchPolicy(s,'迟到会罚款吗？','2026-12-16',[1,0]).reply,fallback)
})

test('逐步恢复查询任务，只记步骤名。中断后销售有新跟进，恢复时复核并取消不必要的催办',async t=>{
  const w=await workspace(t,'B71',{deepseekKey:'fixture'})
  const started=Promise.withResolvers()
  const calls=model(t,(body,n,signal)=>{
    if(n===1)return callsFor(['receivables',{overdue_only:true}])
    if(n>2)return '不应再向模型发起重复规划'
    return new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>resolve(new Response(null,{status:504})),3000)
      signal.addEventListener('abort',()=>{
        clearTimeout(timeout)
        reject(signal.reason)
      },{once:true})
      started.resolve()
    })
  })
  const operation_id=crypto.randomUUID()
  const pending=w.ask('帮我查所有回款逾期的项目，看看销售有没有跟进，整理成一份汇报，给没跟进的人准备催办消息',{operation_id})
  await Promise.race([started.promise,pending.then(()=>assert.fail('应先执行一次应收查询'))])
  await w.request('/api/agent/cancel',{operation_id})
  const reply=await pending
  assert.ok(reply.retryable)
  assert.equal((await w.store.audit()).length,0)
  const [task]=(await w.request(memory)).tasks
  assert.equal(task.stage,'可重试')
  assert.equal(task.completed.length,1)
  const [thread]=await w.store.readThreads('B71')
  assert.deepEqual(thread.context.retry.completed,['receivables'])
  assert.doesNotMatch(JSON.stringify(thread.context.retry),/45000|陆明哲|45,000/)
  await w.login('H71')
  assert.deepEqual((await w.request(memory)).tasks,[])
  const follow=await w.ask('青禾物流尾款催收，备注已向客户确认月底付款',{provider:'local'})
  await w.confirm(follow.card)
  await w.login('B71')
  const result=await w.ask('继续刚才的任务')
  assert.equal(result.trace[0].tool,'resume')
  assert.match(result.reply_to_user,/已向客户确认月底付款/)
  assert.equal(result.download.topic,'应收')
  assert.deepEqual(result.reminders,[])
  assert.equal(calls.length,2)
  assert.deepEqual((await w.request(memory)).tasks,[])
  assert.equal((await w.store.read()).messages.some(x=>x.type==='催办'),false)
})
test('客户点选结果可用于同名跟进，明确指定另一家公司时以当次原话为准',async t=>{
  const w=await workspace(t,'S71',{deepseekKey:'fixture'})
  model(t,(_,n)=>n%2===1?callsFor(['follow',{customer_id:'C001',note:'月底前定下来'}]):'已完成客户登记')
  const both=async()=>{
    await w.ask('查客户张伟',{provider:'local',new_turn:true})
    await w.ask('第二个')
  }
  await both()
  const r=await w.ask('今天又和张伟聊了一下，他说月底前定下来，帮我记一下。')
  assert.equal(r.fields.customer_id,'C002')
  assert.ok(r.card)
  await both()
  const fresh=await w.ask('给海川智造的张伟记录跟进，月底前定下来',{provider:'local'})
  assert.equal(fresh.fields.customer_id,'C001')
  assert.equal((await w.store.audit()).length,0)
})
test('标题、消息正文和下轮模型历史都不带原始定位或口述的密钥、凭证号',async t=>{
  const w=await workspace(t,'H71',{deepseekKey:'fixture'})
  const q='API key：TESTKEY_9ZP8，凭证号 BANK-ZXC，纬度39.912345，经度116.123456'
  const secret=/TESTKEY_9ZP8|BANK-ZXC|39\.912345|116\.123456/
  const r=await w.ask(q,{provider:'local'})
  assert.doesNotMatch(JSON.stringify(await w.thread(r.conversation_id)),secret)
  assert.doesNotMatch(JSON.stringify(await w.store.readThreads('H71')),secret)
  const cloud=model(t,()=>'需要了解哪个项目？')
  await w.ask('介绍一下项目管理')
  assert.ok(cloud.length)
  assert.doesNotMatch(JSON.stringify(cloud),secret)
})

test('删除对话必须明确确认且限本人，撤销待确认卡，清空个人记忆不会撤销已入账业务',async t=>{
  const w=await workspace(t,'B71')
  await w.request(memory,setting)
  const preview=await w.ask('同意REQ-0001')
  const id=preview.conversation_id
  const request={action:'forgetConversation',id,confirmed:true}
  await w.request(memory,{...request,confirmed:false},403)
  assert.equal((await w.request(memory)).chats.length,1)
  await w.login('I72')
  await w.request(memory,request,404)
  await w.ask('我今天打卡了吗')
  await w.login('B71')
  const live=await w.ask('继续刚才的任务')
  assert.ok(live.card)
  await w.request(memory,request)
  await w.request('/api/conversation?id='+id,undefined,404)
  await w.confirm(live.card,409)
  assert.deepEqual((await w.request(memory)).values,setting.values)
  assert.equal((await w.store.audit()).length,0)
  const committed=await w.ask('同意REQ-0001')
  await w.confirm(committed.card)
  const clear={action:'clearPersonal',confirmed:true,ids:[committed.conversation_id]}
  const next=await w.ask('我的待办',{new_turn:true})
  await w.request(memory,clear,409)
  const state=await w.request(memory,{...clear,ids:[...clear.ids,next.conversation_id]})
  assert.deepEqual([state.chats,state.tasks,state.values,state.enabled],[[],[],{},false])
  assert.equal((await w.store.audit()).length,1)
  assert.equal((await w.store.read()).requests[0].status,'已通过')
  await w.login('I72')
  assert.equal((await w.request(memory)).chats.length,1)
})

test('已确认的一步保留，后续步骤可替换或取消，旧单号和旧决定不可沿用',async t=>{
  for(const replace of [true,false]){
    const w=await workspace(t)
    const a=await w.ask('同意 REQ-0001，驳回 REQ-0002，原因是材料不全')
    assert.equal(a.plan.actions.length,2)
    await w.confirm(a.card)
    const changed=await w.ask(replace?'下一步改成同意 REQ-0002':'取消后续步骤')
    assert.ok(!changed.card)
    const next=await w.ask('继续')
    if(replace){
      assert.deepEqual([next.card.data.apply_id,next.card.data.decision,next.card.data.note],['REQ-0002','同意',''])
    }else{
      assert.ok(!next.card)
      assert.deepEqual((await w.request(memory)).tasks,[])
    }
    const ledger=await w.store.read()
    assert.deepEqual(ledger.requests.map(x=>x.status),['已通过','审批中'])
    assert.equal((await w.store.audit()).length,1)
  }
})
test('尚未通过审核的案例不外发，不向向量服务发送，普通登录无权发布',async t=>{
  const w=await workspace(t,'H71',{deepseekKey:'fixture',vectorKey:'fixture-vector'})
  const calls=model(t,()=>'请指定关注事项')
  const q='发布经验案例《实施交接》版本v1，正文：客户张伟在东山路七号的验收原文。'
  const a=await w.ask(q)
  assert.ok(!a.card)
  assert.equal(calls.length,0)
  await w.ask('介绍一下如何查询员工进度')
  await w.ask('查一下公司经营状况')
  assert.ok(calls.length>0)
  assert.doesNotMatch(JSON.stringify(calls),/东山路七号|验收原文/)
  await w.login('S71')
  const forbidden=await w.ask(q)
  assert.equal(forbidden.permission_passed,false)
  assert.equal((await w.store.audit()).length,0)
})

test('查询习惯逐人确认，本次明说全部范围或本月时覆盖默认选择',async t=>{
  const examples=[
    ['W71','记住，以后看物资列表默认只看外借设备','查看物资列表','查看全部物资列表',{inventory:'外借'},'status'],
    ['S71','以后看客户列表默认只看有逾期记录的客户','客户列表','列出全部客户列表',{customers:'有逾期记录'},'overdue_only'],
    ['B71','以后看项目列表默认只看在建项目','项目列表','查看全部项目',{projects:'在建'},'stage_filter'],
    ['H71','请记住以后默认用上个月出经营汇报，先说风险，再说进度','按照我的习惯出份经营报告','本月经营汇报',{order:'风险优先',period:'上月'},'month']
  ]
  for(const [id,q,second,override,values,key] of examples){
    const w=await workspace(t,id)
    const r=await w.ask(q)
    assert.deepEqual(r.preference,values)
    assert.ok(!r.card)
    await w.request('/api/memory',{action:'save',confirmed:true,enabled:true,values:r.preference})
    const a=await w.ask(second,{new_turn:true})
    const b=await w.ask(override,{new_turn:true})
    assert.equal(a.action,b.action,override)
    if(key==='month'){
      assert.deepEqual([a.fields.month,a.fields.risk_first,b.fields.month],['2026-11',true,'2026-12'])
      assert.ok(a.download&&b.download)
    }else{
      assert.equal(a.fields[key],key==='overdue_only'?true:Object.values(values)[0])
      assert.ok(!b.fields[key])
      assert.ok((a.items||a.matches).length<(b.items||b.matches).length)
    }
    assert.deepEqual((await w.ask(second,{new_turn:true})).fields,a.fields)
  }
})
