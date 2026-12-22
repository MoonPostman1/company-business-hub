import test from 'node:test'
import assert from 'node:assert/strict'
import {demo} from '../seed.mjs'
import {roleMatrix,view} from '../business.mjs'
import {catalog,isDraft} from '../agent-planner.mjs'
import {invokeHarness,trajectory} from '../harness/runtime.mjs'
import {callsFor,initial,model,workspace} from './agent-fixture.mjs'

test('真实 Harness 并发挂载各身份目录，25 项变更只有预览，无环境工具或确认能力',async()=>{
  const s=demo(initial),writes=new Set()
  await Promise.all(s.users.map(async u=>{
    const tools=catalog(u,view(s,u.id,initial))
    let step=0
    await invokeHarness({q:'本人查询',tools,signal:AbortSignal.timeout(15000),handle:p=>{
      if(p.type==='tool'){
        assert.equal(p.name,'balance')
        return {content:JSON.stringify({uid:u.id})}
      }
      assert.deepEqual(new Set(p.tools),new Set(tools.map(t=>t.function.name)))
      for(const name of p.tools){
        if(isDraft(name))writes.add(name)
        assert.ok(!/confirm|shell|bash|read_image|^write$|^exec$|^spawn$/.test(name))
      }
      if(++step===1)return {calls:[{id:'same_id',name:'balance',args:{}}]}
      assert.equal(JSON.parse(trajectory(p.messages).at(-1).content).uid,u.id)
      return {text:'查询完毕'}
    }})
    assert.equal(step,2)
  }))
  assert.deepEqual(writes,new Set(Object.keys(roleMatrix)))
})

test('Harness 单次预览受当前会话约束，不能自审、静默提交或跨身份确认',async t=>{
  const w=await workspace(t,'I71',{deepseekKey:'mock'})
  model(t,body=>body.messages.at(-1).role==='tool'?'请核对确认卡。':
    callsFor(['confirm'],['leave',{start_dt:'2026-12-17T09:00',end_dt:'2026-12-17T11:00',leave_type:'事假',reason:'家庭事务'}]))
  const result=await w.ask('明天上午九到十一点请事假，家庭事务')
  assert.equal(result.engine,'harness')
  assert.equal(result.card.action,'leave')
  assert.equal((await w.store.audit()).length,0)
  await w.login('I72')
  await w.confirm(result.card,403)
  assert.equal((await w.store.audit()).length,0)
})

test('主助手并行委派，子会话工具按当前身份再缩小，结果带证据返回',async t=>{
  const w=await workspace(t,'I71',{deepseekKey:'mock'})
  let start=0,simultaneous=0,active=0
  const calls=model(t,async body=>{
    const tools=body.tools.map(x=>x.function.name)
    if(tools.includes('delegate')){
      if(body.messages.at(-1).role==='tool')return '已经分别查过项目和设备。'
      return callsFor(['delegate',{specialist:'projects',task:'核对 P001 进度'}],
        ['delegate',{specialist:'inventory',task:'核对项目 P001 设备'}])
    }
    if(body.messages.at(-1).role==='tool')return '已取得工具数据。'
    if(tools.some(name=>isDraft(name)||['customers','confirm','flow','delegate'].includes(name)))throw Error('越权')
    start++
    simultaneous=Math.max(simultaneous,++active)
    await new Promise(resolve=>setTimeout(resolve,75))
    active--
    return callsFor([tools.includes('inventory')?'inventory':'projectInfo',{project_id:'P001'}])
  })
  const r=await w.ask('请分别核查海川智造现场进度与设备')
  assert.equal(r.mode,'model')
  assert.equal(start,2)
  assert.equal(simultaneous,2)
  assert.deepEqual(new Set(r.trace.map(v=>v.tool)),new Set(['delegate','projectInfo','inventory']))
  assert.equal(calls.at(-1).messages.filter(m=>m.role==='tool'&&JSON.parse(m.content).evidence.length).length,2)
  assert.equal((await w.store.audit()).length,0)
})

test('被委派的助手无法再委派、提交或绕过财务权限',async t=>{
  const w=await workspace(t,'I71',{deepseekKey:'mock'})
  model(t,body=>body.tools.some(t=>t.function.name==='delegate')?
    callsFor(['delegate',{specialist:'finance',task:'核对项目申请'}]):callsFor(['flow'],['confirm'],['leave'],['delegate']))
  assert.equal((await w.ask('核对项目申请')).permission_passed,false)
  assert.equal((await w.store.audit()).length,0)
})

test('项目和仓库查询口径一致，泛化清单不当作设备名称，未知设备仍为空',async t=>{
  const w=await workspace(t,'B71',{deepseekKey:'mock'})
  model(t,body=>body.messages.at(-1).role==='tool'?'核实完毕。':callsFor(['projectInfo',{project_id:'P001'}],
    ['inventory',{project_id:'P001',category:'assets',query:body.messages.at(-1).content}]))
  const r=await w.ask('P001 项目设备清单、设备状态、责任人')
  assert.equal(r.inventory.assets[0].sn,'EQ-1001')
  assert.match(JSON.stringify(r.project.assets),/EQ-1001/)
  const unknown=await w.ask('P001 火星机器人')
  assert.deepEqual(unknown.inventory.assets,[])
})

test('可连续调查五轮，旧消息仅保留有权限的实体索引',async t=>{
  const w=await workspace(t,'B71',{deepseekKey:'mock'})
  await w.ask('海川智造项目进度',{provider:'local'})
  for(let i=0;i<8;i++)await w.ask('我的调休余额',{provider:'local'})
  const calls=model(t,(_,i)=>i<=5?callsFor(['projectInfo',{project_id:'P00'+i}]):'已核对五个项目。')
  const r=await w.ask('对比之前说的项目和其他项目')
  assert.match(calls[0].messages[0].content,/earlierReferences.*P001/)
  assert.equal(calls.length,6)
  assert.equal(r.trace.length,5)
  assert.equal(r.mode,'model')
})

test('模型安排多个办理事项，修改后续事项不改变待确认卡，未确认不推进',async t=>{
  const w=await workspace(t,'I71',{deepseekKey:'mock'})
  const texts=['明天请假','申请加班']
  const calls=model(t,(_,n)=>n===1?callsFor(['planWork',{actions:['leave','attendance'],texts}]):n===2?
    callsFor(['leave',{leave_type:'事假',start_dt:'2026-12-17T09:00',end_dt:'2026-12-17T12:00',reason:'家庭事务'}]):'请核对。')
  const a=await w.ask('明天请假，家庭事务，另有一件事是申请加班')
  assert.deepEqual(a.plan.actions,['leave','attendance'])
  assert.equal(calls.length,3)
  const b=await w.ask('下一步改成领用设备')
  assert.deepEqual(b.plan.actions,['leave','warehouse'])
  assert.equal((await w.store.audit()).length,0)
  await w.confirm(a.card)
  assert.equal((await w.thread(a.conversation_id)).plan.ready,true)
  const c=await w.ask('取消后续步骤')
  assert.equal(c.plan,undefined)
  assert.equal((await w.store.audit()).length,1)
})

test('仅发起会话能停止 Harness 任务，停止时草稿不入账，下一次查询可用',async t=>{
  const w=await workspace(t,'I71',{deepseekKey:'mock'})
  const other=await workspace(t,'I72',{deepseekKey:'mock'})
  const operation_id=crypto.randomUUID()
  const start=Promise.withResolvers(),stop=Promise.withResolvers()
  model(t,async()=>{start.resolve();await stop.promise;return '已完成。'})
  const pending=w.ask('我还有多少调休？',{operation_id})
  await start.promise
  await other.request('/api/agent/cancel',{operation_id},404)
  await w.request('/api/agent/cancel',{operation_id})
  const a=await pending
  stop.resolve()
  assert.match(a.reply_to_user,/已停止/)
  assert.equal((await w.store.audit()).length,0)
  assert.equal((await w.ask('我的调休余额',{provider:'local'})).action,'balance')
})

import {unzipSync,strFromU8} from 'fflate'
import {fixture} from './travel-fixture.mjs'
test('同一聊天经本地或 Harness 下载实际 PPT、Word、Excel，跨身份不能复用经营报表',async t=>{
  const w=await workspace(t,'B71',{deepseekKey:'mock'})
  model(t,(body,n)=>n===1?callsFor(['flow',{all_projects:true}]):n===2?callsFor(['createReport',{format:'pptx',topic:'经营'}]):'请下载经营汇报。')
  const a=await w.ask('生成全公司经营分析 PPT')
  const b=await w.ask('给我海川智造的应收 Word',{provider:'local'})
  const c=await w.ask('生成全部项目进度 Excel',{provider:'local'})
  for(const [spec,file,label] of [[a,'ppt/slides/slide1.xml','经营收支分析'],[b,'word/document.xml','海川智造'],[c,'xl/sharedStrings.xml','青禾物流']]){
    const res=await w.download(spec.download)
    assert.equal(res.status,200,file)
    const zip=unzipSync(new Uint8Array(await res.arrayBuffer()))
    assert.ok(strFromU8(zip[file]).includes(label))
  }
  await w.login('I71')
  assert.equal((await w.download(a.download)).status,403)
  assert.equal((await w.download(c.download)).status,409)
})
test('个人季度统计和发票夹在本应用内办理，校验绑定身份，PPT 只授权当前登录',async t=>{
  const w=await fixture(t)
  w.client.stats=async()=>({quarter:'2026Q3',source:'财务部',unit:'元',rows:[{部门:'销售部',合计:50,预算:40}]})
  assert.ok((await w.ask('打开差旅发票夹')).invoiceFolder)
  const a=await w.ask('统计2026Q3差旅费用并生成PPT')
  assert.ok(a.quarterly,a.reply_to_user)
  assert.match(a.reply_to_user,/超支 10 元/)
  const file=await w.file(a.quarterly)
  assert.equal(file.status,200)
  assert.ok(unzipSync(new Uint8Array(await file.arrayBuffer()))['ppt/slides/slide1.xml'])
  const other=await w.login('I71')
  assert.equal((await other.file(a.quarterly)).status,403)
  assert.equal((await other.ask('打开差旅发票夹')).permission_passed,false)
  assert.equal(w.writes.length,0)
})

const reviewQuestion='帮我同时核对海川智造项目的实施进度、设备占用情况和回款风险，然后生成一份项目汇报 PPT。'
async function checkProjectDeck(w,result){
  assert.equal(result.action,'createReport')
  assert.equal(result.download.topic,'项目综合')
  assert.equal(result.download.project_id,'P001')
  assert.equal(result.download.format,'pptx')
  assert.match(result.reply_to_user,/实施进度.*68%.*设备占用.*EQ-1001.*苏航.*回款风险.*288,000.*192,000.*暂无逾期.*待验收/s)
  assert.doesNotMatch(result.reply_to_user,/青禾物流|45,000|应收跟进说明/)
  for(const tool of ['projectInfo','inventory','receivables','createReport'])assert.ok(result.trace.some(x=>x.tool===tool),tool)
  const res=await w.download(result.download)
  assert.equal(res.status,200)
  const zip=unzipSync(new Uint8Array(await res.arrayBuffer()))
  const slides=Object.keys(zip).filter(k=>/^ppt\/slides\/slide\d+\.xml$/.test(k)).sort().map(k=>strFromU8(zip[k]))
  assert.equal(slides.length,4)
  assert.match(slides[0],/海川智造.*项目综合汇报.*68%.*1 台.*192,000/s)
  assert.match(slides[1],/实施进度.*负载测试.*吴航/s)
  assert.match(slides[2],/设备占用.*EQ-1001.*网络分析仪.*苏航/s)
  assert.match(slides[3],/回款风险.*暂无逾期.*待验收激活.*288,000.*192,000/s)
  assert.doesNotMatch(slides.join(''),/青禾物流|EQ-1002|45,000/)
}

test('综合项目汇报｜离线汇报跨日可下载，数据变动、越权下载被拦截，逾期与待验收分开',async t=>{
  const w=await workspace(t)
  const a=await w.ask(reviewQuestion,{provider:'local'})
  assert.equal(a.mode,'local')
  w.advance(86400000)
  await w.login('B71')
  await checkProjectDeck(w,a)
  const b=await w.ask(reviewQuestion.replace('海川智造','青禾物流'),{provider:'local'})
  assert.match(b.reply_to_user,/已逾期 ¥45,000/)
  assert.doesNotMatch(b.reply_to_user,/待验收激活|暂无逾期/)
  const c=await w.ask('核对项目实施进度、设备和回款风险，生成项目汇报PPT',{provider:'local',new_turn:true})
  assert.deepEqual(c.missing_slots,['project_id'])
  assert.ok(!c.download&&c.choices.length>1)
  await checkProjectDeck(w,await w.ask('第一个',{provider:'local',conversation_id:c.conversation_id}))
  await w.store.run('B71','change','fixture',s=>{
    s.projects[0].progress=70
    return {audit:{action:'progress'},result:true}
  })
  assert.equal((await w.download(a.download)).status,409)
  await w.login('I71')
  assert.equal((await w.download(a.download)).status,403)
  assert.equal((await w.ask(reviewQuestion,{provider:'local'})).permission_passed,false)
})

test('综合项目汇报｜外借和待出库分项统计，销售看不到未授权设备，不误报零占用',async t=>{
  const seed=demo(initial)
  Object.assign(seed.assets.find(x=>x.sn==='EQ-1003'),{status:'待出库',project_id:'P001'})
  const w=await workspace(t,'B71',{},seed)
  const a=await w.ask(reviewQuestion)
  const zip=unzipSync(new Uint8Array(await (await w.download(a.download)).arrayBuffer()))
  assert.match(strFromU8(zip['ppt/slides/slide1.xml']),/外借 1 台、待出库 1 台/)
  await w.login('S71')
  const b=await w.ask(reviewQuestion)
  assert.match(b.reply_to_user,/权限内未查到关联设备/)
  assert.doesNotMatch(b.reply_to_user,/EQ-100[13]|占用 0 台/)
  const file=unzipSync(new Uint8Array(await (await w.download(b.download)).arrayBuffer()))
  assert.doesNotMatch(strFromU8(file['ppt/slides/slide3.xml']),/EQ-100[13]|示波器|分析仪/)
})

test('综合项目汇报｜Harness 选成单项或选错项目时仍按明确的用户需求核对和交付',async t=>{
  const w=await workspace(t,'B71',{deepseekKey:'mock'})
  const calls=model(t,(_,n)=>n===1?callsFor(['createReport',{project_id:'P002',topic:'应收',format:'docx'}]):'请下载青禾物流催款说明。')
  const result=await w.ask(reviewQuestion)
  assert.equal(result.mode,'model')
  assert.equal(calls.length,2)
  assert.match(calls[1].messages.at(-1).content,/项目综合/)
  await checkProjectDeck(w,result)
})

test('综合项目汇报｜AIHubMix 鉴权失败和 DeepSeek 服务异常仍可本地生成完整文件，不泄露凭据',async t=>{
  const w=await workspace(t,'B71',{aiKey:'fake-relay',deepseekKey:'fake-direct'})
  const calls=model(t,(_,n)=>new Response('private provider response',{status:n===1?401:503}))
  for(const [provider,reason] of [['aihubmix',/AIHubMix.*401.*密钥/],['deepseek',/DeepSeek.*503/]]){
    const r=await w.ask(reviewQuestion,{provider,new_turn:true})
    assert.equal(r.mode,'fallback')
    assert.match(r.notice,reason)
    assert.doesNotMatch(JSON.stringify(r),/private provider response|fake-relay|fake-direct/)
    await checkProjectDeck(w,r)
  }
  assert.equal(calls.length,2)
  assert.equal((await w.store.audit()).length,0)
})
