import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {zipSync} from 'fflate'
import {initial,callsFor,toolResult,model,workspace} from './agent-fixture.mjs'
import {demo} from '../seed.mjs'
import {catalog,draftSchemas} from '../agent-planner.mjs'
import {roleMatrix,canAct,view} from '../business.mjs'
import {readDocument} from '../documents.mjs'

const cloud={deepseekKey:'fixture'}
const docx=text=>Buffer.from(zipSync({'word/document.xml':Buffer.from(text.split('\n').map(line=>'<w:p><w:t>'+line+'</w:t></w:p>').join(''))}))
const receipt='电子发票\n发票号码：12345678901234567890\n购买方名称：LZX科技有限公司\n开票日期：2026年12月15日\n住宿费\n价税合计（小写）¥128.00'
// Browser tests run the native reader on an actual rendered PDF. Keep the HTTP
// tests portable by substituting only the PDF/image to text step.
async function files(t,user,config={},seed){
  const root=await mkdtemp('/tmp/yf-agent-')
  t.after(()=>rm(root,{recursive:true,force:true}))
  const readUpload=(dir,buf,ext)=>ext==='.pdf'?[{text:receipt,source:'PDF'}]:ext==='.png'?[{text:'',source:'OCR'}]:readDocument(dir,buf,ext)
  const w=await workspace(t,user,{...config,root,readUpload},seed)
  const send=async(kind,name,bytes)=> (await w.request('/api/upload?kind='+kind+'&name='+encodeURIComponent(name),bytes)).attachment.id
  return {...w,send,invoice:()=>send('invoice','住宿票.pdf',Buffer.from('%PDF-1.7\n'+receipt))}
}
function checkCard(r,form){
  assert.equal(r.action,form,JSON.stringify([r.reply_to_user,r.fields]))
  assert.equal(r.form,form,JSON.stringify([r.reply_to_user,r.fields]))
  assert.ok(r.card?.confirm_card_id,JSON.stringify([r.reply_to_user,r.missing_slots,r.fields]))
  assert.equal(r.card.preview,true)
  return r.card
}
const submit=async(w,q,form,options)=>w.confirm(checkCard(await w.ask(q,options),form))
function denied(r){
  assert.equal(r.permission_passed,false,JSON.stringify(r.fields))
  assert.equal(r.intent,'blocked')
  assert.ok(!r.card)
}
function bot(t,...steps){
  return model(t,(body,n)=>{
    if(n%2===0)return '请核对下方确认卡。'
    return callsFor(steps[(n-1)/2])
  })
}

test('25 项业务的权限目录与写入矩阵一致，审批仅在本人有待办时开放',()=>{
  assert.equal(Object.keys(roleMatrix).length,26)
  assert.deepEqual(Object.keys(draftSchemas).sort(),Object.keys(roleMatrix).sort())
  const s=demo(initial)
  for(const u of s.users){
    const scope=view(s,u.id,initial)
    const tools=catalog(u,scope).map(t=>t.function.name)
    for(const a of Object.keys(roleMatrix))assert.equal(tools.includes(a),a==='review'?scope.requests.some(r=>r.canReview):canAct(u,a),u.id+' '+a)
    assert.ok(!tools.includes('confirm'))
  }
})
test('老板按待办点选或口述审批，缺驳回原因追问，预览不入账，自审及越权都拦截',async t=>{
  const w=await workspace(t)
  const pick=await w.ask('审批我的待办')
  assert.deepEqual(pick.missing_slots,['apply_id'])
  assert.equal(pick.choiceSlot,'apply_id')
  assert.equal(pick.choices.length,2)
  assert.deepEqual((await w.ask('第一个')).missing_slots,['decision'])
  const ok=checkCard(await w.ask('同意'),'review')
  assert.equal(ok.data.apply_id,'REQ-0001')
  assert.equal((await w.store.read()).projects.at(-1).stage,0)
  assert.match((await w.ask('确认提交')).reply_to_user,/点击/)
  await w.confirm(ok)
  assert.equal((await w.store.read()).projects.at(-1).stage,1)
  assert.deepEqual((await w.ask('驳回沈怡的加班单')).missing_slots,['note'])
  const rejection=checkCard(await w.ask('工时记录与排期不一致'),'review')
  assert.equal(rejection.data.note,'工时记录与排期不一致')
  await w.confirm(rejection)
  assert.equal((await w.store.read()).requests[1].status,'已驳回')
  assert.match((await w.ask('同意立项申请')).reply_to_user,/当前没有匹配的待你审批单据/)
  await submit(w,'终止云港供应链项目，原因客户取消','terminate')
  assert.equal((await w.store.read()).projects.at(-1).stage,7)
  const other=await workspace(t,'S71')
  denied(await other.ask('同意立项单 REQ-0001'))
  await other.request('/api/approval',{apply_id:'REQ-0001',decision:'同意'},403)
  await other.login('I71')
  denied(await other.ask('同意加班单 REQ-0002'))
  denied(await other.ask('终止海川智造项目，原因交付中断'))
})
test('对话设备归库质检、报价、分摊、赔偿核价和核销按审批节点衔接',async t=>{
  const w=await workspace(t,'I71')
  await submit(w,'归库设备 EQ-1001','warehouse')
  await w.login('W71')
  assert.deepEqual((await w.ask('同意苏航的设备归库')).missing_slots,['quality'])
  assert.deepEqual((await w.ask('人为损坏可修，质检说明屏幕破裂')).missing_slots,['amount'])
  await submit(w,'维修报价 300 元','review')
  let s=await w.store.read()
  assert.equal(s.requests.at(-1).kind,'维修')
  assert.equal(s.requests.at(-1).data.amount,30000)
  assert.equal(s.assets[0].status,'维修中')
  await w.login('H72')
  assert.deepEqual((await w.ask('同意苏航的维修申请')).missing_slots,['share'])
  await submit(w,'个人承担 100 元','review')
  await w.login('B71')
  await submit(w,'同意苏航的维修申请','review')
  assert.equal((await w.store.read()).requests.at(-1).data.share,10000)
  await w.login('W71')
  await submit(w,'EQ-1001 修复，说明已更换屏幕并复测','warehouse')
  assert.equal((await w.store.read()).assets[0].status,'在库')
  await w.login('I72')
  await submit(w,'归库激光测距仪','warehouse')
  await w.login('W71')
  await submit(w,'同意沈怡的设备归库，质检人为损坏不可修，说明主板破裂','review')
  await w.login('H72')
  assert.deepEqual((await w.ask('同意沈怡的资产损耗赔偿')).missing_slots,['amount'])
  await submit(w,'赔偿核价 600 元','review')
  await w.login('B71')
  await submit(w,'同意资产损耗赔偿','review')
  await w.login('H72')
  await submit(w,'核销赔偿 EQ-1002，凭证号 PAY-87','warehouse')
  s=await w.store.read()
  assert.equal(s.assets[1].status,'报废')
  assert.equal(s.requests.at(-1).voucher,'PAY-87')
  assert.equal(s.requests.at(-1).data.amount,60000)
})
test('仓管合格归库、余料默认合格与入库登记，云端和本地都只预览',async t=>{
  const w=await workspace(t,'I71',cloud)
  const local=(q,a)=>submit(w,q,a,{provider:'local'})
  await local('归库网络分析仪','warehouse')
  await local('海川智造项目领用六类网线15米','warehouse')
  await w.login('W71')
  await local('同意设备归库，质检合格','review')
  assert.equal((await w.store.read()).assets[0].status,'在库')
  await local('同意耗材领用','review')
  await w.login('I71')
  await local('海川智造项目归库六类网线 10 米','warehouse')
  await w.login('W71')
  const receipt=await w.ask('同意余料归库',{provider:'local'})
  assert.equal(receipt.fields.quality,'合格')
  await w.confirm(checkCard(receipt,'review'))
  await local('耗材入库 MAT-88 名称屏蔽线 数量45 单价2.5元','warehouse')
  assert.equal((await w.store.read()).stock.at(-1).cost,250)
  const calls=bot(t,['warehouse',{action_type:'入库',asset_sn:'EQ-9300',cost:300,name:'电压表'}])
  const card=checkCard(await w.ask('入库新设备 EQ-9300 电压表 300元'),'warehouse')
  assert.equal(card.data.cost,30000)
  assert.ok(toolResult(calls[1]).card.preview)
  assert.ok(!(await w.store.read()).assets.some(a=>a.sn==='EQ-9300'))
})
test('客户纪要重名消歧、按公司匹配、非本人档案拒绝，上传客户文件直接建档',async t=>{
  const seed=demo(initial)
  seed.customers[2].owner='S02'
  const w=await files(t,'S71',{},seed)
  const one=await w.ask('给张伟记录跟进纪要，约周五讨论合同')
  assert.equal(one.choices.length,2)
  await submit(w,'第二个','follow')
  assert.match((await w.store.read()).customers[1].notes.at(-1),/约周五讨论合同/)
  await submit(w,'给海川智造新增跟进，客户要求现场演示','follow')
  denied(await w.ask('给赵洁记录跟进纪要，明天拜访'))
  const attachment_id=await w.send('customer','客户资料.txt',Buffer.from('客户姓名：钱欣\n手机：13500001234\n公司名称：新城公司\n地址：海淀区'))
  const result=await w.ask('',{attachment_id})
  assert.equal(checkCard(result,'customer').data.name,'钱欣')
})
test('工作日历增量合并、保留和关闭围栏，离职按姓名清点设备',async t=>{
  const seed=demo(initial)
  const fence={lat:31.24,lng:121.48,radius:150}
  seed.config={fence,lunch:['12:00','13:00'],holidays:['2026-12-20'],workdays:['2026-12-26']}
  const w=await workspace(t,'H72',{},seed)
  await submit(w,'把午休改成 11:45 到 13:15','calendar')
  await submit(w,'新增法定假日 2026-12-31','calendar')
  assert.deepEqual((await w.store.read()).config,{fence,lunch:['11:45','13:15'],holidays:['2026-12-20','2026-12-31'],workdays:['2026-12-26']})
  await submit(w,'关闭内勤围栏','calendar')
  assert.equal((await w.store.read()).config.fence,null)
  const departure=checkCard(await w.ask('发起苏航离职设备交接清点'),'departure')
  assert.equal(departure.data.employee,'苏航')
  assert.match(JSON.stringify(departure.data.items),/EQ-1001/)
  await w.confirm(departure)
})

test('聊天发票自动补全，跨身份盗用被拒，初审校正、复核与终审后财务打款',async t=>{
  const w=await files(t,'I71')
  const attachment_id=await w.invoice()
  const one=await w.ask('报销海川智造项目的住宿费，实付金额 120 元',{attachment_id})
  const card=checkCard(one,'expense')
  assert.equal(card.data.amount,12000)
  assert.equal(card.data.invoice_no,'12345678901234567890')
  assert.equal(card.data.invoice_title,'LZX科技有限公司')
  assert.equal(card.data.date,'2026-12-15')
  assert.equal(card.data.attachment.id,attachment_id)
  assert.ok(!card.data.attachment.extraction)
  const {apply_id}=await w.confirm(card)
  await w.login('I72')
  await w.request('/api/agent',{message:'报销办公费',attachment_id},403)
  await w.request('/api/agent',{message:'提交费用报销',attachment_id:'00000000-0000-0000-0000-000000000000'},404)
  await w.login('H72')
  const missing=await w.ask('校正苏航的报销，修改说明按票面重核')
  assert.deepEqual(missing.missing_slots,['correction'])
  const edit=checkCard(await w.ask('金额改为128元，抬头改为LZX科技有限公司'),'correct')
  assert.equal(edit.data.amount,12800)
  assert.equal((await w.store.read()).requests.at(-1).data.amount,12000)
  await w.confirm(edit)
  await submit(w,'同意苏航的报销单','review')
  await w.login('B71')
  await submit(w,'同意海川智造报销','review')
  await w.login('H72')
  const pay=await w.ask('登记苏航海川智造报销打款')
  assert.deepEqual(pay.missing_slots,['voucher'])
  assert.equal(pay.fields.apply_id,apply_id)
  const paid=checkCard(await w.ask('打款凭证号 PAY-123'),'payout')
  assert.ok(!(await w.store.read()).requests.at(-1).paid)
  await w.confirm(paid)
  await w.confirm(paid)
  const s=await w.store.read()
  assert.equal(s.requests.at(-1).voucher,'PAY-123')
  assert.equal(s.events.filter(e=>e.ref===apply_id).length,1)
})
test('只改金额时，单号中的数字不能被当成日期或申请人工号',async t=>{
  const seed=demo(initial)
  const id='4b880dbb-8f3e-4674-bb12-05b01cfad554'
  seed.requests.push({id,kind:'报销',status:'审批中',by:'I71',step:0,chain:['ROLE_HR_FIN','ROLE_BOSS'],
    next:'ROLE_HR_FIN',at:initial,history:[],data:{project_id:'P001',amount:36800,reason:'住宿',cost_center:'指定项目',
      date:'2026-12-14',invoice_no:'12345678901234567890',invoice_title:'LZX公司',type:'差旅',attachment:{hash:'file'}}})
  const w=await workspace(t,'H72',{},seed)
  const r=await w.ask('校正报销 '+id+'，金额改为360元，修改说明复核原件')
  assert.equal(checkCard(r,'correct').data.date,'2026-12-14')
  assert.equal(r.fields.apply_id,id)
  assert.equal(r.fields.date,undefined)
  assert.equal(r.fields.applicant,undefined)
})
test('报销多单匹配只列出对应节点，财务校正及打款必须选单',async t=>{
  const seed=demo(initial)
  for(const i of [1,2,3,4]){
    const open=i<3
    seed.requests.push({id:'REQ-100'+i,kind:'报销',status:open?'审批中':'已通过',by:'I71',step:open?0:2,
      chain:['ROLE_HR_FIN','ROLE_BOSS'],next:open?'ROLE_HR_FIN':null,at:initial,history:[],
      data:{project_id:'P001',amount:i*100,reason:'住宿',cost_center:'指定项目',date:'2026-12-14',
        invoice_no:'1234567890123456789'+i,invoice_title:'LZX公司',type:'差旅',attachment:{hash:'file'+i}}})
  }
  const w=await workspace(t,'H72',{},seed)
  const correct=await w.ask('财务校正苏航的报销，修正金额50元，修改说明复核票面')
  assert.deepEqual(correct.choices.map(x=>x.id),['REQ-1001','REQ-1002'])
  const pick=await w.ask('选择',{choice:'REQ-1002'})
  assert.equal(checkCard(pick,'correct').data.amount,5000)
  const pay=await w.ask('登记海川智造报销打款，凭证号 BANK-02',{new_turn:true})
  assert.deepEqual(pay.choices.map(x=>x.id),['REQ-1003','REQ-1004'])
  const chosen=checkCard(await w.ask('第二个'),'payout')
  assert.equal(chosen.data.apply_id,'REQ-1004')
})
test('制度从文件提取、跨轮补分类、生成向量，向量不进聊天或模型，确认前不生效',async t=>{
  const w=await files(t,'H72',{...cloud,vectorKey:'vector-test'})
  const calls=model(t,body=>{
    if(body.input)return Response.json({data:body.input.map((_,index)=>({index,embedding:[3,4]}))})
    if(body.messages.at(-1).role==='tool')return '请核对。'
    return callsFor(['policy',{policy_category:'仓库管理'}])
  })
  const attachment_id=await w.send('policy','文档.md',Buffer.from('《工器具管理办法》\n版本号：v4.1\n生效日期：2026-12-01\n第一条 仅限内网原文。\n第二条 按期归还。'))
  const draft=await w.ask('',{attachment_id,provider:'local'})
  assert.deepEqual(draft.missing_slots,['policy_category'])
  assert.equal(draft.fields.version,'v4.1')
  assert.equal(draft.fields.title,'工器具管理办法')
  assert.equal(draft.fields.effective,'2026-12-01')
  const done=await w.ask('分类为仓库管理')
  const card=checkCard(done,'policy')
  assert.ok(card.chunk_count>=2)
  assert.equal(calls.filter(x=>x.input).length,1)
  assert.doesNotMatch(JSON.stringify(calls.filter(x=>x.messages)),new RegExp('仅限内网原文|_vectors|'+attachment_id))
  assert.doesNotMatch(JSON.stringify([done,await w.store.readThreads('H72')]),/_vectors/)
  assert.ok(!(await w.store.read()).policies.some(d=>d.version==='v4.1'))
  await w.confirm(card)
  const doc=(await w.store.read()).policies.at(-1)
  assert.equal(doc.attachment.id,attachment_id)
  assert.equal(doc.vectors.length,card.chunk_count)
  assert.deepEqual(doc.vectors[0],[0.6,0.8])
})
test('云端不能伪造原件或定位。服务端只信任本次上传的附件和已绑定的同一份草稿',async t=>{
  const w=await files(t,'I71',cloud)
  const id=await w.invoice()
  const data={project_id:'海川智造',type:'差旅',reason:'酒店住宿',invoice_title:'LZX科技有限公司',
    invoice_no:'12345678901234567890',amount:128,date:'2026-12-15',attachment:id}
  const calls=bot(t,['expense',data],['checkin',{kind:'签到',lat:1,lng:2,address:'伪造地址'}],
    ['expense',{project_id:'海川智造',type:'差旅',reason:'住宿费'}],['expense',{amount:105}],
    ['progress',{project_id:'P001',percent:75,note:'布线完成',attachment:id}])
  const fake=await w.ask('报销海川智造项目')
  assert.deepEqual(fake.missing_slots,['attachment'])
  assert.ok(!fake.card)
  const gps=await w.ask('外勤签到',{new_turn:true})
  assert.deepEqual(gps.missing_slots,['lat'])
  assert.ok(!gps.card)
  const bill=checkCard(await w.ask('报销海川智造项目的住宿费',{new_turn:true,attachment_id:id}),'expense')
  assert.equal(bill.data.amount,12800)
  const edit=checkCard(await w.ask('金额改成105元'),'expense')
  assert.equal(edit.data.amount,10500)
  assert.equal(edit.data.attachment.id,id)
  assert.ok(!JSON.stringify(calls).includes(id))
  assert.ok(!JSON.stringify(calls).includes('伪造地址'))
  await w.confirm(bill,409)
  const forged=await w.ask('汇报海川智造的进度，附现场照片',{new_turn:true})
  assert.ok(!forged.card)
  assert.deepEqual(forged.missing_slots,['attachment'])
  assert.ok(!JSON.stringify(calls).includes(id))
})
test('本机上传照片并预览现场进度，照片只能用在相容的业务上',async t=>{
  const w=await files(t,'I71')
  const attachment_id=await w.send('photo','现场.png',Buffer.from([137,80,78,71]))
  const card=checkCard(await w.ask('海川智造进度 72%，布线完成',{attachment_id}),'progress')
  assert.equal(card.data.attachment.id,attachment_id)
  await w.request('/api/agent',{message:'报销项目住宿',attachment_id,invoices:[]},400)
})

for(const mode of ['local','deepseek']){
  test(mode+' 合同、验收原件填单和项目排期，完整归一项目及实施成员',async t=>{
    const seed=demo(initial)
    seed.projects[0].end='2026-12-18' // Leave the sample crew free for the new assignment.
    seed.projects[4].stage=1
    seed.requests[0].status='已通过'
    const w=await files(t,'S71',mode==='local'?{}:cloud,seed)
    const calls=bot(t,['contract',{project_id:'云港供应链'}],['accept',{project_id:'海川智造'}],
      ['schedule',{project_id:'星海医疗',start:'2026-12-20',end:'2026-12-25',members:['苏航','沈怡']}])
    const contract=await w.send('contract','合同.docx',docx('合同总额：¥30,000.50\n尾款为30%\n账期30天\n首款到期日：2026年12月31日'))
    const c=checkCard(await w.ask('提交云港供应链项目合同',{attachment_id:contract}),'contract')
    assert.equal(c.data.amount,3000050)
    assert.equal(c.data.days,30)
    assert.equal(c.data.first_due,'2026-12-31')
    assert.equal(c.data.percent,30)
    assert.equal(c.data.attachment.id,contract)
    if(mode==='local'){
      const edit=checkCard(await w.ask('改成合同金额20000元，尾款40%，账期45天，首款到期日2027-01-01'),'contract')
      assert.equal(edit.data.first_due,'2027-01-01')
      assert.equal(edit.data.amount,2000000)
      assert.equal(edit.data.percent,40)
      assert.equal(edit.data.days,45)
    }
    await w.login('P71')
    const accept=await w.send('accept','验收单.docx',docx('验收日期：2026年12月15日'))
    const a=checkCard(await w.ask('提交海川智造验收单',{attachment_id:accept}),'accept')
    assert.equal(a.data.date,'2026-12-15')
    assert.equal(a.data.attachment.id,accept)
    const schedule=await w.ask('给星海医疗排期 2026-12-20 到 2026-12-25，安排苏航与沈怡',{new_turn:true})
    const p=checkCard(schedule,'schedule')
    assert.deepEqual(schedule.fields.members,['I71','I72'])
    assert.deepEqual(p.data.members,['苏航','沈怡'])
    assert.equal(p.data.start,'2026-12-20')
    assert.equal(p.data.end,'2026-12-25')
    assert.equal(calls.length,mode==='local'?0:6)
    assert.equal((await w.store.audit()).length,0)
  })
  test(mode+' 按首尾款节点预览核销、开票、催收及减免，修复及赔偿凭证按设备归一',async t=>{
    const s=demo(initial)
    s.projects[1].plan[0].received-=100000
    s.assets[0].status='待修复'
    Object.assign(s.assets[1],{status:'待赔偿核销',loss:'REQ-45'})
    s.requests.push({id:'REQ-45',status:'已通过',next:null,step:2,by:'I72',kind:'资产损耗赔偿',at:initial,
      chain:['ROLE_HR_FIN','ROLE_BOSS'],history:[],data:{asset_sn:'EQ-1002',amount:90000}})
    const w=await workspace(t,'H71',mode==='local'?{}:cloud,s)
    const project={project_id:'青禾物流',bill_id:'尾款'}
    const cases=[
      ['核销青禾物流首款 200 元，流水号 NET-01','finance',{...project,bill_id:'首款',action:'核销',received_amount:200,voucher:'NET-01'}],
      ['核销青禾物流尾款 300 元，流水号 NET-02','finance',{...project,action:'核销',received_amount:300,voucher:'NET-02'}],
      ['青禾物流尾款开票，发票号码 INV-111','finance',{...project,action:'开票',invoice_no:'INV-111'}],
      ['青禾物流尾款催收，客户答应周五付款','finance',{...project,action:'催收',note:'客户答应周五付款'}],
      ['青禾物流尾款坏账减免 400 元，原因客户破产','finance',{...project,action:'减免',received_amount:400,reason:'客户破产'}],
      ['网络分析仪已修复，说明可以继续使用','warehouse',{action_type:'修复',asset_sn:'网络分析仪',note:'可以继续使用'}],
      ['核销赔偿激光测距仪，凭证号 PAY-87','warehouse',{action_type:'核销赔偿',asset_sn:'激光测距仪',voucher:'PAY-87'}]
    ]
    const calls=bot(t,...cases.map(([,a,d])=>[a,d]))
    for(const [q,form,args] of cases){
      const r=await w.ask(q,{new_turn:true})
      checkCard(r,form)
      if(form==='finance')assert.equal(r.fields.bill_id,args.bill_id==='首款'?'P002-A':'P002-T')
      else assert.equal(r.fields.asset_sn,args.action_type==='修复'?'EQ-1001':'EQ-1002')
      for(const k of ['action','note','reason','invoice_no','voucher','received_amount'])if(k in args)assert.equal(String(r.fields[k]),String(args[k]))
    }
    assert.equal(calls.length,mode==='local'?0:cases.length*2)
    assert.equal((await w.store.audit()).length,0)
  })
}

test('云端审批、校正、打款只接受本人可办理单据，老板终止仍校验未结事项',async t=>{
  const s=demo(initial)
  for(const [i,open] of [true,false].entries())s.requests.push({id:'PAY'+i,kind:'报销',by:'I71',
    status:open?'审批中':'已通过',next:open?'ROLE_HR_FIN':null,step:open?0:2,history:[],at:initial,
    chain:['ROLE_HR_FIN','ROLE_BOSS'],data:{project_id:'P001',amount:2300,date:'2026-12-10',
      invoice_title:'LZX',invoice_no:'9234567890123456789'+i,reason:'采购',type:'办公',cost_center:'指定项目',attachment:{hash:'a'+i}}})
  const w=await workspace(t,'B71',cloud,s)
  const calls=bot(t,
    ['review',{project_id:'云港供应链',applicant:'陆明哲',kind:'立项',decision:'同意'}],
    ['terminate',{project_id:'云港供应链',reason:'取消一期'}],
    ['terminate',{project_id:'海川智造',reason:'暂停'}],
    ['correct',{applicant:'苏航',project_id:'海川智造',amount:25,note:'票面金额'}],
    ['payout',{applicant:'I71',voucher:'WIRE-901'}],
    ['review',{apply_id:'REQ-0002',decision:'同意'}])
  await submit(w,'同意陆明哲的云港供应链立项','review')
  checkCard(await w.ask('终止云港供应链项目，原因取消一期'),'terminate')
  const invalid=await w.ask('终止海川智造，原因暂停',{new_turn:true})
  assert.match(invalid.error,/结清/)
  assert.ok(!invalid.card)
  await w.login('H72')
  assert.equal(checkCard(await w.ask('校正苏航的报销金额为25元'),'correct').data.amount,2500)
  assert.equal(checkCard(await w.ask('登记苏航打款，凭证WIRE-901'),'payout').data.apply_id,'PAY1')
  denied(await w.ask('同意 REQ-0002'))
  assert.ok(calls.every(c=>!c.tools.some(x=>x.function.name==='confirm')))
})
test('云端跟进、离职清点与日历增量修改，重名点选不新增模型请求，未授权客户禁止跟进',async t=>{
  const s=demo(initial)
  s.customers[2].owner='S02'
  s.users.push({...s.users.find(u=>u.id==='I71'),id:'I03'})
  s.config.holidays=['2026-11-11']
  s.config.fence={lat:33.12345,lng:121.56789,radius:300}
  const w=await workspace(t,'H72',cloud,s)
  const calls=bot(t,['calendar',{holidays:['2026-12-31'],lunch_start:'11:45'}],
    ['departure',{target_user_id:'苏航'}],['follow',{customer_name:'张伟',note:'邀请参加复盘'}],
    ['follow',{customer_id:'C003',note:'电话跟进'}])
  const config=checkCard(await w.ask('增加12月31日假日，午休提前至11:45'),'calendar').data
  assert.deepEqual(config.holidays,['2026-11-11','2026-12-31'])
  assert.deepEqual(config.fence,s.config.fence)
  assert.deepEqual(config.lunch,['11:45','13:00'])
  const people=await w.ask('发起苏航离职交接',{new_turn:true})
  assert.deepEqual(people.choices.map(x=>x.id),['I71','I03'])
  const chosen=await w.ask('',{choice:'I71'})
  checkCard(chosen,'departure')
  assert.equal(calls.length,4)
  await w.login('S71')
  const list=await w.ask('给张伟记录跟进，邀请参加复盘')
  assert.equal(list.choices.length,2)
  checkCard(await w.ask('',{choice:'C001'}),'follow')
  denied(await w.ask('给赵洁记录电话跟进',{new_turn:true}))
  assert.ok(!JSON.stringify(calls).includes('121.56789'))
})
test('附件新旧版本分开，换不完整的原件后不沿用旧金额和旧账期',async t=>{
  const w=await files(t,'S71')
  const id=await w.send('contract','一版.docx',docx('合同总额：50000\n尾款为30%\n账期30天\n首款日期：2026-12-31'))
  const one=await w.ask('提交项目合同',{attachment_id:id})
  assert.deepEqual(one.missing_slots,['project_id'])
  const second=await w.send('contract','二版.docx',docx('尾款为40%'))
  const two=await w.ask('提交项目合同',{attachment_id:second})
  assert.equal(two.fields.attachment,second)
  assert.equal(two.fields.tail_percent,'40')
  assert.ok(!two.fields.amount&&!two.fields.days&&!two.fields.first_due)
  assert.ok(two.missing_slots.includes('amount'))
})
test('离线先附票再描述，金额小数不作日期，口述的票面字段覆盖识别值',async t=>{
  const w=await files(t,'I71')
  const attachment_id=await w.invoice()
  const incomplete=await w.ask('',{attachment_id})
  assert.equal(incomplete.fields.amount,128)
  assert.ok(incomplete.missing_slots.includes('cost_center'))
  const r=await w.ask('海川智造项目住宿费 88.50元，发票号码 08092343，发票代码 ABCD，抬头 星海医疗，税号 X123')
  const c=checkCard(r,'expense')
  assert.equal(c.data.invoice_code,'ABCD')
  assert.equal(c.data.invoice_title,'星海医疗')
  assert.equal(c.data.invoice_no,'08092343')
  assert.equal(c.data.tax_id,'X123')
  assert.equal(c.data.date,'2026-12-15')
  assert.equal(c.data.amount,8850)
  assert.equal(c.data.project_id,'P001')
})
test('云端未选择工具时仍按上传用途本地补齐，制度默认今日生效，本地补充考勤请假分类',async t=>{
  const w=await files(t,'H72',cloud)
  const attachment_id=await w.send('policy','考勤细则.md',Buffer.from('版本：v5\n第一条 上班请签到。'))
  model(t,()=> '请打开表单。')
  const r=await w.ask('发布制度',{attachment_id})
  assert.equal(r.mode,'fallback')
  assert.deepEqual(r.missing_slots,['policy_category'])
  const card=checkCard(await w.ask('考勤请假',{provider:'local'}),'policy')
  assert.equal(card.data.title,'考勤细则')
  assert.equal(card.data.effective,'2026-12-16')
})
test('质检结论不能替代质检说明，分两次补充报价和说明仍对应原归库单',async t=>{
  const w=await workspace(t,'I71')
  await submit(w,'归库设备 EQ-1001','warehouse')
  await w.login('W71')
  const r=await w.ask('同意苏航的设备归库，质检人为损坏可修')
  assert.deepEqual(r.missing_slots,['note','amount'])
  const price=await w.ask('报价 250 元')
  assert.deepEqual(price.missing_slots,['note'])
  const card=checkCard(await w.ask('面板开裂'),'review')
  assert.equal(card.data.note,'面板开裂')
  assert.equal(card.data.follow.amount,25000)
})
