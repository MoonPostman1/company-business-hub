import test from 'node:test'
import assert from 'node:assert/strict'
import {analyze,describe,reportIntent} from '../hub/oa/statistics.js'
import {quarterlyReport} from '../hub/travel-desk.mjs'
import {Reports,fetchReport,display} from '../hub/oa/reports.js'

const q='2026Q3'
const me={姓名:'演示',部门:'业务部',工号:'QA'}
const row=(部门,合计,预算)=>({部门,合计,预算})
const source={quarter:'2026 年第三季度',source:'财务部',unit:'元',
  rows:[row('甲',3,7),row('乙',5.01,2),row('丙',9,9),row('丁',8,3),row('戊',10,2),row('己',4,3)],
  total:{合计:39.01,预算:26,超支额:13.01}}
const data=analyze(q,source)
test('季度和单位归一，按分复算，超支前三、正差额、结余、净差额分开',()=>{
  assert.deepEqual(data.top.map(r=>r.name),['戊','丁','乙'])
  assert.deepEqual([data.overCount,data.leading,data.gross,data.offset,data.total.delta],[4,1601,1701,400,1301])
  assert.equal(display(data).total.actual,'39.01')
  assert.equal(display(data).total.delta,'+13.01')
  assert.equal(analyze(q,{...source,unit:'万元'}).total.delta,13010000)
})
test('零预算不除零，只有一项超支时不补足三项，无超支时不虚构名单',()=>{
  const a=analyze(q,{...source,rows:[row('甲',1,0),row('乙',0,0)],total:undefined})
  assert.equal(a.top.length,1)
  assert.doesNotMatch(JSON.stringify(describe(a)),/NaN|Infinity|前三/)
  const b=analyze(q,{...source,rows:[row('甲',0,1)],total:undefined})
  assert.deepEqual(b.top,[])
  assert.match(describe(b).title,/低于预算/)
})
test('季度错配、无数据、截断、单位不明、缺来源、缺金额、重复部门、合计或分类矛盾均停止',()=>{
  for(const patch of [{quarter:'2026Q4'},{rows:[]},{has_more:true},{truncated:true},{unit:'美元'},{source:''},
    {rows:[row('甲',null,1)]},{rows:[...source.rows,source.rows[0]]},{total:{预算:100}},
    {rows:[{...row('甲',4,1),超支额:5}]},{rows:[{...row('甲',4,1),城市间交通费:1,住宿费:0,市内交通费:0}]}])
    assert.throws(()=>analyze(q,{...source,total:undefined,...patch}))
})
test('按原季度处理 OA 拒绝和空数据，不查询其他时期',async()=>{
  const calls=[]
  for(const error of ['没有权限','暂无 2026Q3 的数据，目前可查询：2026Q2']){
    const connect=async()=>({identity:async()=>me,stats:async period=>{calls.push(period);return {ok:false,error}}})
    await assert.rejects(fetchReport(q,null,connect),/权限|暂无费用数据/)
  }
  const fail=async()=>({identity:async()=>({ok:false}),stats:async period=>calls.push(period)})
  await assert.rejects(fetchReport(q,null,fail),/身份/)
  assert.deepEqual(calls,[q,q])
})
test('识别中文季度、相对季度和不导出要求，不干扰报销与查单',()=>{
  for(const msg of ['分析2026年第三季度差旅费用','查2026Q3费用','2026年Q3费用分析','统计今年三季度的费用'])
    assert.deepEqual(reportIntent(msg,{},'2026-12-14'),{quarter:q,write:false})
  assert.equal(reportIntent('上季度差旅费用分析',{},'2026-01-01').quarter,'2025Q4')
  assert.equal(reportIntent('查询2026Q3费用统计，不用生成PPT').write,false)
  assert.ok(reportIntent('对比2026Q2与2026Q3的费用统计').error)
  for(const msg of ['帮我报销上海差旅费用','查询差旅审批进度','我的差旅费用是多少','确认提交','以票据重建上海报销草稿 test'])
    assert.equal(reportIntent(msg),undefined)
})
test('缺季度先询问，补充季度生成，后续查询单独复用上次选择，失败清空旧选择',async()=>{
  const calls=[],thread={},session={},user={id:'S71'}
  const reports=new Reports(undefined,async period=>{
    calls.push(period)
    return {data:period===q?data:analyze(period,{ok:false,error:'暂无数据'}),me}
  },async()=>({name:'sample.pptx',bytes:Buffer.from('test')}))
  const travel={uid:user.id,statistics:(_,intent,h)=>reports.execute(intent.quarter,intent.write,h.revision)}
  const ask=text=>quarterlyReport(text,thread,session,user,travel)
  assert.match((await ask('请生成费用汇报PPT')).reply_to_user,/年份和季度/)
  assert.deepEqual(calls,[])
  assert.ok((await ask('2026Q3')).quarterly)
  const info=await ask('分析2026Q3各部门费用')
  assert.match(info.reply_to_user,/实际 39.01 元/)
  assert.equal(info.quarterly,undefined)
  const file=await ask('导出PPT')
  assert.equal(session.tripFiles.get(file.quarterly).name,'sample.pptx')
  assert.match((await ask('分析2026Q4费用')).reply_to_user,/暂无费用数据/)
  assert.equal(thread.report,undefined)
  assert.match((await ask('生成差旅PPT')).reply_to_user,/年份和季度/)
  assert.deepEqual(calls,[q,q,q,'2026Q4'])
})
test('预览后 OA 数据变化、并发点击和文件生成错误均不会重复导出',async()=>{
  let writes=0,release
  const build=()=>new Promise(resolve=>{writes++;release=resolve})
  const service=new Reports(undefined,async()=>({data,me}),build)
  await assert.rejects(service.execute(q,true,'stale'),/更新/)
  assert.equal(writes,0)
  const first=service.execute(q,true,data.revision)
  await assert.rejects(service.execute(q,true,data.revision),/重复/)
  release({path:'verified.pptx'})
  await first
  assert.equal(writes,1)
  service.build=async()=>{throw Error('failed')}
  await assert.rejects(service.execute(q,true,data.revision))
  assert.equal(service.inflight.size,0)
})
