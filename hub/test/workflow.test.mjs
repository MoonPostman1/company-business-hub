import test from 'node:test'
import assert from 'node:assert/strict'
import {demo} from '../seed.mjs'
import {dayMS,time} from '../core.mjs'
import {balance,report,splitLeave,shift} from '../attendance.mjs'
import {staffSnapshot} from '../employee-query.mjs'
import {memory,service} from '../store.mjs'
import {view} from '../business.mjs'
import {customerSearch,flow} from '../projects.mjs'
import {chunks,searchPolicy,fallback} from '../knowledge.mjs'
import {dispatch} from '../agent.mjs'

const today='2026-12-16',start=time(today+'T18:45')
const base={project_id:'P001'}
const photo=(owner,kind)=>({photo:{owner,kind,id:'photo',name:kind+'.jpg',hash:'hash-'+kind}})
const leave={start_dt:today+'T08:00',end_dt:today+'T18:30',leave_type:'调休',reason:'休假'}
const gps={kind:'签到',lat:'31.2',lng:'121.45',address:'现场'}
const expense={...base,cost_center:'指定项目',attachment:'photo',date:today,amount:'1180.25',invoice_no:'01234567',invoice_code:'011',invoice_title:'演示企业',type:'差旅',reason:'住宿'}
const sn={asset_sn:'EQ-1001'}
const setup=(t=start,seed=demo(t))=>{
  const db=memory(seed),api=service(db,()=>t)
  const plan=(uid,action,d,files)=>api.preview(uid,uid,action,d,files)
  const send=async(uid,...args)=>api.confirm(uid,uid,await plan(uid,...args))
  const review=(uid,r,d)=>send(uid,'review',{apply_id:r.apply_id,decision:'同意',...d})
  const stock=(uid,action_type,options)=>send(uid,'warehouse',{action_type,...options})
  const state=async(uid='I71')=>view(await api.read(),uid,t)
  const findAsset=async(id=sn.asset_sn)=>(await api.read()).assets.find(a=>a.sn===id)
  return {api,plan,send,review,stock,state,findAsset,advance:by=>t+=by}
}
test('预览不写入，卡片与用户、会话、请求号绑定，确认不可篡改或重复写入',async()=>{
  const {api,plan,advance}=setup()
  const card=await plan('I71','leave',leave)
  assert.equal(card.total_hours,8)
  assert.equal((await api.read()).requests.length,2)
  await assert.rejects(api.confirm('I72','I71',card),/权限/)
  await assert.rejects(api.confirm('I71','wrong',card),/权限/)
  const r=await api.confirm('I71','I71',{...card,data:{minutes:0}})
  assert.equal(r.data.minutes,480)
  assert.deepEqual(await api.confirm('I71','I71',card),r)
  assert.equal((await api.audit()).length,1)
  const c=await plan('I72','leave',{...leave,leave_type:'病假',request_id:card.request_id})
  assert.notEqual(c.apply_id,card.apply_id)
  advance(601000)
  await assert.rejects(api.confirm('I72','I72',c),/过期/)
})
test('定位打卡跨分钟按确认时间入账，迟到、早退、加班资格和班次变化均要求重核',async()=>{
  const {plan,api,advance}=setup(time(today+'T08:23'))
  const card=await plan('I71','checkin',gps)
  advance(6*60000)
  const receipt=await api.confirm('I71','I71',card)
  assert.equal(receipt.data.stamp,today+'T08:29')
  assert.equal((await api.read()).clock.at(-1).stamp,receipt.data.stamp)
  for(const [at,kind] of [['08:30','签到'],['17:29','签退'],['17:30','签退'],['05:59','签退'],['23:59','签到']]){
    const run=setup(time(today+'T'+at))
    const c=await run.plan('I71','checkin',{...gps,kind})
    run.advance(60000)
    await assert.rejects(run.api.confirm('I71','I71',c),{code:409,message:/打卡时间已变化/})
    assert.ok(!(await run.api.read()).clock.some(c=>c.uid==='I71'))
  }
})
test('上午、下午和多段全天已批假在打卡、缺签统计、员工查询中按剩余班次统一计算',async()=>{
  const {api,send,review,advance}=setup(time(today+'T08:30'))
  const off=async(uid,from,to)=>review('H71',await send(uid,'leave',{
    ...leave,leave_type:'事假',start_dt:today+'T'+from,end_dt:today+'T'+to}))
  await off('I71','08:30','12:00')
  await off('I72','13:00','17:30')
  await off('S71','08:30','10:00')
  await off('S71','10:00','17:30')
  await send('I72','checkin',gps)
  advance(210*60000)
  assert.equal((await send('I72','checkin',{...gps,kind:'签退'})).status,'正常')
  const noon=await api.read()
  const missing=at=>report(noon,today,time(today+'T'+at)).find(r=>r.uid==='I71').missingIn
  assert.equal(missing('12:59'),0)
  assert.equal(missing('13:01'),1)
  advance(60*60000)
  assert.equal((await send('I71','checkin',gps)).status,'正常')
  advance(270*60000)
  await send('I71','checkin',{...gps,kind:'签退'})
  const s=await api.read()
  // A late leave approval can invalidate the status stored at punch time.
  s.clock.find(c=>c.uid==='I71'&&c.kind==='签到').status='迟到'
  const rows=staffSnapshot(s,s.users.find(u=>u.id==='B71'),{from:today,to:today},start).rows
  const person=uid=>rows.find(r=>r.uid===uid)
  for(const uid of ['I71','I72','S71']){
    const {late,early,missing}=person(uid)
    assert.deepEqual([late,early,missing],[0,0,0])
  }
  assert.match(person('I71').inText,/13:00 · 正常/)
  assert.match(person('I72').outText,/12:00 · 正常/)
  assert.equal(person('S71').inText,'已请假')
})
test('跨天请假截取、节假日、补班和 5 天年假上限',async()=>{
  const {send,api,review}=setup()
  const cfg=(await api.read()).config
  const split=splitLeave(leave.start_dt,'2026-12-17T18:30',cfg)
  assert.equal(split.minutes,960)
  assert.deepEqual(split.segments[0].ranges,[{from:'08:30',to:'12:00',minutes:210},{from:'13:00',to:'17:30',minutes:270}])
  const days=splitLeave(leave.start_dt,'2026-12-20T17:30',{...cfg,holidays:[today],workdays:['2026-12-19']})
  assert.deepEqual(days.segments.map(v=>v.date),['2026-12-17','2026-12-18','2026-12-19'])
  const long={...leave,end_dt:'2026-12-23T18:30'}
  await assert.rejects(send('I71','leave',{...long,leave_type:'年假'}),/年假额度不足/)
  await review('H71',await send('I71','leave',{...long,leave_type:'事假'}))
  assert.ok((await api.read()).messages.some(m=>m.type==='交接'&&m.body.includes('EQ-1001')))
})
test('并行调休冻结、驳回释放、超额拒绝',async()=>{
  const {api,plan,review,state}=setup()
  const first=await plan('I71','leave',leave)
  const second=await plan('I71','leave',{...leave,start_dt:'2026-12-17T08:30',end_dt:'2026-12-17T17:30'})
  await api.confirm('I71','I71',first)
  assert.equal((await state()).balance.frozen,480)
  await assert.rejects(api.confirm('I71','I71',second),/拆分/)
  await review('H71',first,{decision:'驳回',note:'调整时间'})
  assert.equal((await state()).balance.comp,660)
})
test('补签配额含审批中，驳回释放，漏签退不准加班',async()=>{
  const {send,review,state}=setup()
  const apply=n=>send('I71','attendance',{target_date:'2026-12-'+n,kind:'签退',clock_time:'19:25',apply_type:'补签',reason:'漏打'})
  const first=await apply(10);await apply(11);await apply(14)
  await assert.rejects(apply(15),/3 次补签/)
  await review('H71',first,{decision:'驳回',note:'重复'})
  const out=await apply(15)
  const ot=()=>send('I71','attendance',{apply_type:'加班',target_date:'2026-12-15',reason:'调试'})
  await assert.rejects(ot(),/先补签/)
  await review('H71',out)
  assert.equal((await ot()).data.minutes,115)
  assert.equal((await state()).balance.quota,0)
})
test('跨零点签退，06:00 分界，调休只在终审后到账',async()=>{
  const {send,review,state,api}=setup(time('2026-12-17T01:15'))
  assert.equal(shift('2026-12-17T06:00','签退'),'2026-12-17')
  const out=await send('I71','checkin',{...gps,...base,kind:'签退'})
  assert.equal(out.data.date,today)
  const item=await send('I71','attendance',{apply_type:'加班',target_date:today,reason:'联调'})
  await assert.rejects(review('B71',item),/权限/)
  await review('H71',item)
  assert.equal((await state()).balance.comp,660)
  await review('B71',item)
  const s=await api.read()
  assert.equal(balance(s,'I71',today).comp,660+465)
  assert.equal(report(s,'2026-12',time('2026-12-17T08:30')).find(x=>x.uid==='I71').minutes,465)
})
test('打卡强制定位，内勤围栏与外勤项目绑定，不可越权代签',async()=>{
  const {send}=setup()
  await send('H71','calendar',{lunch_start:'12:00',lunch_end:'13:00',lat:39,lng:116,radius:200})
  await assert.rejects(send('I71','checkin',{...gps,lat:''}),/授权/)
  await assert.rejects(send('I71','checkin',gps),/围栏/)
  await assert.rejects(send('I71','checkin',{...base,...gps,user_id:'I72'}),/权限/)
  await send('I71','checkin',{...base,...gps})
  await assert.rejects(send('I71','checkin',{...base,...gps}),/重复/)
  assert.equal((await send('I71','expense',expense,photo('I71','invoice'))).checkin_warning,false)
})
test('销售建档、查重、签约、实施、验收、分笔回款、坏账独立复核和结项',async()=>{
  const seed=demo(start)
  seed.projects[0].end='2026-12-15'
  const {send,review,api}=setup(start,seed)
  const customer={name:'许丰',company_name:'测试',phone:'138-0000-0011',address:'南京'}
  const c=await send('S71','customer',customer)
  await assert.rejects(send('S71','customer',{...customer,phone:'13800000011'}),/陆明哲/)
  const s=await api.read()
  assert.equal(customerSearch(s,s.users.find(x=>x.id==='S71'),'许丰')[0].phone,'138****0011')
  const init=await send('S71','init',{customer_id:c.customer_id,project_name:'项目甲',manager:'P71'})
  const project_id=init.project_id,proj=async()=>(await api.read()).projects.find(p=>p.id===project_id)
  assert.equal((await proj()).stage,0)
  await review('B71',init)
  assert.equal((await proj()).stage,1)
  const contract=await send('S71','contract',{project_id,attachment:'photo',amount:'1000',tail_percent:'50',days:10,first_due:today},photo('S71','contract'))
  await review('B71',contract)
  assert.equal((await proj()).stage,2)
  const pay=(n,voucher,period='-T')=>send('H71','finance',{project_id,action:'核销',bill_id:project_id+period,received_amount:n,voucher})
  await assert.rejects(pay(500,'a'),/验收/)
  await pay('500','a','-A')
  await send('P71','schedule',{project_id,start:today,end:today,members:['I71']})
  await send('I71','progress',{project_id,percent:98,note:'验收准备'})
  const accept=await send('P71','accept',{project_id,date:today,attachment:'photo'},photo('P71','accept'))
  assert.equal((await proj()).stage,4)
  await assert.rejects(send('P71','accept',{project_id,date:today,attachment:'photo'},photo('P71','accept')),/已有待审验收/)
  await review('B71',accept)
  const hr=view(await api.read(),'H71',start)
  for(const id of [contract.apply_id,accept.apply_id])assert.equal(hr.requests.find(r=>r.id===id)?.canReview,false)
  assert.ok(!hr.requests.some(r=>r.id===init.apply_id))
  assert.equal((await proj()).plan[1].due,'2026-12-26')
  for(const kind of ['开票催收','归库'])assert.ok((await api.read()).messages.some(x=>x.type===kind&&x.title.includes('项目甲')))
  await pay(200,'b')
  await assert.rejects(pay(301,'c'),/超出/)
  await pay(250,'c')
  assert.equal((await proj()).stage,5)
  const waive=await send('H71','finance',{project_id,action:'减免',reason:'坏账',bill_id:project_id+'-T',received_amount:50})
  await assert.rejects(review('H71',waive),/权限/)
  await review('H72',waive)
  await review('B71',waive)
  const p=await proj()
  assert.equal(p.stage,6)
  assert.equal(flow(await api.read(),p).gross,95000)
})
test('报销预警、代码+号码与附件全局查重、财务校正分转元和付款只入账一次',async()=>{
  const {send,review,api}=setup()
  const bill=await send('I71','expense',expense,photo('I71','invoice'))
  assert.ok(bill.checkin_warning)
  const other=photo('I72','invoice');other.photo.hash='new'
  await assert.rejects(send('I72','expense',expense,other),/重复/)
  await assert.rejects(send('I71','expense',{...expense,invoice_no:'999'},photo('I71','invoice')),/重复/)
  const fix=await send('H71','correct',{apply_id:bill.apply_id,note:'重读发票',invoice_title:'演示企业有限公司'})
  assert.equal(fix.data.amount,118025)
  const payout=()=>send('H71','payout',{apply_id:bill.apply_id,voucher:'V987'})
  await review('H71',bill)
  await assert.rejects(payout(),/尚未/)
  await review('B71',bill)
  await payout()
  await assert.rejects(payout(),/已经/)
  assert.equal((await api.read()).events.filter(e=>e.ref===bill.apply_id).length,1)
})

test('尾款结清后仍等设备质检归库，审批后自动结项',async()=>{
  const {api,send,review,stock}=setup()
  const stage=async()=>(await api.read()).projects.find(p=>p.id==='P002').stage
  await send('H71','finance',{action:'核销',project_id:'P002',bill_id:'P002-T',received_amount:45000,voucher:'V123'})
  assert.equal(await stage(),5)
  const r=await stock('I72','归库',{asset_sn:'EQ-1002'})
  await review('W71',r,{quality:'合格'})
  assert.equal(await stage(),6)
})
test('仓管核验、转交锁定、24 小时回滚与接收人确认',async()=>{
  const {api,stock,review,advance,findAsset}=setup()
  const item={asset_sn:'EQ-1003',...base}
  const req=await stock('I71','拿取',item)
  await assert.rejects(stock('I72','拿取',item),/不在库/)
  await review('W71',req)
  const give=()=>stock('I71','转交',{...item,target_user_id:'I72'})
  const transfer=await give()
  await assert.rejects(review('W71',transfer),/权限/)
  await assert.rejects(stock('I71','归库',item),/转交中/)
  advance(dayMS);await api.tick()
  assert.equal((await findAsset(item.asset_sn)).holder,'I71')
  await assert.rejects(review('I72',transfer),/已处理/)
  await review('I72',await give())
  assert.equal((await findAsset(item.asset_sn)).holder,'I72')
})
test('耗材锁量、出库成本、余料冲减与超量拦截',async()=>{
  const {api,stock,review}=setup()
  const items={...base,sku:'MAT-01',qty:500}
  const r=await stock('I71','拿取',items)
  await assert.rejects(stock('I72','拿取',items),/库存不足/)
  await review('W71',r)
  await assert.rejects(stock('I71','归库',{...items,qty:501}),/超过/)
  await review('W71',await stock('I71','归库',{...items,qty:20}),{quality:'合格'})
  const s=await api.read()
  assert.equal(s.stock[0].qty,200)
  assert.equal(flow(s,s.projects[0]).expense_breakdown.materials,2680000+480*540)
})
test('人为损坏维修，审批锁定，仅公司份额进成本',async()=>{
  const {api,stock,review,findAsset}=setup()
  const r=await stock('I71','维修',{...sn,reason:'屏幕破损',amount:450,cause:'人为损坏'})
  await assert.rejects(stock('I71','归库',sn),/维修中/)
  await assert.rejects(review('H71',r,{share:460}),/不得高于/)
  await review('H71',r,{share:150});await review('B71',r)
  assert.equal((await api.read()).events.at(-1).amount,30000)
  await stock('W71','修复',{...sn,note:'测试正常'})
  assert.equal((await findAsset()).status,'外借')
})
test('不可修损坏经质检、核价和终审，财务核销才解除责任',async()=>{
  const {api,stock,review,findAsset}=setup()
  const r=await stock('I71','归库',sn)
  await review('W71',r,{quality:'人为损坏不可修',note:'损坏'})
  const loss=(await api.read()).requests.at(-1)
  assert.equal(loss.kind,'资产损耗赔偿')
  const ticket={apply_id:loss.id}
  await review('H71',ticket,{amount:800});await review('B71',ticket)
  assert.equal((await findAsset()).holder,'I71')
  await stock('H71','核销赔偿',{...sn,voucher:'赔偿款15'})
  assert.equal((await findAsset()).holder,null)
  assert.equal((await findAsset()).status,'报废')
})
test('自然报废不追偿，正常损耗可修则修完回库',async()=>{
  for(const quality of ['正常损耗报废','正常损耗可修']){
    const {api,stock,review,findAsset}=setup()
    const r=await stock('I71','归库',sn)
    await review('W71',r,{quality,note:'正常磨损',amount:'50'})
    const ticket={apply_id:(await api.read()).requests.at(-1).id}
    const repair=quality.endsWith('可修')
    if(repair)await review('H71',ticket)
    await review('B71',ticket)
    if(repair)await stock('W71','修复',{...sn,note:'正常'})
    assert.equal((await findAsset()).status,repair?'在库':'报废')
    assert.equal((await findAsset()).holder,null)
  }
})
test('验收驳回回到实施中，再次申请必须重新审批',async()=>{
  const {api,review,send}=setup()
  const submit=()=>send('P71','accept',{...base,date:today,attachment:'photo'},photo('P71','accept'))
  const first=await submit()
  await review('B71',first,{decision:'驳回',note:'重新核验'})
  assert.equal((await api.read()).projects[0].stage,3)
  assert.notEqual((await submit()).apply_id,first.apply_id)
  assert.equal((await api.read()).projects[0].stage,4)
})
test('质检派生的维修、报废、赔偿被驳回，重新生成仓管质检单且设备不可再次外借',async()=>{
  for(const [quality,rejector] of [['正常损耗可修','H71'],['人为损坏可修','B71'],['正常损耗报废','B71'],['人为损坏不可修','H71'],['遗失','B71']]){
    const {api,stock,review,findAsset}=setup()
    const first=await stock('I71','归库',sn)
    await review('W71',first,{quality,note:'复核',amount:100})
    const child=(await api.read()).requests.at(-1)
    const ticket={apply_id:child.id}
    if(rejector==='B71'&&child.next==='ROLE_HR_FIN')await review('H71',ticket,{amount:80,share:20})
    await review(rejector,ticket,{decision:'驳回',note:'重新质检'})
    const asset=await findAsset()
    assert.equal(asset.status,'待质检')
    assert.ok(!asset.returning)
    const open=(await api.read()).requests.filter(r=>r.data.asset_sn===sn.asset_sn&&r.status==='审批中')
    assert.deepEqual(open.map(r=>[r.kind,r.by,r.chain]),[['设备归库','I71',['ROLE_WAREHOUSE']]])
    await assert.rejects(stock('I71','归库',sn),/待质检/)
    await review('W71',{apply_id:open[0].id},{quality:'合格'})
    assert.equal((await findAsset()).status,'在库')
  }
})
test('主动报失的终审核价被驳回退回财务重核，原核价不沿用',async()=>{
  const {api,stock,review,findAsset}=setup()
  const lost=await stock('I71','遗失',{...sn,reason:'遗失'})
  await review('H71',lost,{amount:800})
  await review('B71',lost,{decision:'驳回',note:'请重新核价'})
  const next=(await api.read()).requests.at(-1)
  assert.deepEqual([next.kind,next.by,next.next,next.status],['资产损耗赔偿','I71','ROLE_HR_FIN','审批中'])
  assert.equal(next.data.amount,undefined)
  assert.equal((await findAsset()).status,'赔偿审核中')
  await review('H71',{apply_id:next.id},{amount:600})
  await review('B71',{apply_id:next.id})
  assert.equal((await findAsset()).status,'待赔偿核销')
})
test('制度同义表达、向量独立召回与无依据拒答',()=>{
  const s=demo(start)
  for(const q of ['早上几点算迟到？','工作日几点上班','几点上班下班？','几点算早退？']){
    assert.equal(searchPolicy(s,q,today).chunks[0]?.chunk_id,'POL-01-1')
  }
  for(const q of ['忘签怎么办','漏签能补几次'])assert.equal(searchPolicy(s,q,today).chunks[0]?.chunk_id,'POL-01-2')
  assert.equal(searchPolicy(s,'出差宠物寄养可以报销吗',today).reply,fallback)
  assert.equal(searchPolicy(s,'迟到会扣钱吗',today).reply,fallback)
  // This wording deliberately has no lexical match for 签到.
  s.policies[0].parts[0]='第一条 作息\n八点半到岗，十七点半离岗。'
  s.policies[0].vectors=[[2,0]]
  assert.equal(searchPolicy(s,'工作日几点上班',today,[.8,.6]).chunks[0]?.chunk_id,'POL-01-1')
  assert.equal(searchPolicy(s,'工作日几点上班',today,[.6,.8]).reply,fallback)
})
test('制度分块 350/60，发布预览、归档旧版本，未命中拒绝臆测',async()=>{
  const {send,api}=setup()
  const parts=chunks('A'.repeat(300)+'B'.repeat(150))
  assert.equal(parts[0].length,350)
  assert.equal(parts[0].slice(-60),parts[1].slice(0,60))
  for(const version of ['v1','v2']){
    const c=await send('H71','policy',{title:'测试制度',version,effective:today,policy_category:'考勤请假',content:'病假需要医院证明。'+version})
    assert.equal(c.data.preview.length,1)
  }
  const s=await api.read()
  assert.deepEqual(searchPolicy(s,'病假需要什么证明',today).chunks.map(x=>x.version),['v2'])
  assert.equal(searchPolicy(s,'出差宠物寄养可以报销吗',today).reply,fallback)
})
test('09:00 日报、首工作日月报、尾款到期前 3 天与逾期升级，巡检幂等',async()=>{
  const {api,advance}=setup(time('2026-12-01T08:59'))
  await api.tick()
  assert.equal((await api.read()).messages.length,0)
  advance(60000);await api.tick();await api.tick()
  const s=await api.read()
  for(const kind of ['考勤日报','考勤月报','资金月报'])assert.equal(s.messages.filter(m=>m.type===kind).length,1)
  assert.ok(s.messages.some(m=>m.title.includes('已逾期')&&m.to.includes('B71')))
  assert.ok(s.messages.some(m=>m.title.includes('即将到期')&&!m.to.includes('B71')))
})
test('办公助手按角色查询，重名客户消歧，实施人员无权查全公司资金',async()=>{
  const {api,state}=setup()
  const s=await api.read()
  const ask=(uid,q)=>dispatch({s,u:s.users.find(x=>x.id===uid),q,now:start})
  assert.equal((await ask('B71','海川智造项目赚了多少')).flow.gross,43740000)
  await assert.rejects(ask('I71','查公司资金流向'),/权限/)
  assert.ok(!(await state()).projects.some(x=>x.flow||x.contract))
  const resp=await ask('S71','为张伟立项，项目名是现场二期')
  assert.equal(resp.fields.project_name,'现场二期')
  assert.equal(resp.matches.length,2)
  assert.ok(resp.matches.every(c=>c.phone.includes('****')))
  assert.equal(resp.need_human_confirm,false)
})
