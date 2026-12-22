import test from 'node:test'
import assert from 'node:assert/strict'
import {unzipSync,strFromU8,zipSync,strToU8} from 'fflate'
import {initial,workspace,model,callsFor,toolResult} from './agent-fixture.mjs'
import {demo} from '../seed.mjs'
import {renderReport,reportData} from '../work-reports.mjs'
import {checkedFile} from '../result-check.mjs'
import {service} from '../store.mjs'
import {scopeFor} from '../agent-context.mjs'
import {dayMS} from '../core.mjs'

const goal='帮我把所有即将结项的项目整理一下，把存在的问题解决掉。'
const review='帮我同时核对海川智造项目的实施进度、设备占用情况和回款风险'
const report=review+'，然后生成一份项目汇报 PPT。'
const fresh={new_turn:true,provider:'local'}
const write=(w,path,fields)=>w.request(path,fields).then(card=>w.confirm(card))
const change=(w,fn)=>w.store.run('system',null,null,s=>{fn(s);return {audit:{},result:true}})
const hint=r=>r.reply_to_user
const hasCard=r=>assert.ok(r.card?.confirm_card_id,hint(r))
const read=async(w,r)=>{
  const http=await w.download(r.download)
  assert.equal(http.status,200)
  const files=unzipSync(new Uint8Array(await http.arrayBuffer()))
  return Object.entries(files).filter(([k])=>/^(ppt\/slides\/slide\d+|word\/document|xl\/sharedStrings)\.xml$/.test(k)).map(([,v])=>strFromU8(v)).join('')
}
test('目标规划先读后办。依次选择两项任务，交办、受理、核验和复查均以业务变更为准',async t=>{
  const w=await workspace(t)
  const {goalPlan:g,action,execution,card,conversation_id}=await w.ask(goal)
  assert.equal(action,'goalPlan')
  assert.equal(card,undefined)
  assert.deepEqual(g.projects.map(p=>p.id),['P002','P003'])
  assert.ok(g.projects.every(p=>p.checks.length===6))
  assert.equal(g.blockers,3)
  assert.ok(execution.checks.length===8&&execution.checks.every(v=>v.ok))
  assert.deepEqual(g.proposals.map(p=>p.criterion),['催收跟进','设备归库','催收跟进'])
  const clarify=await w.ask('按计划交办两项')
  assert.match(hint(clarify),/序号/)
  assert.ok(!clarify.card)
  const partial=await w.ask('第1、2项')
  assert.deepEqual(partial.missing_slots,['due'])
  const prepared=await w.ask('这周五之前完成')
  hasCard(prepared)
  const [sale,asset]=prepared.card.data.assignments
  assert.deepEqual([sale.bill_id,sale.assignee,asset.asset_sn,asset.assignee,sale.due,asset.due],['P002-T','S71','EQ-1002','I72','2026-12-18','2026-12-18'])
  assert.equal((await w.store.read()).tasks.length,0)
  await w.confirm(prepared.card)
  const tracked=await w.ask('重新核查结项计划')
  assert.equal(tracked.goalPlan.openTasks,2)
  assert.deepEqual(tracked.goalPlan.proposals.map(x=>x.project_id),['P003'])
  await w.login('S71')
  await write(w,'/api/task/update',{operation:'接收',task_id:sale.task_id})
  await write(w,'/api/finance/project-flow',{action:'催收',project_id:'P002',bill_id:'P002-T',note:'已电话联系，等待汇款'})
  await write(w,'/api/task/update',{operation:'提交核验',task_id:sale.task_id,note:'已联系客户'})
  await w.login('B71')
  await write(w,'/api/task/verify',{operation:'核验通过',task_id:sale.task_id})
  const pending=await w.ask('问题都解决了吗',{conversation_id})
  assert.equal(pending.goalPlan.blockers,3)
  assert.equal(pending.goalPlan.openTasks,1)
  assert.match(pending.reply_to_user,/45,000/)
  assert.equal(pending.goalPlan.proposals.some(p=>p.bill_id==='P002-T'),false)
  assert.equal(pending.goalPlan.projects[0].tasks.find(v=>v.id===sale.task_id).status,'已完成')
  await w.login('I72')
  await write(w,'/api/task/update',{operation:'接收',task_id:asset.task_id})
  const {apply_id}=await write(w,'/api/warehouse/action',{asset_sn:'EQ-1002',action_type:'归库'})
  await w.login('W71')
  await write(w,'/api/approval',{apply_id,decision:'同意',quality:'合格'})
  await w.login('H71')
  for(const [id,amount] of [['P002',45000],['P003',52000]])await write(w,'/api/finance/project-flow',
    {action:'核销',project_id:id,bill_id:id+'-T',received_amount:amount,voucher:'demo-'+id})
  await service(w.store,()=>initial).tick()
  await w.login('B71')
  const resolved=await w.ask('跟踪这个计划',{conversation_id})
  assert.equal(resolved.goalPlan.closed,2)
  assert.equal(resolved.goalPlan.blockers,0)
  assert.equal(resolved.goalPlan.openTasks,1)
  assert.equal(resolved.goalPlan.proposals.length,0)
  assert.ok(!(await w.ask('按计划交办，明天截止')).card)
  const track=(await w.request('/api/state')).agenda.find(a=>a.kind==='跟踪中')
  assert.equal(track?.thread_id,conversation_id)
  assert.match(track.detail,/0 个项目待结项，1 项交办待完成/)
  await w.login('I72')
  assert.ok(!(await w.request('/api/state')).agenda.some(a=>a.kind==='跟踪中'))
  await w.request('/api/agent',{resume_task:conversation_id,message:'继续选中的任务'},404)
  await write(w,'/api/task/update',{operation:'提交核验',task_id:asset.task_id,note:'设备归库已完成'})
  await w.login('B71')
  const resumed=await w.ask('继续选中的任务',{resume_task:conversation_id})
  assert.equal(resumed.goalPlan?.closed,2,hint(resumed))
  assert.equal(resumed.goalPlan.openTasks,1)
  assert.ok(!resumed.card)
  await write(w,'/api/task/verify',{operation:'核验通过',task_id:asset.task_id})
  assert.equal((await w.request('/api/state')).agenda.some(a=>a.kind==='跟踪中'),false)
})
test('规划范围包括待验收与实施 100%，不把未到期尾款、被终止或已结项目当作可催收任务',async t=>{
  const s=demo(initial)
  s.projects[0].progress=100
  s.projects[1].stage=7
  s.projects[2].stage=6
  s.projects[3].stage=4
  const w=await workspace(t,'B71',{},s)
  const {goalPlan:g}=await w.ask(goal)
  assert.deepEqual(g.projects.map(p=>p.id),['P001','P004'])
  assert.ok(!g.proposals.some(p=>p.bill_id))
  assert.equal(g.proposals.filter(p=>p.assignee==='P71').length,2)
  const disambiguate=await w.ask('请给我做个结项计划',fresh)
  assert.deepEqual(disambiguate.missing_slots,['project_id'])
  const r=await w.ask('第一个')
  assert.deepEqual(r.goalPlan.projects.map(p=>p.id),['P001'])
  assert.ok(!r.card)
})
test('计划只向有权人员建议交办，权限内建议不暴露他人费用与合同额，组织或目标变化须再选择',async t=>{
  const seed=demo(initial)
  seed.requests.push({id:'hidden',at:initial,by:'S71',kind:'报销',status:'已通过',step:2,chain:['ROLE_HR_FIN','ROLE_BOSS'],
    history:[],data:{amount:98765543,reason:'机密费用',project_id:'P002'}})
  const w=await workspace(t,'I71',{},seed)
  const r=await w.ask(goal)
  assert.deepEqual(r.goalPlan.proposals,[])
  assert.doesNotMatch(JSON.stringify(r),/98765543|机密费用|45,000|EQ-1002|P002-T/)
  assert.equal((await w.ask('按计划交办，今天完成')).permission_passed,false)
  await w.login('P71')
  const manager=await w.ask(goal)
  assert.equal(manager.goalPlan.proposals.length,1)
  assert.equal(manager.goalPlan.proposals[0].assignee,'I72')
  assert.doesNotMatch(JSON.stringify(manager),/98765543|机密费用|45,000|P002-T/)
  assert.match(manager.reply_to_user,/1 笔项目关联单据/)
  assert.equal(manager.goalPlan.projects[0].requests.length,0)
  await w.login('B71')
  const owner=await w.ask(goal)
  assert.deepEqual(owner.goalPlan.projects[0].requests,[{id:'hidden',kind:'报销',stage:'待财务打款'}])
  assert.ok(!(await w.ask('按计划交办第一项给小明，明天截止')).card)
  await change(w,s=>{s.assets[1].status='待质检'})
  const stale=await w.ask('按计划交办第2项，明天截止')
  assert.ok(stale.goalPlan&&!stale.card)
  assert.match(stale.notice,/变化/)
  assert.equal((await w.store.read()).tasks.length,0)
  const wrong=await w.ask('按计划交办第2项给苏航，明天截止')
  assert.ok(!wrong.card)
  const valid=await w.ask('按计划只交办南山精密，周五完成')
  hasCard(valid)
  assert.deepEqual(valid.card.data.assignments.map(a=>a.project_id),['P003'])
})
test('云端给错范围、谎称提交或漏查，目标检查仍返回真实范围，不会擅自交办',async t=>{
  const w=await workspace(t,'B71',{deepseekKey:'fixture'})
  const requests=model(t,(body,n)=>{
    if(n===1){
      assert.ok(body.tools.some(v=>v.function.name==='goalPlan'))
      assert.ok(!body.tools.some(v=>v.function.name==='taskCreate'))
      return callsFor(['goalPlan',{project_id:'P001'}])
    }
    if(n===2){
      assert.equal(toolResult(body).goalPlan.blockers,3)
      return '已成功交办，没有问题。'
    }
    if(n===3)return callsFor(['taskCreate',{assignee:'I71',title:'错办任务',due:'2027-01-01'}])
    if(n===4)return '已提交成功。'
    if(n===5)return callsFor(['projectInfo',{project_id:'P004'}])
    return '只需要看项目进度。'
  })
  const result=await w.ask(goal)
  assert.ok(result.goalPlan&&!result.card)
  assert.doesNotMatch(result.reply_to_user,/已成功交办|没有问题|海川智造/)
  const plan=await w.ask('按计划交办第1项，周五前完成')
  hasCard(plan)
  assert.deepEqual(plan.card.data.assignments.map(x=>[x.assignee,x.bill_id,x.due]),[['S71','P002-T','2026-12-18']])
  assert.doesNotMatch(plan.reply_to_user,/已提交成功/)
  assert.equal((await w.store.read()).tasks.length,0)
  const reportResult=await w.ask(report,{new_turn:true})
  assert.equal(reportResult.execution.checks.length,8)
  assert.ok(reportResult.execution.checks.every(c=>c.ok))
  assert.match(reportResult.reply_to_user,/68%.*EQ-1001.*192,000/s)
  assert.equal(requests.length,6)
})

test('综合汇报逐项核对进度、设备、应收及成品，三种文件均可下载，销售与实施沿用可见边界',async t=>{
  const w=await workspace(t)
  const info=await w.ask(review,fresh)
  assert.equal(info.card,undefined)
  assert.match(info.reply_to_user,/68%.*EQ-1001.*192,000/s)
  for(const [fmt,label] of [['pptx','PPT'],['docx','Word'],['xlsx','Excel']]){
    const r=await w.ask(report.replace('PPT',label),fresh)
    assert.equal(r.download?.format,fmt,hint(r))
    assert.equal(r.execution.checks.length,8)
    assert.ok(r.execution.checks.every(v=>v.ok))
    assert.equal(r.execution.attempts,1)
    assert.equal(r.card,undefined)
    const content=await read(w,r)
    for(const word of ['实施进度','设备占用','回款风险','EQ-1001','68%','192,000.00','288,000.00'])assert.ok(content.includes(word),word)
  }
  const paper=await w.ask(report+'以万元为单位，风险在前。',fresh)
  assert.equal(paper.download.unit,'万元')
  assert.equal(paper.download.risk_first,true)
  assert.match(await read(w,paper),/19\.2\s*万元/)
  await w.login('S71')
  const own=await w.ask(report,fresh)
  assert.ok(own.execution.checks.every(v=>v.ok))
  const sales=await read(w,own)
  assert.doesNotMatch(sales,/毛利|合同成本|14,600|1390000000/)
  await w.login('I71')
  const blocked=await w.ask(report,fresh)
  assert.ok(!blocked.download&&!blocked.card)
  assert.doesNotMatch(JSON.stringify(blocked),/192,000|288,000|19200000/)
  assert.equal((await w.download(own.download)).status,403)
})
const rewriteSlide=async(table,format,n,fn)=>{
  const files=unzipSync(new Uint8Array(await renderReport(table,format)))
  const id='ppt/slides/slide'+n+'.xml'
  if(fn)files[id]=strToU8(fn(strFromU8(files[id])))
  else delete files[id]
  return Buffer.from(zipSync(files))
}
test('成品缺页自动重做一次，同一会话下载的就是检查过的文件，范围或数据变化后重新核验',async t=>{
  let count=0
  const w=await workspace(t,'B71',{renderFile:(table,format)=>++count===1?rewriteSlide(table,format,3):renderReport(table,format)})
  const first=await w.ask(report+'按万元显示，风险在前。',fresh)
  assert.equal(first.execution.attempts,2)
  assert.ok(first.execution.checks.every(v=>v.ok))
  assert.match(await read(w,first),/EQ-1001/)
  assert.equal(count,2)
  await change(w,s=>{s.projects[0].progress=73})
  assert.equal((await w.download(first.download)).status,409)
  const again={message:'按原范围重新核对并生成汇报',rebuild_report:first.download.rev}
  await w.request('/api/agent',{...again,new_turn:true},404)
  const current=await w.request('/api/agent',{...again,conversation_id:first.conversation_id})
  assert.notEqual(current.download?.rev,first.download.rev)
  assert.deepEqual({...current.download,rev:null},{...first.download,rev:null})
  assert.match(await read(w,current),/73%/)
  assert.equal(count,3)
  await w.login('H71')
  await w.request('/api/agent',{...again,conversation_id:first.conversation_id},404)
  assert.equal((await w.download(current.download)).status,409)
})
test('连续生成失败会明确停止下载，跨登录只重做选中范围的只读汇报，不能看其他账号的恢复入口',async t=>{
  let count=0
  const w=await workspace(t,'B71',{renderFile:async(table,format)=>{
    count++
    if(count===1)throw new Error('fixture-private-renderer-error')
    if(count===2)return rewriteSlide(table,format,3,xml=>xml.replaceAll('EQ-1001','EQ-9999'))
    return renderReport(table,format)
  }})
  const first=await w.ask(report,fresh)
  assert.equal(first.retryable,true)
  assert.equal(first.execution.attempts,2)
  assert.ok(first.execution.checks.some(c=>!c.ok&&c.label.includes('设备')))
  assert.ok(first.trace.some(c=>c.status==='需重试'))
  assert.equal(first.download,undefined)
  assert.match(hint(first),/68%.*暂停下载/s)
  assert.doesNotMatch(JSON.stringify(await w.thread(first.conversation_id)),/fixture-private|EQ-9999|retryReport/)
  const data={message:'继续选中的任务',resume_task:first.conversation_id}
  await w.login('H71')
  await w.request('/api/agent',data,404)
  await w.login('B71')
  await change(w,s=>{s.projects[0].progress=77})
  const before=await w.store.read()
  const next=await w.request('/api/agent',data)
  assert.equal(next.download?.project_id,'P001',hint(next))
  assert.equal(next.execution.attempts,1)
  assert.equal(count,3)
  assert.match(await read(w,next),/77%/)
  assert.deepEqual(await w.store.read(),before)
})
test('错误金额与缺失查询记录会阻断下载，尤其不能拿封面上的正确金额掩盖明细错误',async()=>{
  const s=demo(initial),ctx={s,u:s.users.find(u=>u.id==='B71'),now:initial}
  ctx.scope=scopeFor(ctx)
  const data=reportData({topic:'项目综合',format:'pptx',project_id:'P001'},ctx)
  let renders=0
  const broken=await checkedFile(data,ctx,(table,format)=>{
    renders++
    return rewriteSlide(table,format,4,xml=>xml.replace(/(待收合计[\s\S]*?)192,000.00/,'$1'+'119,000.00'))
  })
  assert.equal(renders,2)
  assert.ok(!broken.bytes)
  assert.ok(broken.execution.checks.some(c=>c.label.startsWith('金额')&&!c.ok))
  const multi=reportData({topic:'项目综合',format:'pptx',project_ids:['P001','P002']},ctx)
  assert.ok((await checkedFile(multi,ctx)).bytes)
  multi.observed[1].balances[0].value++
  const missing=await checkedFile(multi,ctx,()=>{renders++})
  assert.equal(missing.bytes,undefined)
  assert.equal(missing.execution.attempts,0)
  assert.ok(missing.execution.checks.some(c=>c.label==='查询回款风险'&&!c.ok))
  assert.equal(renders,2)
})

test('风险排序后每段摘要保留项目名，调换两项目的设备明细或丢失查询记录会停止交付',async()=>{
  const s=demo(initial),ctx={s,u:s.users.find(u=>u.id==='B71'),now:initial}
  ctx.scope=scopeFor(ctx)
  const spec={topic:'项目综合',project_ids:['P001','P002'],risk_first:true}
  for(const format of ['docx','xlsx','pptx']){
    const data=reportData({...spec,format},ctx)
    const titles=ctx.scope.projects.filter(p=>spec.project_ids.includes(p.id)).map(p=>p.name+' · ')
    assert.ok(data.table.lines.every(line=>titles.some(t=>line.startsWith(t))))
    assert.ok(data.table.lines.slice(0,2).every(line=>line.includes(' · 回款风险')))
    assert.ok((await checkedFile(data,ctx)).bytes)
    const swapped=await checkedFile(data,ctx,(table,fmt)=>{
      const [a,b]=table.rows.filter(row=>row[1]==='设备占用')
      if(!a||!b||a[0]===b[0])return renderReport(table,fmt)
      const tmp=a[0]
      a[0]=b[0]
      b[0]=tmp
      return renderReport(table,fmt)
    })
    assert.equal(swapped.bytes,undefined)
    assert.ok(swapped.execution.checks.some(c=>c.label.includes('包含设备占用')&&!c.ok))
    delete data.observed[0].assets
    delete data.observed[1].balances
    const failed=await checkedFile(data,ctx)
    assert.equal(failed.execution.attempts,0)
    assert.equal(failed.bytes,undefined)
    assert.deepEqual(failed.execution.checks.slice(0,3).map(v=>v.ok),[true,false,false])
  }
})

test('先核查后导出沿用范围和期间并重新读账，全部可见项目不会缩成一张应收表',async t=>{
  const w=await workspace(t)
  const first=await w.ask('上周'+review,fresh)
  assert.equal(first.execution.checks.length,3)
  await change(w,s=>{s.projects[0].progress=79})
  const r=await w.ask('整理成 PPT')
  assert.equal(r.download.topic,'项目综合')
  assert.equal(r.download.project_id,'P001')
  assert.equal(r.download.from,'2026-12-07')
  assert.equal(r.download.to,'2026-12-13')
  assert.equal(r.execution.checks.length,8)
  const bytes=await read(w,r)
  assert.match(bytes,/79%/)
  assert.doesNotMatch(bytes,/3 号线联调/)
  const word=await w.ask('把刚才的内容做成Word')
  assert.equal(word.download.format,'docx')
  assert.match(await read(w,word),/EQ-1001/)
  const all=await w.ask('把所有项目进度、设备占用、回款风险都整理成一份PPT',fresh)
  assert.equal(all.download.topic,'项目综合')
  assert.equal(all.download.project_ids.split(',').length,5)
  assert.equal(all.execution.checks.length,8)
  assert.match(await read(w,all),/云港供应链/)
  assert.ok(!(await w.ask('不要生成PPT')).download)
  await change(w,s=>{s.projects[1].owner='S02'})
  await w.login('S71')
  const own=await w.ask('把所有项目进度、设备占用、回款风险做成一份Word',fresh)
  assert.equal(own.download.project_ids.split(',').length,4)
  assert.doesNotMatch(await read(w,own),/青禾物流|45,000\.00/)
})
test('结项计划可按原范围导出。实施人员文件只有授权明细，读取报告不会产生交办记录',async t=>{
  const w=await workspace(t)
  const boss=await w.ask('把所有待结项项目整理出来，生成一份 PPT',fresh)
  assert.equal(boss.download.topic,'结项')
  assert.equal(boss.download.project_ids,'P002,P003')
  assert.equal(boss.execution.checks.length,10)
  const deck=await read(w,boss)
  for(const value of ['青禾物流','南山精密','45,000','建议交办','设备归还','EQ-1002'])assert.ok(deck.includes(value),value)
  assert.doesNotMatch(deck,/海川智造/)
  const next=await w.ask('换成 Excel')
  assert.equal(next.download.format,'xlsx')
  assert.equal(next.download.project_ids,boss.download.project_ids)
  assert.match(await read(w,next),/45,000/)
  await w.login('I71')
  assert.equal((await w.download(boss.download)).status,409)
  const safe=await w.ask('将所有即将结项的项目做一份结项计划Word',fresh)
  assert.ok(safe.download,hint(safe))
  assert.doesNotMatch(await read(w,safe),/45,000|设备原值|EQ-1002|毛利|审批事由|1390000000/)
  assert.equal((await w.store.read()).tasks.length,0)
})
