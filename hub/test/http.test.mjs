import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import Excel from 'exceljs'
import {application} from '../server.mjs'
import {memory} from '../store.mjs'
import {demo} from '../seed.mjs'
import {time,hash} from '../core.mjs'
import {fields} from '../documents.mjs'
const now=time('2026-12-16T10:30')
async function connect(t,seed=demo(now)){
  const root=await mkdtemp(join(tmpdir(),'hub-api-'))
  const store=memory(seed)
  const accounts=['B71','H71','I71','I72','S71'].map(id=>({id,token_sha256:hash('test-'+id)}))
  const {server,api}=application({store,root,accounts,now:()=>now})
  await api.tick()
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(async()=>{await new Promise(r=>server.close(r));await rm(root,{recursive:true,force:true})})
  let cookie=''
  async function request(path,data,headers={}){
    const r=await fetch('http://127.0.0.1:'+server.address().port+path,{
      method:data===undefined?'GET':'POST',headers:{'content-type':'application/json','x-lzx-hub':'1',cookie,...headers},
      body:Buffer.isBuffer(data)?data:JSON.stringify(data)})
    if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0]
    return r
  }
  async function ok(...args){
    const r=await request(...args),v=await r.json()
    assert.equal(r.status,200,v.error)
    return v
  }
  const login=id=>ok('/api/login',{user_id:id,token:'test-'+id})
  return {store,request,ok,login}
}
test('账号模式不允许演示切换、匿名访问、跨站提交和越权查看资金',async t=>{
  const {request,ok,login}=await connect(t)
  assert.equal((await request('/api/state')).status,401)
  assert.equal((await request('/api/demo',{user_id:'B71'})).status,403)
  await login('I71')
  const state=await ok('/api/state')
  assert.equal(state.me.id,'I71')
  assert.ok(!JSON.stringify(state).includes('token_sha256'))
  assert.equal((await request('/api/agent',{message:'我的待办'},{origin:'https://example.com'})).status,403)
  assert.equal((await request('/api/finance/project-flow?project_id=P001')).status,403)
  assert.equal((await request('/api/export?kind=finance')).status,403)
  assert.equal((await ok('/api/agent',{message:'看公司资金流向'})).permission_passed,false)
  assert.equal((await ok('/api/agent',{message:'查签到日报'})).permission_passed,false)
  await ok('/api/logout',{})
  assert.equal((await request('/api/state')).status,401)
})
test('网页路由、消歧、点击提交、跨身份审批与作废的确认卡',async t=>{
  const {request,ok,login,store}=await connect(t)
  await login('S71')
  const {routes}=await ok('/api/state')
  assert.equal(routes.review,'/api/approval')
  const a=await ok('/api/agent',{message:'为张伟立项，项目名是现场二期'})
  assert.equal(a.matches.length,2)
  assert.equal(a.card,undefined)
  const b=await ok('/api/agent',{choice:'C002'})
  assert.equal(b.card.data.company,'青禾物流')
  assert.equal((await store.read()).projects.length,5)
  await ok('/api/discard',b.card)
  assert.equal((await request('/api/confirm',b.card)).status,409)
  const c=await ok(routes.init,{customer_name:'赵洁',project_name:'现场二期'})
  const result=await ok('/api/confirm',c)
  const approve={apply_id:result.apply_id,decision:'同意'}
  assert.equal((await request(routes.review,approve)).status,403)
  await login('B71')
  const jobs=await ok('/api/agent',{message:'我的待办'})
  assert.ok(jobs.jobs.includes(result.apply_id))
  const card=await ok(routes.review,approve)
  await ok('/api/confirm',card)
  const s=await ok('/api/state')
  assert.equal(s.projects.at(-1).status,'跟进中')
  assert.ok(s.audit.some(x=>x.request_id===card.request_id))
  assert.equal((await ok('/api/agent',{message:'查看签到日报'})).bulletins.length,1)
})
test('报销表按费用日期筛选，缺日期用提交月，未传月份导出全部可见记录',async t=>{
  const seed=demo(now)
  for(const [id,by,date] of [['A','I71','2026-11-30'],['B','I71','2026-12-02'],['C','I71'],['D','I72','2026-11-29']]){
    seed.requests.push({id,by,at:now,kind:'报销',chain:['ROLE_HR_FIN','ROLE_BOSS'],status:'审批中',step:0,history:[],
      data:{date,amount:1200,type:'办公',invoice_no:id,cost_center:'公司公共费用'}})
  }
  const {request,login}=await connect(t,seed)
  const invoices=async(month='')=>{
    const file=await request('/api/export?kind=expenses'+(month?'&month='+month:''))
    assert.equal(file.status,200)
    assert.match(file.headers.get('content-disposition'),/filename="LZX-expenses\.xlsx"/)
    const wb=new Excel.Workbook()
    await wb.xlsx.load(await file.arrayBuffer())
    assert.equal(wb.creator,'LZX Work')
    return wb.getWorksheet('报销明细').getColumn(7).values.slice(2).sort()
  }
  await login('I71')
  assert.deepEqual(await invoices(),['A','B','C'])
  assert.deepEqual(await invoices('2026-11'),['A'])
  assert.deepEqual(await invoices('2026-12'),['B','C'])
  await login('H71')
  assert.deepEqual(await invoices('2026-11'),['A','D'])
  assert.equal((await request('/api/export?kind=expenses&month=2026-13')).status,400)
})
test('制度上传、未发布隔离、发布后可查，四类 Excel 可重新读取',async t=>{
  const {request,ok,login}=await connect(t)
  await login('H71')
  const text='版本号：v2\n生效日期：2026-12-10\n第一条 病假证明\n病假需要医院证明。'
  const up=await ok('/api/upload?kind=policy&name=leave.md',Buffer.from(text))
  assert.equal(up.fields.version,'v2')
  const card=await ok('/api/kb/policy',{file:up.attachment.id,policy_category:'考勤请假',title:'假期证明',version:'v2',effective:'2026-12-10'})
  assert.equal(card.chunk_count,1)
  const get=()=>ok('/api/kb/policy?query='+encodeURIComponent('病假需要什么证明'))
  assert.equal((await get()).chunks.length,0)
  await ok('/api/confirm',card)
  for(const kind of ['attendance','expenses','finance','stock']){
    const file=await request('/api/export?kind='+kind)
    assert.equal(file.status,200)
    const wb=new Excel.Workbook()
    await wb.xlsx.load(Buffer.from(await file.arrayBuffer()))
    assert.equal(wb.worksheets.length,kind==='expenses'?1:2)
    if(kind==='finance')assert.equal(wb.worksheets[0].getCell('C2').value,480000)
  }
  await login('I72')
  assert.match((await get()).reply,/医院证明/)
  assert.equal((await request('/api/approval',{})).status,400)
  assert.equal((await request('/api/upload?kind=policy&name=leave.md',Buffer.from(text))).status,403)
})
test('合同、验收单和企业抬头提取以原文为准',()=>{
  const parse=(text,kind)=>fields([{text,source:'text'}],kind).fields
  const p=parse('合同总额：￥30,000.50\n尾款为30%\n验收后15天','contract')
  assert.deepEqual(p,{amount:'30000.50',tail_percent:'30',days:'15'})
  assert.equal(parse('验收日期：2026年12月5日','accept').date,'2026-12-05')
  assert.equal(parse('纳税人识别号：91310000123456789X','invoice').tax_id,'91310000123456789X')
})

test('云端发票识别默认关闭，SDK 本地替身只提取所需字段，冲突金额退回人工核对',async t=>{
  const {adapters,mergeCloud}=await import('../cloud.mjs')
  assert.deepEqual(adapters({}),{})
  const {default:ocr}=await import('@alicloud/ocr-api20210707')
  t.mock.method(ocr.default.prototype,'callApi',async(params,req)=>{
    assert.equal(params.action,'RecognizeInvoice')
    assert.ok(req.stream)
    return {body:{Data:JSON.stringify({data:{invoiceNumber:'0099',invoiceDate:'2026年12月5日',totalAmount:'120.45',purchaserName:'测试企业',sellerName:'其他企业'}})}}
  })
  const client=adapters({HUB_ALI_ACCESS_KEY_ID:'test',HUB_ALI_ACCESS_KEY_SECRET:'test'})
  const output=await client.invoice(Buffer.from('synthetic'))
  assert.equal(output.date,'2026-12-05')
  assert.equal(output.invoice_title,'测试企业')
  assert.equal(output.sellerName,undefined)
  const result=mergeCloud({warnings:[],source:'PDF',fields:{amount:'123.45'}},output,'invoice')
  assert.equal(result.fields.amount,undefined)
  assert.match(result.warnings.join(''),/金额.*不同/)
})
test('视觉抽取忽略模型返回的未授权操作和项目编号，只回填表单字段',async t=>{
  const {adapters}=await import('../cloud.mjs')
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    assert.match(url,/aliyuncs\.com/)
    assert.match(JSON.parse(opts.body).messages[0].content[1].image_url.url,/^data:image\/png/)
    const content=JSON.stringify({amount:123,days:30,action:'review',project_id:'P001',tail_percent:40})
    return Response.json({choices:[{message:{content}}]})
  })
  const client=adapters({HUB_VISION_MODEL:'test',DASHSCOPE_API_KEY:'test'})
  const output=await client.contract(Buffer.from('x'),'image/png')
  assert.deepEqual(output,{amount:'123',days:'30',tail_percent:'40'})
})
