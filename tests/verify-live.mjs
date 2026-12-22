// Real OA preflight. No model or approval grant and no write-capable transport.
import assert from 'node:assert/strict'
import {readFileSync,statSync} from 'node:fs'
import {oaConfig} from '../hub/installation.mjs'
import {parseEnv} from 'node:util'
import {companyName,ruleIssuer} from '../hub/oa/issuer.js'
import {connectOA} from '../hub/oa/oa-client.js'
import {readOwner,ownDetail} from '../hub/oa/oa-records.js'
import {Ledger} from '../hub/oa/oa-ledger.js'
import {LiveOA} from './fixtures/oa-events.js'
import {compatible,prepare,today} from '../hub/oa/expense.js'
const path=oaConfig()
assert.equal(statSync(path).mode & 0o077,0)
const env=parseEnv(readFileSync(path,'utf8'))
const ledger=new Ledger(':memory:')
try{
  const {identity,list,schema,detail,tools}=await connectOA(null,env,(url,options)=>{
    const {method,params}=JSON.parse(options.body)
    if(method==='tools/call')assert.ok(['whoami','list_my_applications','get_application','get_form_schema'].includes(params.name))
    else assert.ok(['initialize','notifications/initialized','tools/list'].includes(method))
    return fetch(url,options)
  })
  const client={identity,list,schema,detail}
  const names=(await tools()).map(t=>t.name)
  assert.ok(['submit_application','withdraw_application'].every(t=>names.includes(t)))
  const form=await schema()
  assert.ok(compatible(form))
  const owner=await readOwner(client)
  console.log('本人差旅单据',owner.rows.length,'张，表单与写工具已核实')
  const gate=new LiveOA('check',ledger,undefined,async()=>client)
  let seq=0
  const send=text=>gate.handle({id:'check'},[{id:'m'+(++seq),source:{kind:'user',rpcId:'r'+seq},content:[{type:'text',text}]}])
  for(const row of owner.rows){
    const no=row.application_no
    const d=await ownDetail(client,owner.rows,no)
    if(row.destination==='上海' && row.status==='已通过' && row.reimbursed===false &&
      d.data.end_date<=today() && Date.parse(today())-Date.parse(d.data.end_date)<=30*86400000 &&
      ['P6','P7'].includes(owner.me.职级)){
      // Local synthetic input only. Never send a ticket or expense line to OA.
      const item={date:d.data.end_date,type:'市内交通',amount:1,invoice_title:companyName(ruleIssuer(form)),invoice_no:'LOCALTESTONLY'}
      const {draft,...review}=prepare({employee:owner.me,rows:owner.rows,details:new Map([[no,d]]),
        schema:form,policy:{grade:owner.me.职级,rate:600,effective:'2025-10-01'},turn:'init',asOf:today(),
        message:no+' '+Object.values(item).join(' ')},{items:[item]})
      assert.equal(review.state,'ready')
      gate.review(owner.me.工号,draft,review)
      let asked=false
      const preflight=await gate.handle({id:'check'},[{id:'test',source:{kind:'user',rpcId:'qa'+seq},
        content:[{type:'text',text:'确认提交 v1'}]}],null,{request:async()=>{asked=true;return 'rejected'}})
      assert.equal(asked,true,preflight.reason)
      assert.equal(preflight.state,'blocked')
      console.log('上海原单和表单实时复核通过，测试票据在本机拒绝授权')
    }
    const res=await send('查询审批进度 '+no)
    assert.equal(res.state,'progress',res.reason)
    assert.ok(res.detail.application_no===no && res.detail.status===d.status)
    if(d.status!=='审批中'){
      const rejected=await send('撤回 '+no+' 仅验证终态拦截')
      assert.equal(rejected.state,'blocked')
      assert.match(rejected.reason,/只有本人审批中/)
      assert.ok(!gate.plan)
    }
    console.log(row.form_code,d.status,'查单通过',d.status==='审批中'?'跳过撤回':'撤回已拦截',row.submitted_at?'列表有提交时间':'列表缺少提交时间')
  }
  console.log('仅执行只读检查，写入次数 0')
}finally{ledger.close()}
