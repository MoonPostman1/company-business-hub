import test from 'node:test'
import assert from 'node:assert/strict'
import Excel from 'exceljs'
import {strFromU8,unzipSync} from 'fflate'
import {callsFor,initial,model,workspace} from './agent-fixture.mjs'
import {demo} from '../seed.mjs'

// Inspect the actual files served to the browser, including every detail page.
// An accurate chat response with an unfiltered attachment must fail this suite.
async function file(w,...qs){
  let result
  for(const q of qs)result=await w.ask(q)
  assert.ok(result.download,result.reply_to_user)
  const spec=result.download
  const res=await w.download(spec,spec.kind==='report'?'report':'export')
  assert.equal(res.status,200,JSON.stringify(spec))
  assert.match(decodeURIComponent(res.headers.get('content-disposition')), /filename(?:\*=UTF-8''|=")LZX[_-]/)
  const bytes=await res.arrayBuffer()
  if(spec.kind!=='report'||spec.format==='xlsx'){
    const book=new Excel.Workbook()
    await book.xlsx.load(bytes)
    assert.equal(book.creator,'LZX Work')
    const rows=book.worksheets[0].getSheetValues().slice(1).map(row=>row.slice(1))
    return {spec,rows,text:JSON.stringify(rows)}
  }
  const parts=Object.entries(unzipSync(new Uint8Array(bytes))).filter(([name])=>
    spec.format==='pptx'?/^ppt\/slides\/slide\d+\.xml$/.test(name):name==='word/document.xml')
  assert.ok(parts.length>0)
  assert.match(strFromU8(parts[0][1]),/LZX Work/)
  return {spec,text:parts.map(([,v])=>strFromU8(v).replace(/<[^>]+>/g,'')).join('\n')}
}
test('汇报范围 01 · 上月回款四笔，PPT 只列收入，不带本月或费用',async t=>{
  const w=await workspace(t)
  const {text,spec}=await file(w,'公司上个月回款多少？','把刚才查的内容整理成老板看的汇报')
  assert.equal(spec.format,'pptx')
  assert.equal(spec.month,'2026-11')
  assert.match(text,/回款流水共 4 笔，合计 ¥868,000.00/)
  assert.doesNotMatch(text,/耗材|报销|维修/)
  assert.equal((await w.download({...spec,month:'2026-12'})).status,409)
  await w.login('I71')
  assert.equal((await w.download(spec)).status,403)
})
test('汇报范围 02 · 在建项目 Word 排除已验收和未开工项目',async t=>{
  const w=await workspace(t)
  const {text,spec}=await file(w,'列出所有在建项目','把刚才查的结果整理成Word汇报')
  assert.equal(spec.format,'docx')
  assert.match(text,/符合条件的项目共 1 个/)
  assert.match(text,/海川智造.*68%/)
  assert.doesNotMatch(text,/青禾|星海|云港/)
})
test('汇报范围 03 · 两个项目与月份、回款三项筛选同时生效',async t=>{
  const w=await workspace(t)
  const {rows,spec}=await file(w,'查看海川智造和青禾物流上个月回款','把刚才查的内容生成Excel汇报')
  assert.deepEqual([spec.month,spec.project_ids,spec.entry_type],['2026-11','P001,P002','回款'])
  const data=rows.filter(row=>typeof row[3]==='number')
  assert.deepEqual(data.map(row=>row[3]).sort((a,b)=>a-b),[288000,315000])
  assert.ok(data.every(([date,project,type])=>date.startsWith('2026-11')&&/海川|青禾/.test(project)&&type==='回款'))
})
test('汇报范围 04 · 项目在途设备清单不混入其他项目或余料',async t=>{
  const w=await workspace(t)
  const {text,spec}=await file(w,'查海川智造项目在途设备','把刚才查的内容生成Excel汇报')
  assert.equal(spec.category,'assets')
  assert.match(text,/EQ-1001.*网络分析仪.*苏航/)
  assert.doesNotMatch(text,/EQ-1002|青禾物流|MAT-/)
})
test('汇报范围 05 · 项目进度及设备在同一份本月 PPT 中展示',async t=>{
  const w=await workspace(t)
  const {text,spec}=await file(w,'帮我生成本月海川智造项目的进度和设备汇报PPT')
  assert.equal(spec.month,'2026-12')
  assert.match(text,/68%/)
  assert.match(text,/EQ-1001/)
  assert.doesNotMatch(text,/EQ-1002|青禾物流/)
})
test('汇报范围 06 · 逾期应收 Excel 不含待激活尾款及未逾期节点',async t=>{
  const w=await workspace(t)
  const {rows,text}=await file(w,'查看逾期应收','把刚才查的内容生成Excel汇报')
  assert.deepEqual(rows.filter(row=>typeof row[2]==='number').map(row=>row[2]),[45000])
  assert.match(text,/青禾物流.*已逾期/)
  assert.doesNotMatch(text,/海川智造|192000/)
})
async function withExpenses(t){
  const s=demo(initial)
  for(const [i,[by,project_id,date,status,paid]] of [
    ['I71','P001','2026-11-15','已通过',false],['I72','P002','2026-11-20','已通过',true],
    ['S71','P001','2026-12-15','已通过',false],['I71','P001','2026-12-15','已驳回',false]
  ].entries())s.requests.push({id:'EXP-'+i,at:initial,by,status,kind:'报销',step:2,chain:['ROLE_HR_FIN','ROLE_BOSS'],
    history:[],paid:paid?initial:undefined,data:{amount:8600+100*i,project_id,date,type:'交通',reason:'外勤打车'}})
  return workspace(t,'H71',{},s)
}
test('汇报范围 07 · 按费用发生月、项目和用户指定列顺序导出',async t=>{
  const w=await withExpenses(t)
  const {rows}=await file(w,'导出上月海川智造的报销明细，只要申请人、日期、金额')
  assert.deepEqual(rows,[['申请人','日期','金额（元）'],['苏航','2026-11-15',86]])
})
test('汇报范围 08 · 部门、审批结论与付款状态均从上一轮继承',async t=>{
  const w=await withExpenses(t)
  const {rows}=await file(w,'查实施部已通过待打款报销单','把刚才的报销单导出为Excel，只要金额、日期、申请人')
  assert.deepEqual(rows,[['金额（元）','日期','申请人'],[86,'2026-11-15','苏航']])
})
test('汇报范围 09 · 双项目上月财务表净现金流按对应事件核算',async t=>{
  const w=await workspace(t)
  const {rows}=await file(w,'导出青禾和海川上月资金流向Excel')
  assert.deepEqual(rows.slice(1).map(r=>[r[0],r[2],r.at(-1)]),[['P001','2026-11',273400],['P002','2026-11',303800]])
})
test('汇报范围 10 · 模型擅自换为第三个项目时，按明确查询范围生成文件',async t=>{
  const w=await workspace(t,'B71',{deepseekKey:'fixture'})
  await w.ask('查看海川智造和青禾物流项目进度',{provider:'local'})
  model(t,(_,n)=>n===1?callsFor(['reportBuilder',{project_id:'P003',topic:'经营',format:'xlsx'}]):'已生成利润表')
  const {text,spec}=await file(w,'按照刚才查的结果整理一份PPT汇报')
  assert.deepEqual([spec.project_ids,spec.topic,spec.format],['P001,P002','项目','pptx'])
  assert.match(text,/海川智造.*青禾物流/)
  assert.doesNotMatch(text,/星海|毛利/)
})
test('汇报范围 11 · 公司公共支出排除项目费用及其他月份',async t=>{
  const s=demo(initial)
  for(const [i,amount] of [3100,4100].entries())
    s.events.push({id:'public'+i,type:'报销',amount,at:initial-i*30*86400000,detail:'办公费',by:'H71'})
  const w=await workspace(t,'B71',{},s)
  const {rows}=await file(w,'上个月公司的公共费用支出','把刚才查的内容整理成Excel汇报')
  assert.deepEqual(rows.filter(r=>typeof r[3]==='number'),[['2026-11-16','公司公共费用','报销',41]])
})
test('汇报范围 12 · 偏好产生的月份也必须继承，风险在前、金额以万元展示',async t=>{
  const w=await workspace(t)
  await w.request('/api/memory',{action:'save',confirmed:true,enabled:true,values:{period:'上月',unit:'万元',format:'Word',order:'风险优先'}})
  const result=await w.ask('帮我看看公司最近经营情况，按照我平时看汇报的习惯来。')
  assert.ok(result.suggestedReport)
  const {text,spec}=await file(w,result.suggestedReport)
  assert.deepEqual([spec.month,spec.format,spec.unit],['2026-11','docx','万元'])
  assert.match(text,/回款风险.*4\.5 万元.*期间实收 86\.8 万元.*净现金流 84\.22 万元/)
  assert.doesNotMatch(text,/累计实收/)
})
