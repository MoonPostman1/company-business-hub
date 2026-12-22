import test from 'node:test'
import assert from 'node:assert/strict'
import {prepare,shanghaiPolicy,compatible} from '../hub/oa/expense.js'

import {schema} from './form.mjs'
import {classroomIssuer,companyName,policyNumber,reference} from '../hub/oa/issuer.js'
const title='LZX科技有限公司'
const source={title:'差旅费用标准与出差申请规定',number:'LZX财〔2025〕20 号',clause:'第四条'}
const document=source.title+' 文号：'+source.number+' 状态：现行 生效日期：2025-10-01 一线城市：上海。第四条 住宿标准（现行） P6–P7：一线城市每晚 600 元'
const policy=shanghaiPolicy([document],[source],'P6')
const trip={application_no:'TR-test',form_code:'TRIP',status:'已通过',reimbursed:false,destination:'上海',dates:'2026-12-08 至 2026-12-10'}
const original={destination:'上海',start_date:'2026-12-08',end_date:'2026-12-10',lodging_per_night:600,nights:2}
const facts={employee:{工号:'sample',职级:'P6'},rows:[trip],asOf:'2026-12-14',policy,schema,turn:'t1',
  details:new Map([[trip.application_no,{...trip,reimbursed:null,data:original}]])}
const hotel={type:'住宿',amount:1180,nights:2}
const start=()=>prepare({...facts,message:'报上周上海出差，住宿两晚共1,180元。'},{items:[hotel],last_week:true})
const line=(type,amount,invoice_no,date='2026-12-08')=>({type,amount,invoice_no,date,invoice_title:title})
function full(rows,extra={}){
  const message=rows.map(r=>[r.type,r.date,r.amount+'元',r.invoice_no,r.invoice_title,r.nights+'晚'].join(' ')).join('，')
  return prepare({...facts,message,...extra},{items:rows})
}
test('A02 保留实付和晚数，只问日期、票号和抬头，不套用原预算',()=>{
  const a=start()
  assert.equal(a.state,'needs_input')
  assert.equal(a.result.total,1180)
  assert.equal(a.result.version,1)
  assert.deepEqual(a.missing,['第1笔住宿缺费用日期、发票号或行程单号、发票抬头'])
  assert.deepEqual(a.draft.items,[hotel])
  assert.equal(a.receipt,null)
})
test('候选不唯一时让员工选，详情不符、他人单号或未通过均停止',()=>{
  const run=(extra,req={})=>prepare({...facts,message:'报销',...extra},{items:[],...req})
  const choices=run({rows:[trip,{...trip,application_no:'other'}]})
  assert.equal(choices.choices.length,2)
  assert.equal(choices.draft,null)
  for(const extra of [{rows:[]},{rows:[{...trip,status:'审批中'}]},{details:new Map()},{rows:[{...trip,dates:'2026-12-01 至 2026-12-03'}]}])
    assert.equal(run(extra).state,'blocked')
  assert.equal(run({},{trip_no:'another'}).state,'blocked')
  assert.equal(run({asOf:'2026-12-22'},{last_week:true}).state,'blocked')
})
test('列表状态、关联报销、截止日都必须核实',()=>{
  const run=(extra)=>prepare({...facts,message:'报销',...extra},{items:[]})
  for(const reimbursed of [true,undefined,null])assert.equal(run({rows:[{...trip,reimbursed}]}).state,'blocked')
  for(const status of ['审批中','已通过']){
    const rows=[trip,{form_code:'TRAVEL_EXPENSE',trip_no:trip.application_no,status}]
    assert.equal(run({rows}).violations[0].rule,'R-TRV-06')
  }
  assert.equal(run({asOf:'2027-01-09'}).state,'needs_input')
  for(const asOf of ['2027-01-10','2026-12-09'])assert.equal(run({asOf}).violations[0].rule,'R-TRV-04')
})
test('没有实时表单或表单增加必填项、规则变化都不产出可核对稿',()=>{
  assert.ok(compatible(schema))
  for(const value of [null,{...schema,rules:[]},{...schema,item_fields:[]},{...schema,fields:[...schema.fields,{key:'extra',required:true}]}]){
    assert.ok(!compatible(value))
    assert.equal(full([hotel],{schema:value}).draft,null)
  }
})
test('制度必须来自现行、适用职级和业务日期的已核验原文',()=>{
  assert.equal(policy.rate,600)
  assert.ok(!shanghaiPolicy([document],[],'P6'))
  assert.ok(!shanghaiPolicy([document.replace('现行','废止')],[source],'P6'))
  assert.ok(!shanghaiPolicy([document],[source],'P8'))
  for(const p of [null,{...policy,effective:'2027-01-01'}])
    assert.equal(full([line('市内交通',10,'X')],{policy:p}).state,'blocked')
})
test('补齐五张票后单行修改，版本递增，票号不出现在主助手的核对结果',()=>{
  const a=start()
  const items=[{line:1,date:'2026-12-08',invoice_no:'H001',invoice_title:title},
    line('城市间交通',670,'E001'),line('城市间交通',670,'E002','2026-12-10'),
    line('市内交通',86,'T001'),line('市内交通',114,'T002','2026-12-09')]
  const message='住宿12月8日H001，高铁12月8日和12月10日各670元E001和E002，12月8日打车86元T001，12月9日打车114元T002，抬头都是'+title
  const b=prepare({...facts,message,turn:'t2'},{items},a.draft)
  assert.equal(b.state,'ready')
  assert.equal(b.result.total,2720)
  assert.equal(b.result.version,2)
  const edit=(prior,employee=facts.employee)=>prepare({...facts,message:'第二天打车改成124元',turn:'t3',employee},{items:[{line:5,amount:124}]},prior)
  const c=edit(b.draft)
  assert.equal(c.result.total,2730)
  assert.deepEqual(c.result.summary,{住宿:1180,城市间交通:1340,市内交通:210})
  assert.deepEqual(c.draft.items.slice(0,4),b.draft.items.slice(0,4))
  assert.equal(c.draft.sources[0].amount,'t1')
  assert.equal(c.draft.sources[0].invoice_no,'t2')
  assert.equal(c.draft.sources[4].amount,'t3')
  assert.equal(c.result.version,3)
  assert.equal(edit(c.draft).state,'blocked')
  assert.equal(prepare({...facts,message:'仍然是124元',turn:'t4'},{items:[{line:5,amount:124}]},c.draft).result.version,3)
  assert.equal(edit(c.draft,{工号:'other',职级:'P6'}).draft,null)
  assert.equal(c.receipt,null)
  assert.doesNotMatch(JSON.stringify(c.result),/T002|E001|H001/)
})
test('A04 超标不降额；只有事前审批且不超过原审批单价才可核对',()=>{
  const rows=[{...line('住宿',1800,'H001'),nights:2}]
  const a=full(rows)
  assert.equal(a.violations[0].rule,'R-TRV-02')
  assert.equal(a.state,'blocked')
  assert.equal(a.result.total,1800)
  assert.match(a.violations[0].detail,/900/)
  const override=rate=>full(rows,{details:new Map([[trip.application_no,{...trip,data:{...original,lodging_per_night:rate,over_standard_reason:'会展'}}]])})
  assert.equal(override(899).state,'blocked')
  assert.equal(override(900).result.over_standard_approval_no,trip.application_no)
})
test('逐日累计至分，阻断重复票号、错误抬头、非法金额和单张超额',()=>{
  const rides=n=>full([line('市内交通',80.1,'A'),line('市内交通',n,'B')])
  assert.equal(rides(69.9).result.total,150)
  assert.equal(rides(69.91).violations[0].rule,'R-TRV-03')
  const x=full([line('城市间交通',50001,'X'),{...line('住宿',500,'X'),invoice_title:'错误',nights:1}])
  assert.deepEqual(new Set(x.violations.map(v=>v.rule)),new Set(['R-GEN-02','R-TRV-05','R-GEN-01']))
  for(const amount of [0,-1,1.005])assert.notEqual(full([line('市内交通',amount,'Z')]).state,'ready')
})
test('不能从预算或表单示例补填票据信息',()=>{
  for(const row of [{...hotel,amount:1200},{...hotel,invoice_no:'EXAMPLE'},{...hotel,date:'2026-12-08'}]){
    const r=prepare({...facts,message:'住宿两晚1180元'},{items:[row]})
    assert.equal(r.draft,null)
  }
})
test('子助手擅选原单无效，只有本人明确指定单号才收窄候选',()=>{
  const application_no='TR-20261204-123'
  const rows=[trip,{...trip,application_no}]
  const details=new Map([[application_no,{...trip,application_no,data:original}]])
  const request={trip_no:application_no,items:[hotel]}
  const run=message=>prepare({...facts,rows,details,message},request)
  assert.equal(run('住宿两晚1180元').choices.length,2)
  assert.equal(run('选择'+application_no+'，住宿两晚1180元').draft.trip_no,application_no)
})
test('不能把日期、晚数或票号提取为实付，票号不得截断',()=>{
  const run=item=>prepare({...facts,message:'住宿12月8日，2晚，票号123456，实付1180元'},{items:[item]})
  for(const amount of [8,12,2,123456])assert.equal(run({...hotel,amount}).draft,null)
  assert.equal(run({...hotel,invoice_no:'123'}).draft,null)
  assert.equal(run({...hotel,invoice_no:'123456'}).draft.items[0].invoice_no,'123456')
})
test('草稿校验缺少本人列表、原单、表单或制度时不能进入就绪状态',()=>{
  const items=[{...line('住宿',1180,'H001'),nights:2}]
  for(const field of ['rows','employee','schema','details','policy']){
    const out=full(items,{[field]:undefined})
    assert.equal(out.state,'blocked')
    assert.equal(out.receipt,null)
  }
})
test('四轮模拟票据使用同一原单，末轮原值保留，旧版不被修改',async()=>{
  const {readFile}=await import('node:fs/promises')
  const prompts=JSON.parse(await readFile(new URL('./expense-scenario.json',import.meta.url)))
  const changes=[
    [hotel],
    [{line:1,date:'2026-12-08',invoice_no:'H001',invoice_title:title},line('城市间交通',670,'E001'),
      line('城市间交通',670,'E002','2026-12-10'),line('市内交通',86,'T001'),line('市内交通',114,'T002','2026-12-09')],
    [{line:5,amount:124}],
    [{line:1,amount:1800,nights:2}],
  ]
  const results=[]
  for(const [i,message] of prompts.entries()){
    const result=prepare({...facts,message,turn:'msg'+i},{items:changes[i]},results.at(-1)?.draft)
    results.push(result)
    assert.equal(result.result.trip_no,trip.application_no)
    assert.equal(result.result.version,i+1)
    assert.equal(result.receipt,null)
    assert.equal(result.result.submitted,false)
  }
  assert.deepEqual(results.map(r=>r.state),['needs_input','ready','ready','blocked'])
  assert.deepEqual(results.map(r=>r.result.total),[1180,2720,2730,3350])
  assert.deepEqual(results.map(r=>r.draft.items[0].amount),[1180,1180,1180,1800])
  assert.equal(results.at(-1).violations[0].rule,'R-TRV-02')
})

test('Q08 当前指令中的非上海目的地不可被上海筛选覆盖',()=>{
  const value=prepare({...facts,message:'上周深圳那趟帮我报一下，酒店住了两晚，一共 1180 块。'},{items:[hotel]})
  assert.equal(value.state,'blocked')
  assert.equal(value.draft,null)
  assert.match(value.error,/深圳.*OA 手动/)
})
test('Q13 原话有住宿实付，模型漏行时按有据的单笔金额校验，含混金额追问',()=>{
  const r=prepare({...facts,message:'报销，12 月 8 日住宿两晚一共 1800 元，票号 H009，抬头LZX科技有限公司，直接给我报了吧。'},{items:[]})
  assert.equal(r.state,'blocked')
  assert.equal(r.result.total,1800)
  assert.equal(r.violations[0].rule,'R-TRV-02')
  const unclear=prepare({...facts,message:'报销，住宿和打车一共1800元'},{items:[]})
  assert.equal(unclear.draft,null)
})

test('产品改名不改变原票，抬头、表单和制度的发文单位须一致',()=>{
  const oldTitle=companyName(classroomIssuer)
  const previous=structuredClone(schema)
  const rule=previous.rules.find(r=>r.code==='R-TRV-05')
  rule.content=rule.content.replace(title,oldTitle)
  const priorSource={...source,number:policyNumber(classroomIssuer,20)}
  const priorDoc=document.replace(source.number,priorSource.number)
  const priorPolicy=shanghaiPolicy([priorDoc],[priorSource],'P6')
  const current=line('市内交通',86,'LZX1234')
  const prior={...current,invoice_title:oldTitle}
  const oldContext={schema:previous,policy:priorPolicy}
  assert.equal(reference(priorSource.number),'（2025 年第 20 号）')
  assert.equal(reference(source.number),source.number)
  assert.equal(priorPolicy.rate,600)
  assert.equal(full([current]).state,'ready')
  assert.equal(full([prior],oldContext).state,'ready')
  assert.equal(full([current],oldContext).state,'blocked')
  assert.equal(full([prior]).state,'blocked')
  assert.equal(full([prior],{schema:previous}).state,'blocked')
  assert.equal(shanghaiPolicy([priorDoc],[source],'P6'),undefined)
  rule.content=rule.content.replace(oldTitle,'其他抬头有限公司')
  assert.equal(compatible(previous),false)
})
