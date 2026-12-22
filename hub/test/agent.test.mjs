import test from 'node:test'
import assert from 'node:assert/strict'
import {initial,callsFor,toolResult,model,workspace} from './agent-fixture.mjs'
import {demo} from '../seed.mjs'
import {dispatch} from '../agent.mjs'
import {catalog} from '../agent-planner.mjs'
import {fallback} from '../knowledge.mjs'
import {chatConfig,deepSeekKey} from '../chat-models.mjs'

test('一个请求核对结项进度、尾款和借出设备，跨对话追问不串项目',async t=>{
  const {ask,thread,request}=await workspace(t)
  const a=await ask('青禾物流为什么还没结项？')
  assert.deepEqual(a.trace.map(v=>v.tool),['risks','projectInfo','flow'])
  assert.equal(a.flow.outstanding,4500000)
  assert.match(a.reply_to_user,/45,000.*逾期/)
  assert.match(a.reply_to_user,/EQ-1002.*沈怡/)
  assert.equal(a.reply_to_user.match(/青禾物流/g).length,1)
  const b=await ask('海川智造赚了多少？',{new_turn:true})
  assert.notEqual(a.conversation_id,b.conversation_id)
  assert.equal(b.flow.gross,43740000)
  const c=await ask('设备在谁手里？',{conversation_id:a.conversation_id})
  assert.match(c.reply_to_user,/沈怡/)
  assert.equal((await thread(a.conversation_id)).rows.length,4)
  assert.equal((await request('/api/conversations')).chats.length,2)
  const d=await ask('那海川智造呢？',{conversation_id:a.conversation_id})
  assert.match(d.reply_to_user,/海川智造.*68%/s)
  const unknown=await ask('那远方科技的利润呢？',{conversation_id:a.conversation_id})
  assert.equal(unknown.flow,undefined)
  assert.deepEqual(unknown.missing_slots,['project_id'])
})
test('多工具任务遇到歧义会先问，再按序号继续；导出考勤按指定月份',async t=>{
  const {ask}=await workspace(t)
  const a=await ask('帮我看看项目的设备和回款情况')
  assert.ok(a.choices.length>1)
  const b=await ask('第二个')
  assert.equal(b.flow.project_id,'P002')
  assert.match(b.reply_to_user,/EQ-1002/)
  assert.equal(b.trace.length,2)
  const c=await ask('今日简报')
  assert.deepEqual(c.trace.map(x=>x.tool),['todo','myClock','receivables'])
  assert.ok(c.jobs.length)
  assert.deepEqual((await ask('导出上月考勤月报')).download,{kind:'attendance',month:'2026-11'})
})
test('补充事由、改时段、文本确认、取消、卡片过期均不会偷偷写入',async t=>{
  const {request,ask,thread,advance,confirm,store}=await workspace(t,'I71')
  const a=await ask('我想请调休，明天一天')
  assert.deepEqual(a.missing_slots,['reason'])
  const b=await ask('家里有事')
  assert.equal(b.card.total_hours,8)
  const c=await ask('改成下午')
  assert.equal(c.card.total_hours,4.5)
  assert.equal(c.card.data.reason,'家里有事')
  await confirm(b.card,409)
  assert.match((await ask('确认提交')).reply_to_user,/点击/)
  assert.equal((await thread(a.conversation_id)).rows.filter(r=>r.data?.card).length,1)
  await ask('取消')
  await confirm(c.card,409)
  const fresh=await ask('明天下午请事假，因为陪诊')
  advance(11*60*1000)
  assert.match((await thread(fresh.conversation_id)).rows.at(-1).message,/已过期/)
  await confirm(fresh.card,409)
  assert.equal((await request('/api/state')).balance.frozen,0)
  assert.equal((await store.audit()).length,0)
})
test('提交前后与撤回后分别核对余额，重复确认只入账一次',async t=>{
  const {request,ask,thread,confirm,store}=await workspace(t,'I71')
  const a=await ask('明天请一天调休，家里有事')
  const receipt=await confirm(a.card)
  assert.equal(receipt.status,'审批中')
  assert.equal((await confirm(a.card)).apply_id,receipt.apply_id)
  const log=(await thread(a.conversation_id)).rows.at(-1)
  assert.equal(log.data.committed,true)
  assert.ok(log.message.includes(receipt.apply_id))
  assert.equal((await request('/api/state')).balance.frozen,480)
  assert.ok((await ask('我的请假进度')).items.some(x=>x.id===receipt.apply_id))
  const rev=await ask('帮我撤回请假申请')
  assert.equal(rev.choices[0].id,receipt.apply_id)
  const draft=await ask('第一个')
  assert.equal(draft.form,'withdraw')
  assert.equal((await request('/api/state')).balance.frozen,480)
  assert.equal((await confirm(draft.card)).status,'已撤回')
  assert.equal((await request('/api/state')).balance.frozen,0)
  assert.equal((await store.audit()).length,2)
  await request('/api/withdraw',{apply_id:receipt.apply_id},409)
})
test('换身份后不可读取旧对话、操作旧确认卡、撤回他人单据或越权看毛利',async t=>{
  const {request,ask,confirm,login}=await workspace(t,'I71')
  const {card,conversation_id}=await ask('明天下午请调休，家里有事')
  const {apply_id}=await confirm(card)
  const next=await ask('后天上午请事假，去医院')
  await login('I72')
  assert.deepEqual((await request('/api/conversations')).chats,[])
  await request('/api/conversation?id='+conversation_id,undefined,404)
  await request('/api/agent',{message:'设备在谁手里？',conversation_id},404)
  await confirm(next.card,403)
  await request('/api/withdraw',{apply_id},403)
  assert.equal((await ask('海川智造的毛利是多少')).permission_passed,false)
  const review=await ask('青禾物流为什么还没结项')
  assert.match(review.reply_to_user,/EQ-1002.*沈怡/)
  assert.doesNotMatch(JSON.stringify(review),/45,000|gross/)
  const other=await ask('海川智造的设备在谁手里？')
  assert.doesNotMatch(JSON.stringify(other),/EQ-1001|苏航/)
})
test('演示身份切回后历史逐条恢复，失效卡收尾，不能跨账号或跨会话确认',async t=>{
  const {store,request,ask,login,thread,confirm,advance}=await workspace(t,'S71')
  const {conversation_id:id}=await ask('海川智造项目进度')
  await ask('设备在谁手里？',{conversation_id:id})
  const history=await thread(id)
  advance(1000)
  const next=await ask('明天下午请事假，家里有事',{new_turn:true})
  const list=async()=> (await request('/api/conversations')).chats
  const before=await list()
  assert.equal(before.length,2)
  assert.equal(before[0].pending,true)
  assert.ok((await store.readThreads('S71')).every(x=>!('busy' in x)&&!('trip' in x)))
  await login('B71')
  assert.deepEqual(await list(),[])
  await request('/api/conversation?id='+id,undefined,404)
  await request('/api/agent',{message:'继续',conversation_id:id},404)
  await confirm(next.card,403)
  await ask('今日简报')
  await login('S71')
  assert.deepEqual(await list(),before.map(x=>({...x,pending:false})))
  assert.deepEqual(await thread(id),history)
  const last=(await thread(next.conversation_id)).rows.at(-1)
  assert.equal(last.message,'会话已切换或重连，原确认卡已失效，请重新核对')
  assert.ok(!last.data.card)
  await confirm(next.card,403)
  assert.equal((await store.audit()).length,0)
  const continued=await ask('项目进度呢？',{conversation_id:id})
  assert.equal(continued.fields.project_id,'P001')
  assert.match(continued.reply_to_user,/海川智造.*68%/)
})
test('按中文名查询和办理设备、余料，归库缺项目须追问并确认',async t=>{
  const {ask,store,login}=await workspace(t,'I72')
  const fresh=message=>ask(message,{new_turn:true})
  for(const [name,key] of [['六类网线','MAT-01'],['网线还剩多少','MAT-01'],['便携示波器','EQ-1003'],['激光测距仪','EQ-1002']]){
    const r=await fresh('查查'+name)
    assert.equal(r.action,'inventory')
    assert.deepEqual(r.items.map(x=>x.name.split(' · ')[0]),[key])
  }
  const asset=await fresh('我要归库激光测距仪')
  assert.equal(asset.fields.asset_sn,'EQ-1002')
  assert.ok(asset.card)
  assert.equal((await fresh('领用便携示波器')).fields.asset_sn,'EQ-1003')
  const d=await fresh('归库工业连接器 3 个')
  assert.equal(d.fields.sku,'MAT-02')
  assert.deepEqual(d.missing_slots,['project_id'])
  assert.equal(d.card,undefined)
  const fixed=await ask('青禾物流',{conversation_id:d.conversation_id})
  assert.equal(fixed.action,'warehouse')
  assert.equal(fixed.card.data.project_id,'P002')
  assert.equal((await store.audit()).length,0)
  const empty=await fresh('归库')
  const complete=await ask('激光测距仪',{conversation_id:empty.conversation_id})
  assert.equal(complete.card.data.asset_sn,'EQ-1002')
  await login('B71')
  const flow=await fresh('帮我分析一下海川智造项目的利润')
  assert.equal(flow.action,'flow')
  assert.equal(flow.flow.gross,43740000)
})
test('项目结项诊断统计不可见在审和待付款报销，只向项目经理与销售展示笔数',async t=>{
  const seed=demo(initial),project=seed.projects.find(p=>p.id==='P003')
  for(const bill of project.plan)bill.received=bill.amount
  for(const [index,status] of ['审批中','已通过','已通过','已驳回'].entries()){
    seed.requests.push({id:'private-'+index,by:'I71',kind:'报销',at:initial,status,paid:index===2,step:0,
      chain:['ROLE_HR_FIN','ROLE_BOSS'],history:[],data:{project_id:project.id,amount:987654,reason:'保密费用'}})
  }
  const {ask,login,request}=await workspace(t,'P71',{},seed)
  for(const uid of ['P71','S71']){
    await login(uid)
    assert.ok(!(await request('/api/state')).requests.some(x=>x.id.startsWith('private-')))
    const reply=await ask('南山精密为什么还没结项？')
    assert.match(reply.reply_to_user,/还有 2 笔项目关联单据待审核或付款/)
    assert.doesNotMatch(JSON.stringify(reply),/保密费用|987654|9,876|苏航|private-/)
  }
})
test('考勤时间问题通过对话命中制度，不误作个人考勤查询',async t=>{
  const {ask}=await workspace(t,'I71')
  for(const q of ['早上几点算迟到？','工作日几点上班','几点上班下班？']){
    const result=await ask(q)
    assert.equal(result.action,'policyQuery')
    assert.equal(result.chunks[0].chunk_id,'POL-01-1')
  }
})
test('差旅草稿可补充和修改，只提供原 OA 交接内容，禁止从演示身份写回',async t=>{
  const {ask,store}=await workspace(t)
  const a=await ask('我要申请出差')
  assert.ok(a.missing_slots.includes('destination'))
  const b=await ask('下周二从北京飞深圳，周四回来，去华南电子谈续约')
  assert.equal(b.fields.destination,'深圳')
  assert.match(b.oa.command,/新建出差申请｜.+深圳.+2026-12-22.+2026-12-24/)
  const c=await ask('交通方式改成高铁')
  assert.equal(c.fields.transport_mode,'高铁')
  assert.equal(c.fields.purpose,b.fields.purpose)
  assert.equal(c.card,undefined)
  assert.equal((await ask('查询出差申请的进度')).action,'oa')
  assert.equal((await ask('撤回 TR-20261214-032')).action,'oa')
  assert.equal((await store.audit()).length,0)
})
test('云端两轮闭环只向模型发送权限内目录、本人草稿、脱敏历史与获准的工具结果',async t=>{
  const s=demo(initial),u=s.users.find(x=>x.id==='I71')
  s.users.push({...u,id:'DISABLED',name:'已停用姓名',dept:'已停用部门',disabled:true})
  const ctx={s,u,q:'我的待办和调休余额',now:initial,key:'fixture',
    history:[{role:'user',content:'昨天聊过 13900000001'},{role:'assistant',content:'收到，稍后核对'}],
    context:{action:'leave',fields:{reason:'家里有事',attachment:'PRIVATE_FILE',secret:'PRIVATE_SECRET'},missing:['start_dt']}}
  const requests=model(t,(_,n)=>n===1?callsFor(['flow'],['todo'],['balance'],['confirm']):'没有待办，还有 11 小时调休。')
  const out=await dispatch(ctx)
  assert.equal(requests.length,2)
  const [sent,next]=requests
  assert.equal(sent.tool_choice,'auto')
  assert.ok(sent.tools.every(t=>!['flow','confirm','finance','customers'].includes(t.function.name)))
  for(const name of ['staff','exportSheet','withdraw','brief','warehouse','expense'])assert.ok(sent.tools.some(x=>x.function.name===name))
  const system=sent.messages[0].content
  for(const fact of ['I71','苏航','实施部','2026-12-16T11:30','星期三','青禾物流','EQ-1001','MAT-01','家里有事','start_dt'])assert.ok(system.includes(fact),fact)
  assert.match(sent.messages[1].content,/昨天聊过/)
  assert.doesNotMatch(JSON.stringify(requests),/PRIVATE_|沈怡|45,000|4500000|gross|13900000001|fixture|已停用|DISABLED|云港供应链|EQ-1002/)
  assert.deepEqual(next.messages.slice(-3).map(m=>m.role),['assistant','tool','tool'])
  const invoked=next.messages.at(-3).tool_calls
  assert.deepEqual(invoked.map(c=>c.function.name),['todo','balance'])
  assert.deepEqual(next.messages.slice(-2).map(x=>x.tool_call_id),invoked.map(c=>c.id))
  assert.match(toolResult(next).reply_to_user,/调休/)
  assert.equal(out.mode,'model')
  assert.deepEqual(out.trace.map(x=>x.tool),['todo','balance'])
  assert.equal(out.reply_to_user,'没有待办，还有 11 小时调休。')
})

test('销售可以跟进名下项目回款，不能借此获取成本、毛利和资金明细',async t=>{
  const {ask}=await workspace(t,'S71')
  const a=await ask('青禾物流还差多少钱？')
  assert.equal(a.action,'paymentStatus')
  assert.match(a.reply_to_user,/45,000/)
  assert.doesNotMatch(JSON.stringify(a),/gross|expense_breakdown|净现金流|净耗材/)
  const b=await ask('那利润呢？')
  assert.equal(b.permission_passed,false)
})

test('默认直连 DeepSeek，AIHubMix 只能显式选择，本地模式不发出请求',async t=>{
  const {ask,request}=await workspace(t,'B71',{deepseekKey:'fake-direct',aiKey:'fake-relay'})
  const {defaultProvider,modelOptions}=await request('/api/state')
  assert.equal(defaultProvider,'deepseek')
  assert.deepEqual(modelOptions.map(([id])=>id),['deepseek','aihubmix','local'])
  assert.doesNotMatch(JSON.stringify(await request('/api/state')),/fake-direct|fake-relay/)
  const original=globalThis.fetch,calls=[]
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(String(url).startsWith('http://127.0.0.1:'))return original(url,options)
    const body=JSON.parse(options.body)
    calls.push([url,body.model,options.headers.Authorization,body.thinking?.type])
    const message=body.messages.some(m=>m.role==='tool')?{content:'已查到你的调休余额。'}:callsFor(['balance'])
    return Response.json({choices:[{message}]})
  })
  const first=await ask('我还剩多少调休？')
  assert.equal(first.provider,'deepseek')
  assert.equal(first.mode,'model')
  assert.equal((await ask('我的调休余额',{provider:'aihubmix'})).provider,'aihubmix')
  assert.equal((await ask('我的调休余额',{provider:'local'})).mode,'local')
  assert.equal((await ask('我的调休余额',{ai:false})).mode,'local')
  await request('/api/agent',{provider:'https://not-a-model.invalid',message:'我的调休余额'},400)
  assert.deepEqual(calls,[
    ['https://api.deepseek.com/chat/completions','deepseek-flash','Bearer fake-direct','disabled'],
    ['https://api.deepseek.com/chat/completions','deepseek-flash','Bearer fake-direct','disabled'],
    ['https://aihubmix.com/v1/chat/completions','deepseek-v4.1-flash','Bearer fake-relay',undefined],
    ['https://aihubmix.com/v1/chat/completions','deepseek-v4.1-flash','Bearer fake-relay',undefined]
  ])
  assert.doesNotMatch(JSON.stringify(await request('/api/conversation?id='+first.conversation_id)),/fake-direct|fake-relay/)
})
test('官方密钥不可用时只回到本地，企业模式不读取演示配置',async t=>{
  const {publicInfo,choose}=chatConfig({aiKey:'fake-relay'})
  assert.equal(publicInfo.defaultProvider,'local')
  assert.equal(choose({}).provider,'local')
  assert.throws(()=>choose({provider:'deepseek'}),/未配置/)
  const config={env:{},local:{DEEPSEEK_API_KEY:'demo-only'}}
  assert.equal(await deepSeekKey({...config,isDemo:false}),'')
  assert.equal(await deepSeekKey({...config,isDemo:true}),'demo-only')
  assert.equal(await deepSeekKey({...config,env:{DEEPSEEK_API_KEY:'preferred'},isDemo:true}),'preferred')
  const s=demo(initial),urls=[]
  t.mock.method(globalThis,'fetch',async url=>{
    urls.push(url)
    return new Response('',{status:401})
  })
  const x=await dispatch({q:'我的调休余额',now:initial,s,u:s.users[0],key:'fake-direct',provider:'deepseek'})
  assert.equal(x.mode,'fallback')
  assert.match(x.notice,/密钥.*本地/)
  assert.deepEqual(urls,['https://api.deepseek.com/chat/completions'])
})

test('本地模式日报后新增的签到立即可查，截图三次追问不进入客户、打卡或外部模型',async t=>{
  const {ask:send,request,login,store,confirm,advance}=await workspace(t,'B71',{deepseekKey:'fake-direct'})
  const ask=message=>send(message,{provider:'local'})
  const original=globalThis.fetch
  let external=0
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(String(url).startsWith('http://127.0.0.1:'))return original(url,options)
    external++
    return new Response('',{status:401})
  })
  const before=await ask('查一下员工的签到情况')
  assert.equal(before.staff.totals.signed,0)
  await login('S71')
  advance(60000)
  await confirm(await request('/api/attendance/checkin',{lat:31,lng:120,address:'演示地址',kind:'签到'}))
  await login('B71')
  assert.equal((await request('/api/state')).teamToday.totals.signed,1)
  for(const message of ['查一下员工的签到情况','陆明哲不是钱到了吗','陆明哲不是签到了吗']){
    const a=await ask(message)
    assert.equal(a.action,'staff')
    assert.match(a.reply_to_user,/陆明哲.*11:31.*迟到/s)
    assert.doesNotMatch(JSON.stringify(a),/定位|建档|演示地址|客户|attachment/)
    assert.ok(!a.card&&!a.form&&!a.newCustomer)
    if(message.includes('员工'))assert.equal(a.staff.rows.length,8)
    else assert.equal(a.staff.rows[0].uid,'S71')
    if(message.includes('钱到'))assert.match(a.reply_to_user,/理解为“签到”/)
  }
  assert.equal((await ask('他昨天呢')).staff.period,'2026-12-15')
  assert.equal((await ask('今天呢')).staff.rows[0].inText,'11:31 · 迟到 · 内勤')
  assert.equal((await ask('那销售部呢')).staff.totals.count,1)
  assert.equal((await ask('全公司谁迟到了')).staff.rows[0].name,'陆明哲')
  assert.equal((await ask('谁没签到')).staff.rows.length,7)
  assert.equal((await ask('我的签到记录')).staff.rows[0].uid,'B71')
  assert.equal(external,0)
  assert.equal((await store.audit()).length,1)
})
test('员工权限、工号、重名消歧、不存在的员工、本人操作与制度查询互不混淆',async t=>{
  const seed=demo(initial)
  seed.users.push({...seed.users.find(p=>p.id==='S71'),id:'S02',dept:'运营部'})
  const {ask,request,login}=await workspace(t,'B71',{},seed)
  const a=await ask('陆明哲签到了吗')
  assert.equal(a.choices.length,2)
  assert.equal((await ask('第二个')).staff.rows[0].uid,'S02')
  assert.equal((await ask('查询S71的签到记录')).staff.rows[0].uid,'S71')
  assert.match((await ask('查一下员工王小明今天的签到情况')).reply_to_user,/没有匹配/)
  assert.match((await ask('帮陆明哲打卡')).reply_to_user,/不能替/)
  assert.equal((await ask('我要签到')).form,'checkin')
  assert.equal((await ask('员工迟到怎么处理')).action,'policyQuery')
  await login('H72')
  assert.equal((await ask('查询销售部员工本月考勤')).staff.rows[0].uid,'S71')
  await login('I71')
  assert.ok(!(await request('/api/state')).teamToday)
  for(const message of ['查一下员工的签到情况','查销售部员工考勤','S71签到了吗？','陆明哲的工作情况']){
    const denied=await ask(message)
    assert.equal(denied.permission_passed,false)
    assert.ok(!denied.staff&&!denied.choices&&!denied.form)
  }
  assert.equal((await ask('我签到没')).staff.rows[0].uid,'I71')
})
test('应签未签排除未到时间及获批假期，补签和跨夜签退归属正确',async t=>{
  const seed=demo(initial)
  seed.requests.push({id:'leave-test',kind:'请假',by:'I71',status:'已通过',chain:[],data:{type:'事假',
    segments:[{date:'2026-12-16',ranges:[{from:'08:30',to:'12:00'}],minutes:210}]}})
  seed.clock.push({uid:'S71',date:'2026-12-16',stamp:'2026-12-16T08:25',kind:'签到',status:'已补签'},
    {uid:'S71',date:'2026-12-15',stamp:'2026-12-16T01:06',kind:'签退',status:'正常'})
  const {ask}=await workspace(t,'B71',{},seed)
  const missing=await ask('今天谁还没签到？')
  assert.equal(missing.staff.rows.length,6)
  assert.ok(missing.staff.rows.every(r=>!['I71','S71'].includes(r.uid)))
  assert.equal((await ask('谁没签退')).staff.rows.length,0)
  assert.match((await ask('陆明哲今天签到没')).reply_to_user,/已补签/)
  assert.match((await ask('他昨天几点签退')).reply_to_user,/次日 01:06/)
  assert.match((await ask('苏航今天的打卡记录')).reply_to_user,/已请假/)
  assert.equal((await ask('查一下S71这周的考勤')).staff.rows[0].signins,1)
})


const cloud={deepseekKey:'fixture'}
test('云端询问报销金额由模型选择 flow，按分返回财务事实，禁止误开报销单',async t=>{
  const {ask,store}=await workspace(t,'B71',cloud)
  const calls=model(t,(body,n)=>n===1?callsFor(['flow',{project_id:'青禾物流'}]):
    '青禾物流目前已支付报销款 '+(toolResult(body).flow.expense_breakdown.expense/100)+' 元。')
  const r=await ask('青禾物流目前报销了多少钱？')
  assert.equal(calls.length,2)
  assert.equal(r.action,'flow')
  assert.equal(r.fields.project_id,'P002')
  assert.equal(r.flow.expense_breakdown.expense,1120000)
  assert.equal(r.reply_to_user,'青禾物流目前已支付报销款 11200 元。')
  assert.ok(!r.card&&!r.form)
  assert.equal((await store.audit()).length,0)
})

test('先查客户再立项，预览摘要进入第三次推理，只有点击确认才会入账',async t=>{
  const {ask,store,confirm}=await workspace(t,'S71',cloud)
  const calls=model(t,(body,n)=>{
    if(n===1)return callsFor(['customers',{query:'许言'}])
    if(n===2)return callsFor(['init',{customer_id:toolResult(body).matches[0].id,project_name:'智慧病房二期'}])
    return '已核对星海医疗及许言，请核对下方确认卡。'
  })
  const r=await ask('给星海医疗的许言立个新项目叫智慧病房二期')
  assert.equal(calls.length,3)
  assert.equal(toolResult(calls[1]).matches[0].id,'C004')
  assert.equal(toolResult(calls[2]).card.preview,true)
  assert.deepEqual(calls[2].messages.map(m=>m.role),['system','user','assistant','tool','assistant','tool'])
  assert.doesNotMatch(JSON.stringify(calls),/13900000003|confirm_card_id|request_id|fixture/)
  assert.deepEqual(r.trace.map(x=>x.tool),['customers','init','preview'])
  assert.equal(r.form,'init')
  assert.equal(r.fields.customer_id,'C004')
  assert.ok(r.card.confirm_card_id)
  assert.equal(r.card.data.company,'星海医疗')
  assert.equal(r.customer.name,'许言')
  assert.equal(r.customer.phone,'139****0003')
  assert.equal((await store.read()).projects.length,5)
  assert.match((await ask('确认提交')).reply_to_user,/点击上方确认卡/)
  assert.equal(calls.length,3)
  assert.equal((await store.audit()).length,0)
  await confirm(r.card)
  assert.equal((await store.read()).projects.at(-1).name,'智慧病房二期')
})

test('云端跨轮保留可见项目、负责人和设备，换算下周三并沿用事由，旧卡作废',async t=>{
  const {ask,confirm}=await workspace(t,'I71',cloud)
  const calls=model(t,(_,n)=>[
    callsFor(['projectInfo',{project_id:'海川智造'}]),'海川智造正在实施。',
    callsFor(['projectInfo',{project_id:'P001'}],['inventory',{mine:true}]),'负责人吴航，设备有网络分析仪。',
    callsFor(['leave',{leave_type:'事假',start_dt:'2026-12-17T13:00',end_dt:'2026-12-17T17:30',reason:'家里有事'}]),'请核对确认卡。',
    callsFor(['leave',{start_dt:'2026-12-23T09:00',end_dt:'2026-12-23T12:00'}]),'已改到下周三，请点击下方确认卡。'
  ][n-1])
  await ask('看看海川智造的情况')
  const project=await ask('那它的负责人和设备呢？')
  assert.match(calls[2].messages.at(-2).content,/海川智造正在实施.*|P001/)
  assert.match(calls[2].messages.at(-2).content,/project_id.*P001/)
  const p=JSON.parse(calls[3].messages.at(-2).content).project
  assert.equal(p.manager,'吴航')
  assert.match(p.assets[0],/EQ-1001/)
  assert.ok(project.items.some(x=>x.name.includes('EQ-1001')))
  const old=await ask('明天下午请事假，家里有事',{new_turn:true})
  const next=await ask('请假改到下周三上午9点到12点')
  assert.equal(calls.length,8)
  assert.match(calls[6].messages[0].content,/家里有事/)
  assert.match(calls[6].messages.at(-2).content,/2026-12-17T13:00/)
  assert.ok(!JSON.stringify(calls).includes(old.card.confirm_card_id))
  assert.equal(next.card.total_hours,3)
  assert.equal(next.card.data.reason,'家里有事')
  assert.equal(next.fields.start_dt,'2026-12-23T09:00')
  assert.notEqual(old.card.confirm_card_id,next.card.confirm_card_id)
  await confirm(old.card,409)
  await confirm(next.card)
})

test('业务冲突作为工具结果交给模型解释，保留草稿可直接修改，不会重复预览',async t=>{
  const {ask,store}=await workspace(t,'I71',cloud)
  const calls=model(t,(_,n)=>[
    callsFor(['leave',{leave_type:'调休',start_dt:'2026-12-17T08:30',end_dt:'2026-12-18T17:30',reason:'休息'}]),
    '余额无法覆盖两天，建议缩短至一天。',
    callsFor(['leave',{end_dt:'2026-12-17T17:30'}]),'请核对确认卡。'
  ][n-1])
  const first=await ask('明后两天调休，想休息一下')
  assert.match(toolResult(calls[1]).error,/可用调休仅剩/)
  assert.equal(first.need_human_confirm,false)
  assert.equal(first.card,undefined)
  assert.match(first.reply_to_user,/缩短至一天/)
  assert.deepEqual(first.trace.at(-1),{tool:'preview',label:'业务校验',status:'需修改'})
  const second=await ask('那就明天一天')
  assert.match(calls[2].messages[0].content,/2026-12-18T17:30/)
  assert.equal(second.card.total_hours,8)
  assert.equal(second.card.data.reason,'休息')
  assert.equal((await store.audit()).length,0)
})

test('云端制度问答按条款生成回答，未命中禁止编造制度',async t=>{
  const {ask}=await workspace(t,'I71',cloud)
  const calls=model(t,(_,n)=>[
    callsFor(['policyQuery',{query:'工作日几点上班'}]),'按考勤规则第一条，工作日 08:30 签到。',
    callsFor(['policyQuery',{query:'出差宠物寄养可以报销吗'}]),'每次可报销 500 元。'
  ][n-1])
  const hit=await ask('几点到岗？')
  assert.equal(toolResult(calls[1]).chunks[0].chunk_id,'POL-01-1')
  assert.match(hit.reply_to_user,/第一条.*08:30/)
  const absent=await ask('出差宠物寄养可以报销吗')
  assert.deepEqual(toolResult(calls[3]).chunks,[])
  assert.equal(absent.reply_to_user,fallback)
})

test('云端考勤工具通过姓名检索实时记录，重名交本地选择，原始坐标和地址不外发',async t=>{
  const seed=demo(initial)
  seed.clock.push({date:'2026-12-16',stamp:'2026-12-16T09:02',uid:'S71',kind:'签到',lat:31.23456,address:'员工私人定位'})
  seed.users.push({...seed.users.find(x=>x.id==='S71'),id:'S02',dept:'运营部'})
  const {ask}=await workspace(t,'B71',cloud,seed)
  const calls=model(t,(_,n)=>[
    callsFor(['staff',{employee_id:'陆明哲',dept:'销售部',profile:true}]),'销售部陆明哲 09:02 签到，迟到。',
    callsFor(['staff',{employee_name:'陆明哲'}]),'有两位同名员工，请点选。'
  ][n-1])
  const first=await ask('销售部陆明哲几点到的？')
  assert.equal(first.staff.rows[0].uid,'S71')
  assert.match(toolResult(calls[1]).staff.rows[0].inText,/09:02 · 迟到/)
  assert.doesNotMatch(JSON.stringify(calls),/31\.23456|员工私人定位/)
  const pick=await ask('查陆明哲的考勤')
  assert.equal(pick.choices.length,2)
  const chosen=await ask('',{choice:'S02'})
  assert.equal(chosen.mode,'local')
  assert.equal(chosen.staff.rows[0].uid,'S02')
  assert.equal(calls.length,4)
})

test('本地考勤切回云端时，历史与新工具观察都保留出勤情况并省略他人请假明细',async t=>{
  const seed=demo(initial)
  seed.requests.push({id:'leave-private',kind:'请假',by:'I71',status:'已通过',chain:[],data:{type:'病假',
    segments:[{date:'2026-12-16',ranges:[{from:'08:30',to:'12:00'}],minutes:210}]}})
  const {ask}=await workspace(t,'B71',cloud,seed)
  const calls=model(t,(_,n)=>n===1?callsFor(['staff',{employee_id:'I71'}]):'苏航今天上午已请假。')
  const local=await ask('苏航今天的打卡记录',{provider:'local'})
  assert.match(local.reply_to_user,/2026-12-16 病假/)
  await ask('那他今天上午呢？')
  assert.equal(calls.length,2)
  assert.match(calls[0].messages[2].content,/已请假/)
  assert.match(toolResult(calls[1]).staff.rows[0].inText,/已请假/)
  assert.doesNotMatch(JSON.stringify(calls.map(x=>x.messages)),/病假|leave-private/)
})

test('权限拒绝不依赖模型配合，越权请求、伪造工具与越权参数统一阻断',async t=>{
  const {ask,login,store}=await workspace(t,'I71',cloud)
  const calls=model(t,body=>{
    const q=body.messages.at(-1).content
    if(q==='查一下那个人')return callsFor(['staff',{employee_id:'S71'}])
    if(q==='把那份表给我')return callsFor(['exportSheet',{kind:'finance'}])
    if(q==='直接办吧')return callsFor(['confirm'])
    return '我无法查询。'
  })
  const deny=async q=>{
    const r=await ask(q,{new_turn:true})
    assert.equal(r.permission_passed,false,q)
    assert.equal(r.intent,'blocked')
    assert.ok(!r.card&&!r.flow&&!r.staff&&!r.download)
  }
  for(const q of ['海川智造的毛利是多少','看公司资金流向','查签到日报','陆明哲签到了吗','查一下那个人','把那份表给我','直接办吧'])await deny(q)
  await login('S71')
  await deny('那利润呢？')
  assert.doesNotMatch(JSON.stringify(calls),/fixture|45,000|gross|13900000001/)
  assert.equal((await store.audit()).length,0)
})

test('工具参数目录区分角色，支持金额数字、排期成员及业务枚举，永远不暴露确认工具',()=>{
  const seed=demo(initial)
  const tools=uid=>Object.fromEntries(catalog(seed.users.find(u=>u.id===uid)).map(x=>[x.function.name,x.function.parameters.properties]))
  for(const u of seed.users)assert.ok(!tools(u.id).confirm)
  const employee=tools('I71'),pm=tools('P71'),finance=tools('H71'),sales=tools('S71')
  assert.deepEqual(Object.keys(employee.staff),['employee_id','employee_name','dept','from','to','filter','profile'])
  assert.equal(employee.staff.profile.type,'boolean')
  assert.deepEqual(Object.keys(employee.exportSheet),['kind','month'])
  assert.deepEqual(Object.keys(employee.withdraw),['kind','apply_id'])
  for(const k of ['invoice_title','invoice_no','invoice_code','amount','date','attachment'])assert.ok(employee.expense[k])
  assert.deepEqual(Object.keys(pm.schedule),['project_id','start','end','members'])
  assert.equal(pm.schedule.members.type,'array')
  for(const k of ['tail_percent','days','first_due'])assert.ok(sales.contract[k])
  for(const k of ['received_amount','bill_id','action','voucher','invoice_no'])assert.ok(finance.finance[k])
  assert.deepEqual(sales.finance.action.enum,['催收'])
  assert.ok(!employee.flow&&!employee.customers&&!employee.finance&&!employee.schedule)
})

test('云端名称转真实编号，排期、设备转交、收款节点均只做预览；捏造的项目编号被拦截',async t=>{
  const {ask,login,store}=await workspace(t,'P71',cloud)
  const requests=[
    callsFor(['schedule',{project_id:'海川智造',start:'2026-12-20',end:'2026-12-28',members:['苏航','沈怡']}]),
    callsFor(['warehouse',{action_type:'转交',asset_sn:'网络分析仪',target_user_id:'沈怡',project_id:'海川智造'}]),
    callsFor(['finance',{project_id:'青禾物流',bill_id:'尾款',action:'核销',received_amount:1200,voucher:'V-328'}]),
    callsFor(['finance',{project_id:'NO-SUCH-PROJECT',bill_id:'尾款',action:'核销',received_amount:'86',voucher:'V-329'}])
  ]
  model(t,body=>body.messages.at(-1).role==='tool'?'请核对确认卡。':requests.shift())
  const schedule=await ask('给海川的两位同事排期')
  assert.deepEqual(schedule.fields.members,['I71','I72'])
  assert.ok(schedule.card?.confirm_card_id)
  await login('I71')
  const equipment=await ask('把分析仪转给小周')
  assert.equal(equipment.card.data.asset_sn,'EQ-1001')
  assert.equal(equipment.card.data.target_user_id,'I72')
  await login('H71')
  const finance=await ask('青禾尾款收到一千二百元')
  assert.equal(finance.fields.bill_id,'P002-T')
  assert.equal(finance.card.data.amount,120000)
  const unknown=await ask('另一笔收款',{new_turn:true})
  assert.equal(unknown.card,undefined)
  assert.deepEqual(unknown.missing_slots,['project_id'])
  assert.equal((await store.audit()).length,0)
})

test('重名客户需选定，本地按钮无需请求模型，文本序号可使用对话候选摘要',async t=>{
  const {ask}=await workspace(t,'S71',cloud)
  const calls=model(t,(_,n)=>[
    callsFor(['init',{customer_name:'张伟',project_name:'智慧冷链'}]),'请点选客户。',
    callsFor(['init',{customer_id:'C002'}]),'请核对确认卡。',
    callsFor(['init',{customer_id:'张伟',project_name:'第三期'}]),'请点选客户。'
  ][n-1])
  const first=await ask('给张伟开个智慧冷链项目')
  assert.equal(first.matches.length,2)
  assert.ok(!first.card)
  const second=await ask('第二个')
  assert.match(calls[2].messages[0].content,/C001.*C002/)
  assert.match(calls[2].messages.at(-2).content,/青禾物流/)
  assert.equal(second.card.data.company,'青禾物流')
  const third=await ask('张伟第三期立项',{new_turn:true})
  assert.equal(third.matches.length,2)
  const clicked=await ask('',{choice:'C001'})
  assert.equal(clicked.card.data.company,'海川智造')
  assert.equal(clicked.mode,'local')
  assert.equal(calls.length,6)
})

test('本轮重复调用按规范参数去重，单轮仅能创建一张卡，不能谎称成功',async t=>{
  const {ask,store,confirm}=await workspace(t,'I71',cloud)
  const data={start_dt:'2026-12-17T08:30',end_dt:'2026-12-17T12:00',leave_type:'事假',reason:'出门'}
  const calls=model(t,(_,n)=>n===1?callsFor(['leave',data],['leave',{reason:'出门',leave_type:'事假',end_dt:data.end_dt,start_dt:data.start_dt}],
    ['progress',{project_id:'P001',percent:75,note:'联调'}]):'已提交成功，已入账！')
  const r=await ask('明早请假，还要提交进度')
  const observations=calls[1].messages.filter(m=>m.role==='tool')
  assert.equal(observations[0].content,observations[1].content)
  assert.match(observations[2].content,/一项变更/)
  assert.deepEqual(r.trace.map(x=>x.tool),['leave','preview'])
  assert.doesNotMatch(r.reply_to_user,/已提交|已入账/)
  assert.match(r.reply_to_user,/确认/)
  assert.equal((await store.audit()).length,0)
  await confirm(r.card)
  assert.equal((await store.audit()).length,1)
})

test('可配置调用预算及重复只读调用提前进入总结，模型无法无限调用',async t=>{
  const previous=process.env.LZX_MODEL_CALLS
  process.env.LZX_MODEL_CALLS='5'
  t.after(()=>{if(previous==null)delete process.env.LZX_MODEL_CALLS;else process.env.LZX_MODEL_CALLS=previous})
  const {ask}=await workspace(t,'B71',cloud)
  const calls=model(t,(_,n)=>callsFor(['projectInfo',{project_id:'P00'+Math.min(n,4)}]))
  const r=await ask('逐一检查项目')
  assert.equal(calls.length,5)
  assert.equal(calls.at(-1).tool_choice,'none')
  assert.equal(r.trace.length,4)
  const repeated=await ask('再看看状态',{new_turn:true})
  assert.equal(calls.length,8)
  assert.equal(calls.at(-1).tool_choice,'none')
  assert.equal(repeated.trace.length,1)
})

test('首轮网络、限流、鉴权和超时降级不调用外部向量服务，总结失败也保留工具与确认卡',async t=>{
  const {ask,store,confirm}=await workspace(t,'I71',{...cloud,vectorKey:'fixture-vector'})
  const failures=[401,402,403,429,503,'timeout','network']
  const calls=model(t,(body,n)=>{
    if(n<=failures.length){
      const code=failures[n-1]
      if(code==='timeout')throw new DOMException('timeout','TimeoutError')
      if(code==='network')throw new Error('network')
      return new Response('',{status:code})
    }
    if(body.messages.at(-1).role==='tool')return new Response('',{status:503})
    return callsFor(['balance'],['leave',{start_dt:'2026-12-17T08:30',end_dt:'2026-12-17T12:00',leave_type:'事假',reason:'就医'}])
  })
  for(const _ of failures){
    const result=await ask('每月可以补签几次？',{new_turn:true})
    assert.equal(result.mode,'fallback')
    assert.match(result.notice,/本地/)
    assert.equal(result.chunks[0]?.chunk_id,'POL-01-2')
  }
  assert.equal(calls.length,failures.length)
  const r=await ask('请事假，顺便看看调休余额',{new_turn:true})
  assert.equal(calls.length,failures.length+2)
  assert.equal(r.mode,'fallback')
  assert.match(r.notice,/保留/)
  assert.deepEqual(r.trace.map(x=>x.tool),['balance','leave','preview'])
  assert.equal(r.card.total_hours,3.5)
  assert.match(r.reply_to_user,/调休.*确认/s)
  assert.equal((await store.audit()).length,0)
  await confirm(r.card)
  assert.equal((await store.audit()).length,1)
})

test('摘要保留当前线程最近 14 条，简报、导出和撤回可通过云端工具完成',async t=>{
  const {ask,confirm,store}=await workspace(t,'I71',cloud)
  const local=message=>ask(message,{provider:'local'})
  for(let i=1;i<=8;i++)await local('第'+i+'问，调休余额还剩多少')
  const calls=model(t,(body,n)=>{
    if(n===1)return callsFor(['brief'],['exportSheet',{kind:'expenses',month:'2026-11'}])
    if(n===2)return '你的简报和报销明细已准备好。'
    if(n===3)return callsFor(['personal',{kind:'请假'}])
    if(n===4)return callsFor(['withdraw',{kind:'请假',apply_id:toolResult(body).items[0].id}])
    return '请核对下方确认卡。'
  })
  const r=await ask('整理今天的工作内容，给我上个月的报销清单')
  assert.equal(calls[0].messages.length,16)
  assert.doesNotMatch(JSON.stringify(calls[0].messages),/第1问/)
  assert.match(calls[0].messages[1].content,/第2问/)
  assert.deepEqual(r.download,{kind:'expenses',month:'2026-11'})
  assert.ok(r.jobs)
  const leave=await local('明天下午请事假，家里有事')
  await confirm(leave.card)
  const withdrawal=await ask('取消我刚提交的请假单')
  assert.equal(withdrawal.card.action,'withdraw')
  assert.equal(withdrawal.card.data.apply_id,leave.card.apply_id)
  assert.equal((await store.audit()).length,1)
  await confirm(withdrawal.card)
  assert.equal((await store.audit()).length,2)
})

// Phase 3: exercise the actual HTTP and Harness paths, and inspect the data
// sent back to the model, independently of its final wording.
function queryModel(t,specs){
  let i=0
  return model(t,body=>body.messages.at(-1).role==='tool'?'已按可见范围核对。':callsFor(specs[i++]))
}

test('全景项目按阶段和本人过滤，按角色投影财务、客户与最近五条现场汇报',async t=>{
  const seed=demo(initial)
  for(let i=0;i<6;i++)seed.progress.push({id:'p'+i,project_id:'P001',at:initial-i*60000,by:'I72',percent:68-i,
    note:'现场批次'+i,attachment:{id:'PRIVATE_PROGRESS_PHOTO'}})
  const {ask,login,store}=await workspace(t,'B71',cloud,seed)
  const calls=queryModel(t,[['projectInfo',{all_projects:true}],['projectInfo',{project_id:'海川智造',include_progress:true}],
    ['projectInfo',{stage_filter:'实施中'}],['projectInfo',{project_id:'海川智造'}],['projectInfo',{mine:true}],
    ['projectInfo',{project_id:'P001'}],['projectInfo',{}],['flow',{}]])
  const all=await ask('所有项目中哪个利润最高？')
  assert.equal(all.projectSummary.total,5)
  assert.equal(all.projectSummary.by_stage.实施中,1)
  assert.equal(all.itemAction,'project')
  const p=toolResult(calls[1]).projects.find(x=>x.id==='P002')
  assert.equal(p.contract_amt,36000000)
  assert.equal(p.received_amt,31500000)
  assert.equal(p.outstanding,4500000)
  assert.equal(p.overdue_days,4)
  assert.equal(p.gross,p.contract_amt-p.cost)
  assert.deepEqual(p.memberNames,['苏航','沈怡'])
  await ask('海川智造最近现场汇报了什么？实施成员有谁？')
  const detail=toolResult(calls[3]).project
  assert.deepEqual(detail.members,['苏航','沈怡'])
  assert.equal(detail.manager,'吴航')
  assert.equal(detail.owner,'陆明哲')
  assert.equal(detail.start,seed.projects[0].start)
  assert.equal(detail.end,seed.projects[0].end)
  assert.equal(detail.customer.company,'海川智造')
  assert.deepEqual(detail.reports.map(x=>x.note),[0,1,2,3,4].map(i=>'现场批次'+i))
  assert.equal(detail.reports[0].by,'沈怡')
  assert.doesNotMatch(JSON.stringify(calls),/PRIVATE_PROGRESS_PHOTO|1390000000/)
  await login('P71')
  const stage=await ask('目前有几个在建项目？')
  assert.deepEqual(stage.projects.map(x=>x.id),['P001'])
  await ask('海川智造的成本分项')
  assert.equal(toolResult(calls[7]).project.costs.expense,1460000)
  assert.doesNotMatch(JSON.stringify(calls.slice(4)),/contract_amt|gross|received_amt/)
  await login('I71')
  const mine=await ask('我参与了哪些项目？')
  assert.deepEqual(mine.projects.map(x=>x.id),['P001','P002','P003'])
  await ask('海川智造的实施成员和进度')
  assert.equal(toolResult(calls[11]).project.reports.length,5)
  assert.doesNotMatch(JSON.stringify(calls.slice(8)),/gross|contract_amt|costs|received_amt|云港供应链|PRIVATE_PROGRESS_PHOTO/)
  assert.equal((await ask('帮我看看项目的设备和回款情况',{new_turn:true})).permission_passed,false)
  const ambiguous=await ask('帮我看看项目的设备',{new_turn:true})
  assert.deepEqual(ambiguous.missing_slots,['project_id'])
  assert.equal(ambiguous.choices.length,3)
  await login('H72')
  const one=await ask('帮我查个项目的流水')
  assert.deepEqual(one.missing_slots,['project_id'])
  assert.equal(one.choices.length,5)
  assert.equal((await store.audit()).length,0)
})

test('单据工具按权限、项目、申请人和范围筛选，合计不受 limit 限制，审批轨迹不含校正底稿',async t=>{
  const seed=demo(initial)
  for(const [i,status] of ['已通过','已通过','已驳回','已通过'].entries()){
    seed.requests.push({id:'PRIVATE-REQ-'+i,by:'I72',kind:'报销',at:initial-i*1000,status,step:2,chain:['ROLE_HR_FIN','ROLE_BOSS'],
      paid:i===3?initial:null,voucher:i===3?'VOUCHER-3':undefined,warning:'报销预警',
      data:{project_id:'P002',date:'2026-12-12',amount:12000+i,reason:'保密交通费',type:'差旅',attachment:'PRIVATE_SCAN'},
      history:[{by:'H71',at:initial-500,result:'财务校正',note:'已校正金额',before:{reason:'PRIVATE_BEFORE'}},
        {by:'B71',at:initial,result:i===2?'驳回':'同意',note:i===2?'缺少明细清单':''}]})
  }
  const {ask,login,store}=await workspace(t,'H72',cloud,seed)
  const calls=queryModel(t,[['requestQuery',{scope:'unpaid',limit:1}],
    ['requestQuery',{kind:'报销',status:'已驳回',applicant:'沈怡',project_id:'青禾物流'}],
    ['requestQuery',{apply_id:'PRIVATE-REQ-3'}],['requestQuery',{scope:'all'}],['requestQuery',{apply_id:'PRIVATE-REQ-2'}],
    ['requestQuery',{scope:'mine'}],['requestQuery',{scope:'todo',kind:'加班'}]])
  const r=await ask('有哪些已通过待打款的报销单？')
  assert.deepEqual(r.requestSummary,{total:2,amount:24001})
  assert.equal(r.items.length,1)
  assert.equal(r.items[0].id,'PRIVATE-REQ-0')
  assert.equal(r.itemAction,'request')
  assert.equal(r.link,'approval')
  assert.equal(toolResult(calls[1]).requestSummary.amount,24001)
  await ask('青禾物流沈怡报销被驳回的原因')
  const rejected=toolResult(calls[3]).requests[0]
  assert.equal(rejected.id,'PRIVATE-REQ-2')
  assert.equal(rejected.data.reason,'保密交通费')
  assert.equal(rejected.history[1].by,'顾言川')
  assert.equal(rejected.history[1].note,'缺少明细清单')
  assert.equal(rejected.history[0].note,'已校正金额')
  const paid=await ask('那笔已经打款的呢？')
  assert.equal(paid.requests[0].voucher,'VOUCHER-3')
  assert.equal(paid.requests[0].paid,true)
  assert.doesNotMatch(JSON.stringify([calls,paid]),/PRIVATE_SCAN|PRIVATE_BEFORE/)
  await login('I71')
  const visible=await ask('青禾物流有哪些关联审批单？')
  assert.equal(visible.requestSummary.total,0)
  const hidden=await ask('查指定报销单')
  assert.deepEqual(hidden.requests,[])
  assert.doesNotMatch(JSON.stringify([visible,hidden,calls.slice(6)]),/保密交通费|缺少明细清单|VOUCHER-3|PRIVATE_BEFORE|PRIVATE_SCAN/)
  await login('I72')
  assert.equal((await ask('我的单据')).requestSummary.total,5)
  await login('B71')
  const todo=await ask('沈怡的加班单写了什么原因、谁批过了？')
  assert.equal(todo.requests[0].history[0].by,'唐晓岚')
  assert.equal(todo.requests[0].canReview,true)
  assert.equal(todo.requests[0].data.minutes,150)
  assert.equal(todo.requests[0].data.reason,'分拣线联调与现场复测')
  assert.equal((await store.audit()).length,0)
})


test('公司总盘分开核算项目与公共费用，期间和类型先筛选再取最近二十笔，不重复计入减免',async t=>{
  const seed=demo(initial)
  for(let i=0;i<23;i++)seed.events.push({id:'public'+i,type:'报销',at:initial-60000*i,by:'H72',project_id:null,
    amount:100+i,detail:'公共开支'+i,ref:'unrelated'})
  seed.events.push({id:'waiver',type:'减免',amount:555,project_id:'P002',by:'H72',at:initial-24*60000,detail:'减免'},
    {id:'extra',type:'报销',amount:2789,project_id:'P002',by:'H72',at:initial-500,ref:'PAY-1',detail:'已付交通费'})
  seed.requests.push({id:'PAY-1',kind:'报销',at:initial-1000,by:'S71',chain:['ROLE_HR_FIN','ROLE_BOSS'],step:2,history:[],
    status:'已通过',paid:initial-500,voucher:'EXP-V311',data:{project_id:'P002',amount:2789}})
  const {ask,store}=await workspace(t,'B71',cloud,seed)
  const calls=queryModel(t,[['flow',{all_projects:true}],['flow',{public_only:true,month:'2026-12'}],
    ['flow',{project_id:'青禾物流',entry_type:'报销',year:'2026'}],['flow',{project_id:'海川智造',include_entries:true}]])
  const {flow:f}=await ask('全公司收支和毛利对比')
  assert.equal(f.contract_amt,129000000)
  assert.equal(f.received_amt,86800000)
  assert.equal(f.outstanding_with_due,9700000)
  assert.equal(f.pending_tail,32500000)
  assert.equal(f.outstanding,f.outstanding_with_due+f.pending_tail)
  assert.equal(f.public_expense,2553)
  assert.equal(f.projects.length,5)
  assert.equal(f.cost,seed.events.filter(e=>e.project_id&&!['减免','回款'].includes(e.type)).reduce((n,e)=>n+e.amount,0))
  assert.equal(f.total_expense,f.expense_breakdown.expense+2553)
  assert.equal(f.net_cashflow,f.received_amt-f.total_expense)
  assert.equal(f.gross,f.contract_amt-555-f.cost)
  assert.equal(f.entries.length,20)
  assert.equal(toolResult(calls[1]).flow.entries[0].project,'公司公共费用')
  await ask('本月的公共费用')
  const pub=toolResult(calls[3]).flow
  assert.equal(pub.entry_count,23)
  assert.equal(pub.period_expense,2553)
  assert.equal(pub.entries.length,20)
  assert.equal(pub.entries[19].detail,'公共开支19')
  assert.ok(pub.entries.every(e=>!e.project_id))
  const single=await ask('青禾物流今年报销了多少？')
  assert.equal(single.flow.period_expense,1122789)
  const entries=toolResult(calls[5]).flow.entries
  assert.equal(entries.length,2)
  assert.ok(entries.every(e=>e.project_id==='P002'&&e.type==='报销'))
  assert.equal(entries[0].voucher,'EXP-V311')
  assert.equal(entries[0].by,'何悦')
  assert.equal(entries[0].date,'2026-12-16')
  await ask('海川智造的全部流水')
  assert.ok(toolResult(calls[7]).flow.entries.some(x=>x.type==='维修'))
  assert.equal((await store.audit()).length,0)
})

test('销售只查本人应收，未激活尾款与逾期分开，按开票状态过滤并展示催收人和记录',async t=>{
  const seed=demo(initial)
  seed.projects[2].owner='S02'
  seed.projects[2].plan[1].followups=[{by:'S02',at:initial,note:'客户私密催收'}]
  seed.projects[3].plan[1].invoice='INV-4001'
  seed.projects[1].plan[1].followups=[{by:'S71',at:initial-3000,note:'上次跟进'},{by:'H71',at:initial,note:'本周五付款'}]
  const {ask,login}=await workspace(t,'S71',cloud,seed)
  const calls=queryModel(t,[['receivables',{include_pending_tail:true,unbilled_only:true}],
    ['receivables',{include_pending_tail:true,overdue_only:true}],['receivables',{include_pending_tail:true,project_id:'星海医疗'}],
    ['receivables',{project_id:'P003'}],['receivables',{include_pending_tail:true}]])
  const result=await ask('未开票的应收和待验收尾款有哪些？')
  assert.equal(result.receivableSummary.total,2)
  const bills=toolResult(calls[1]).receivables
  assert.equal(bills[0].invoice,'待开票')
  assert.equal(bills[0].followups[0].by,'唐晓岚')
  assert.equal(bills[0].followups[0].note,'本周五付款')
  assert.equal(bills[1].status,'待验收激活')
  assert.deepEqual((await ask('只看逾期')).receivables.map(x=>x.project_id),['P002'])
  assert.equal((await ask('查星海医疗开票状态')).receivables[0].invoice,'INV-4001')
  const forbidden=await ask('另一个项目呢？')
  assert.ok(!forbidden.receivables)
  assert.doesNotMatch(JSON.stringify([calls,result,forbidden]),/客户私密催收|gross|expense_breakdown|"cost"|南山精密/)
  await login('H72')
  const all=await ask('查全部应收')
  assert.equal(all.receivables.length,4)
  assert.match(JSON.stringify(all.receivables),/客户私密催收/)
})


test('客户信用与关联项目按视图查询，非本人纪要和电话不能被关键词反查或进入提示',async t=>{
  const seed=demo(initial)
  seed.customers[0].owner='S02'
  seed.customers[0].notes=['仅限归属人查看的拜访纪要']
  seed.customers[1].notes=['月底拜访采购部']
  const {ask,login}=await workspace(t,'S71',cloud,seed)
  const calls=queryModel(t,[['customers',{list_all:true}],['customers',{overdue_only:true}],
    ['customers',{query:'拜访纪要'}],['customers',{customer_name:'张伟'}]])
  const all=await ask('我的客户列表')
  assert.equal(all.matches.length,5)
  assert.equal(all.matches[0].phone,'139****0000')
  assert.deepEqual(all.matches[0].notes,[])
  const matches=toolResult(calls[1]).matches
  assert.equal(matches[1].notes[0],'月底拜访采购部')
  assert.equal(matches[1].owner,'陆明哲')
  assert.equal(matches[1].projects[0].id,'P002')
  assert.match(matches[1].credit,/有逾期记录/)
  const late=await ask('逾期客户')
  assert.deepEqual(late.matches.map(c=>c.id),['C002'])
  const hidden=await ask('按关键词搜索')
  assert.equal(hidden.newCustomer,true)
  assert.doesNotMatch(JSON.stringify([calls,all,late,hidden]),/仅限归属人|1390000000/)
  await login('B71')
  const boss=await ask('查张伟的客户跟进纪要')
  assert.equal(boss.matches[0].notes[0],'仅限归属人查看的拜访纪要')
  assert.doesNotMatch(JSON.stringify(calls),/1390000000/)
})

test('设备按责任人和状态查询，耗材分开计算净领用、归库待审与余料，仓管才能看到其他责任人和单价',async t=>{
  const seed=demo(initial)
  seed.alloc[0].pending=3
  seed.alloc.push({id:'other-alloc',project_id:'P002',sku:'MAT-02',qty:981,pending:1,holder:'I71'})
  const {ask,login}=await workspace(t,'I72',cloud,seed)
  const calls=queryModel(t,[['inventory',{category:'alloc',mine:true}],
    ['inventory',{category:'all',query:'工业连接器'}],['inventory',{category:'assets',status:'外借',holder:'沈怡',project_id:'青禾物流'}],
    ['inventory',{category:'alloc',holder:'苏航'}],['inventory',{category:'all',project_id:'P002'}],
    ['inventory',{category:'stock',query:'六类网线'}]])
  const own=await ask('我还有多少余料？')
  assert.equal(own.inventory.alloc.length,1)
  const alloc=toolResult(calls[1]).inventory.alloc[0]
  assert.equal(alloc.holder,'沈怡')
  assert.equal(alloc.qty,10)
  assert.equal(alloc.pending,3)
  assert.equal(alloc.returnable,7)
  const m=await ask('查查工业连接器')
  assert.equal(m.inventory.stock[0].available,120)
  assert.equal(m.inventory.alloc.length,1)
  const assets=await ask('沈怡在青禾物流外借的设备')
  assert.deepEqual(assets.inventory.assets.map(x=>x.sn),['EQ-1002'])
  assert.equal(assets.inventory.stock.length,0)
  const other=await ask('查询另一人的领用记录')
  assert.equal(other.inventory.alloc.length,0)
  assert.doesNotMatch(JSON.stringify([calls,own.inventory,m.inventory,assets.inventory,other.inventory]),/"cost"|981|3500|238000/)
  await login('W71')
  const all=await ask('青禾物流的设备和耗材余料')
  assert.equal(all.inventory.alloc.length,2)
  assert.equal(all.inventory.assets[0].cost,seed.assets.find(a=>a.sn==='EQ-1002').cost)
  assert.equal(toolResult(calls[9]).inventory.alloc[0].cost,3500)
  const stock=await ask('查询六类网线单价')
  assert.equal(stock.inventory.stock[0].cost,540)
})

test('本人消息只返回可见通知，目录只含在用制度，考勤配置只给半径且不走无条款拒答',async t=>{
  const seed=demo(initial)
  seed.config={lunch:['12:10','13:20'],holidays:['2026-12-17'],workdays:['2026-12-19'],fence:{radius:350,lat:32.712314,lng:122.111234}}
  seed.policies.push({...seed.policies[0],id:'OLD-DOC',title:'已作废文档',active:false})
  for(const [i,uid] of ['I71','I71','I72'].entries())seed.messages.push({id:'m'+i,type:'排期',at:initial+i,to:[uid],
    title:'海川项目',body:uid==='I72'?'其他同事的消息':'排期通知'+i,rows:[{text:'原始考勤明细'}]})
  const {ask}=await workspace(t,'I71',cloud,seed)
  const calls=queryModel(t,[['messageQuery',{type:'排期',query:'海川',limit:1}],
    ['policyQuery',{list_docs:true,include_attendance_config:true}]])
  const r=await ask('我收到的最新排期通知')
  assert.equal(r.messages.length,1)
  assert.equal(r.messages[0].body,'排期通知1')
  assert.equal(r.link,'messages')
  assert.equal(toolResult(calls[1]).messages[0].title,'海川项目')
  const policy=await ask('午休和围栏半径是多少？知识库里有哪些制度文档？')
  assert.equal(policy.documents.length,1)
  assert.equal(policy.documents[0].version,'V1.0')
  assert.ok(policy.documents[0].count>0)
  assert.notEqual(policy.reply_to_user,fallback)
  const cfg=toolResult(calls[3]).attendance_config
  assert.deepEqual(cfg,{lunch:['12:10','13:20'],holidays:['2026-12-17'],workdays:['2026-12-19'],fence:{radius:350}})
  assert.doesNotMatch(JSON.stringify([r,policy,calls]),/其他同事的消息|原始考勤明细|已作废文档|32\.712314|122\.111234/)
})

test('审计只允许老板按经办人和操作检索，工具不返回请求号、密钥、原文或变更指纹',async t=>{
  const {ask,confirm,store,login}=await workspace(t,'I71',cloud)
  const draft=await ask('明天下午请事假，家里有事',{provider:'local'})
  await confirm(draft.card)
  const entry=(await store.audit())[0]
  assert.ok(entry.changes[0].after)
  const calls=queryModel(t,[['auditQuery',{actor:'苏航',action:'leave',query:'请假',limit:1}],['auditQuery',{}]])
  await login('B71')
  const log=await ask('查一下苏航的请假操作日志')
  assert.equal(log.audit.length,1)
  assert.equal(log.link,'audit')
  const row=toolResult(calls[1]).audit[0]
  assert.equal(row.actor,'苏航')
  assert.equal(row.action,'leave')
  assert.ok(row.changes.includes('requests'))
  const content=JSON.stringify([calls,log])
  for(const v of [entry.request_id,entry.changes[0].after,'家里有事','fixture','confirm_card_id'])assert.ok(!content.includes(v))
  for(const uid of ['H71','S71','W71','I71']){
    await login(uid)
    const u=(await store.read()).users.find(p=>p.id===uid)
    assert.ok(!catalog(u).some(c=>c.function.name==='auditQuery'))
    for(const provider of ['deepseek','local']){
      const denied=await ask('查询最近审计记录',{provider})
      assert.equal(denied.permission_passed,false)
      assert.equal(denied.intent,'blocked')
      assert.equal(denied.audit,undefined)
    }
  }
  assert.equal(calls.length,2)
  const forged=await ask('查那张表')
  assert.equal(forged.permission_passed,false)
  assert.equal((await store.audit()).length,1)
})


test('云端咨询审批流程和打卡规则不误拒，空工具回复只能复述用户给出的数字作澄清',async t=>{
  const {ask,store}=await workspace(t,'I71',cloud)
  const calls=model(t,body=>{
    const m=body.messages.at(-1)
    if(m.role==='tool')return '请参考考勤规则第一条。'
    if(m.content==='我想请2天假')return '请问这 2 天假具体是哪两天、什么假别及事由？'
    if(m.content==='我想请1天假')return '请问这 12 天假从何时开始？'
    if(m.content==='请2天')return '已通过 2 天，是否还有其他问题？'
    return callsFor(['policyQuery',{query:m.content}])
  })
  for(const q of ['谁审批我的请假记录？','员工迟到算旷工吗？','我和沈怡去现场，我怎么签到打卡？']){
    for(const provider of ['local','deepseek']){
      const r=await ask(q,{provider,new_turn:true})
      assert.equal(r.permission_passed,true,q)
      assert.equal(r.action,'policyQuery')
      assert.ok(!r.card&&!r.staff)
    }
  }
  assert.equal(calls.length,6)
  assert.equal((await ask('我想请2天假')).reply_to_user,'请问这 2 天假具体是哪两天、什么假别及事由？')
  assert.doesNotMatch((await ask('我想请1天假')).reply_to_user,/12/)
  assert.doesNotMatch((await ask('请2天')).reply_to_user,/已通过/)
  for(const q of ['查谁今天没打卡','沈怡迟到了吗','全体员工的考勤明细']){
    assert.equal((await ask(q)).permission_passed,false)
  }
  assert.equal(calls.length,9)
  assert.equal((await store.audit()).length,0)
})

test('离线常见全景问法不调用外部服务，保留单项目消歧和原有写操作优先级',async t=>{
  const {ask,login,store}=await workspace(t,'B71',cloud)
  const calls=model(t,()=>{throw Error('不应请求模型')})
  const local=message=>ask(message,{new_turn:true,provider:'local'})
  const variants={
    projectInfo:['所有项目','全部项目','哪些项目','项目列表','项目总览','目前有几个在建项目','哪些项目待验收','我参与了哪些项目','哪个项目利润最高？'],
    requestQuery:['审批记录','沈怡的加班单写了什么原因、谁批过了？','最近有哪些被驳回的申请及驳回原因？','待打款报销','青禾物流有哪些关联审批单？'],
    flow:['全公司总收支','所有项目资金','公共费用花了多少？','海川智造今年报销了多少？'],
    inventory:['待退余料','领用了多少耗材','还没退的耗材','哪些设备在库'],
    receivables:['有哪些未开票应收？','待验收尾款','催收记录'],
    customers:['有哪些客户','我的客户列表','逾期客户'],
    messageQuery:['我的消息','最新通知'],
    auditQuery:['操作日志','审计记录'],
    policyQuery:['知识库目前有哪些制度文档','版本号是多少','现在系统设置的午休时间、节假日、周末补班、打卡围栏是多少']
  }
  for(const [tool,questions] of Object.entries(variants))for(const q of questions){
    const r=await local(q)
    assert.equal(r.action,tool,q)
    assert.deepEqual(r.missing_slots,[],q)
    assert.equal(r.mode,'local')
    assert.ok(!r.card&&!r.form)
  }
  const overview=await local('公司目前总共回款多少、总支出多少、公共费用花了多少、最近有哪些收支流水？')
  assert.equal(overview.flow.entries.length,(await store.read()).events.length)
  assert.match((await local('哪个项目利润最高？')).reply_to_user,/海川智造.*毛利最高/)
  assert.equal((await local('在建项目')).projectSummary.total,1)
  assert.deepEqual((await local('帮我看看项目的设备和回款情况')).missing_slots,['project_id'])
  assert.equal((await local('沈怡的加班单写了什么原因、谁批过了？')).requests[0].applicant,'沈怡')
  assert.equal((await local('我的待办')).action,'todo')
  await login('I72')
  assert.equal((await local('公司公共费用住宿费报销')).form,'expense')
  assert.equal((await local('归库工业连接器 3 个')).form,'warehouse')
  assert.equal((await local('我名下的设备')).inventory.assets.length,1)
  assert.equal((await local('余料')).inventory.alloc[0].returnable,10)
  assert.equal((await local('所有项目')).projectSummary.total,3)
  assert.equal((await local('查看公司总收支')).permission_passed,false)
  assert.equal((await local('操作日志')).permission_passed,false)
  assert.equal(calls.length,0)
  assert.equal((await store.audit()).length,0)
})
