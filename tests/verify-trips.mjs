// Read-only contract and pricing check. No OA write tools or approval grant.
import {readFileSync,statSync} from 'node:fs'
import {oaConfig,workRoot} from '../hub/installation.mjs'
import {parseEnv} from 'node:util'
import assert from 'node:assert/strict'
import {travelDocument} from '../hub/oa/receipts.js'
import {connectOA} from '../hub/oa/oa-client.js'
import {today} from '../hub/oa/expense.js'
import {readOwner} from '../hub/oa/oa-records.js'
import {tripReview} from '../hub/oa/trip.js'
import {tripInput} from '../hub/oa/trip-input.js'
import {writeGuard} from '../hub/oa/live.js'
const base=workRoot()
const file=oaConfig(base)
assert.equal(statSync(file).mode & 0o077,0)
const env=parseEnv(readFileSync(file,'utf8'))
await writeGuard(base+'/dependencies/yunfan-write-guard/index.js','yunfan_oa__submit_application')
const {identity,list,tripSchema}=await connectOA(null,env,(url,options)=>{
  const {method,params}=JSON.parse(options.body)
  if(method==='tools/call')assert.ok(['whoami','list_my_applications','get_form_schema'].includes(params.name))
  else assert.ok(['initialize','notifications/initialized'].includes(method))
  return fetch(url,options)
})
const client={identity,list,tripSchema}
const owner=await readOwner(client)
const day=n=>new Date(Date.parse(today())+n*86400000).toISOString().slice(0,10)
let i=8
while(owner.rows.some(r=>r.destination==='深圳'&&r.dates?.startsWith(day(i))))i++
const {input}=tripInput('新建出差申请，'+day(i)+'至'+day(i+2)+'从北京飞深圳，拜访客户洽谈续约，三天两晚')
const {review:r}=await tripReview(client,owner,input,signal=>travelDocument(signal,env))
assert.equal(r.state,'trip_ready',JSON.stringify([r.errors,r.missing]))
assert.equal(r.budget.total,4650)
assert.equal(r.expected.length,2)
console.log('已核验当前身份、本人列表、TRIP 表单、差旅制度、写保护，未发出写请求。',r.budget)
