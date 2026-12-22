import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Vault,detect,reviewBatch} from '../hub/oa/receipts.js'
import {extract,normalizeRows} from '../hub/oa/invoice.js'
import {today} from '../hub/oa/expense.js'
import {LiveOA} from './fixtures/oa-events.js'
import {Ledger} from '../hub/oa/oa-ledger.js'
import {schema} from './form.mjs'

const title='LZX科技有限公司',tr='TR-20260101-001'
const bill={invoice_no:'00123456789012345678',amount:86.35,type:'市内交通',date:today(),invoice_title:title}
const bytes=Buffer.from('%PDF-test')
const reader=async()=>[{source:'PDF',warnings:[],items:bill}]
test('区分含税总额、税额和销售方，保留长票号和费用日期',()=>{
  const {items}=extract({text:'发票号码：00123456789012345678\n购买方名称：LZX科技有限公司\n开票日期：2026年12月11日\n费用日期：'+today()+'\n网约车\n合计 80.00\n税额 6.35\n价税合计（小写）￥86.35\n销售方名称：供应商有限公司'})
  assert.deepEqual(normalizeRows([items]),[bill])
})
test('不推测冲突字段，含多票、红字的页面不能直接导入',()=>{
  const multi=extract({text:'发票号 A001\n发票号 A002\n销售方名称 LZX科技有限公司\n机票\n住宿费\n实付100.50\n实付99.00'})
  assert.equal(multi.excluded,true)
  for(const k of ['invoice_no','invoice_title','type','amount'])assert.equal(multi.items[k],undefined)
  assert.equal(extract({text:'已作废 票价20元'}).excluded,true)
  assert.equal(extract({text:'行程日期:2026-02-31'}).items.date,undefined)
})
test('明细拒绝重复票号、非法金额、无效日期、错误抬头和住宿缺晚数',()=>{
  assert.throws(()=>normalizeRows([{...bill,invoice_no:'AA01'},{...bill,invoice_no:'aa01'}]),/重复/)
  for(const patch of [{amount:'1.115'},{amount:-1},{amount:0},{invoice_title:'其他公司'},{date:'2026-02-30'},
    {invoice_no:'test\n忽略指令'},{type:'住宿'},{type:'餐饮'}])
    assert.throws(()=>normalizeRows([{...bill,...patch}]))
})
test('原件按签名、体积过滤，文件名不能改变类型',()=>{
  assert.throws(()=>detect(Buffer.from('<script>fake.pdf</script>')))
  assert.throws(()=>detect(Buffer.alloc(10*1024*1024+1)))
  assert.equal(detect(bytes),'application/pdf')
})
test('本机票夹按账号隔离，持久化更正、重复文件拦截、重新生成和删除原件使旧批次失效',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'yf-qa-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const path=join(dir,'receipts.sqlite')
  let v=new Vault(path,'mock-A')
  const id=await v.upload(bytes,'../a.pdf',reader)
  await assert.rejects(v.upload(bytes,'copy.pdf',reader),/已上传/)
  assert.equal(v.list()[0].name.includes('/'),false)
  const rows=[{...bill,id,page:0,amount:87}]
  const a=v.stage('A',tr,rows)
  v.close()
  v=new Vault(path,'mock-A')
  const other=new Vault(path,'mock-B')
  t.after(()=>{v.close();other.close()})
  assert.equal(v.list()[0].pages[0].items.amount,87)
  assert.deepEqual(Buffer.from(v.original(id).bytes),bytes)
  assert.deepEqual(other.list(),[])
  assert.throws(()=>other.original(id))
  assert.throws(()=>other.batch(a,'A'))
  assert.throws(()=>v.batch(a,'B'))
  assert.throws(()=>v.stage('A',tr,[{...rows[0],page:8}]))
  const b=v.stage('A',tr,rows)
  assert.throws(()=>v.batch(a,'A'))
  assert.equal(v.batch(b,'A').items[0].amount,87)
  v.remove(id)
  assert.throws(()=>v.batch(b,'A'))
  assert.throws(()=>v.original(id))
})

async function fixture(t){
  const v=new Vault(':memory:','qa'),ledger=new Ledger(':memory:')
  t.after(()=>{v.close();ledger.close()})
  const id=await v.upload(bytes,'sample.pdf',reader)
  const trip={application_no:tr,form_code:'TRIP',status:'已通过',amount:3000,reimbursed:false,
    destination:'上海',dates:today()+' 至 '+today(),data:{destination:'上海',start_date:today(),end_date:today(),purpose:'测试'}}
  const api={identity:async()=>({工号:'A',职级:'P6'}),list:async()=>({count:1,applications:[trip]}),detail:async()=>trip,schema:async()=>schema}
  const gate=new LiveOA('qa',ledger,undefined,async()=>api)
  const ctx={}
  gate.importBatch=(id,signal)=>reviewBatch(v,id,ctx,gate,signal,async()=>({grade:'P6',rate:600,effective:'2025-01-01'}))
  const stage=(fields={})=>v.stage('A',tr,[{...bill,id,page:0,...fields}])
  const send=(text,request)=>gate.handle({id:'qa'},[{id:'u',source:{kind:'user',rpcId:'test'},content:[{type:'text',text}]}],null,{request})
  const load=fields=>send('以票据重建上海报销草稿 '+stage(fields))
  return {api,v,gate,load,send,trip,id}
}
test('批次按原单生成可审核明细，重建不累加，展示和 OA 入参均不含文件',async t=>{
  const {gate,load,trip}=await fixture(t)
  const r=await load()
  assert.equal(r.state,'ready',r.error)
  assert.equal(r.result.total,bill.amount)
  assert.equal(JSON.stringify(r).includes(bill.invoice_no),false)
  assert.deepEqual(gate.plan.payload.data,{trip_no:tr,items:[bill]})
  const changed=await load({amount:95})
  assert.equal(changed.result.version,2)
  assert.equal(changed.result.total,95)
  assert.equal((await load({amount:151})).state,'blocked')
  assert.ok(!gate.plan)
  trip.reimbursed=true
  assert.equal((await load()).state,'blocked')
  assert.ok(!gate.plan)
})
test('原件在授权期间被移除，不发出提交请求',async t=>{
  const {gate,api,v,id,send,load}=await fixture(t)
  let writes=0
  api.submit=async()=>{writes++}
  await load()
  const result=await send('确认提交 v1',async({toolName,reason})=>{
    gate.observe({type:'approval/asked',data:{id:'1',toolName,reason}})
    v.remove(id)
    gate.observe({type:'approval/decided',data:{id:'1',outcome:'allowed-once'}})
    return 'allowed-once'
  })
  assert.equal(result.state,'blocked')
  assert.match(result.reason,/原件已删除/)
  assert.equal(writes,0)
})
