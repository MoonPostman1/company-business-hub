import assert from 'node:assert/strict'
import {rm,mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {memory} from '../store.mjs'
import {demo} from '../seed.mjs'
import {application} from '../server.mjs'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {writeFile} from 'node:fs/promises'
import {Ledger} from '../oa/oa-ledger.js'
import {schema as expenseSchema} from '../../tests/form.mjs'
import {travelService} from '../travel.mjs'
const schema=JSON.parse(readFileSync(new URL('../../tests/trip-schema.json',import.meta.url)))
const doc={source:{title:'差旅费用标准与出差申请规定',number:'LZX财〔2025〕20 号'},text:[
  '生效日期：2025-10-01','状态：现行','LZX财〔2025〕20 号','提交日之后至少 1 天',
  '- 一线城市：北京、上海、广州、深圳。','- 二线城市：包括杭州、成都。',
  '| 城市级别 | P5 及以下 | P6–P7 | P8–P9 |','| 一线城市 | 500 | 600 | 800 |',
  '| 二线城市 | 350 | 450 | 600 |','| 其他城市 | 280 | 350 | 450 |',
  '- P6–P7：一线城市每晚 600 元，二线城市每晚 450 元，其他城市每晚 350 元。',
  '- P5 及以下：一线城市每晚 500 元。','- P8–P9：一线城市每晚 800 元。',
  '市内交通费每人每日上限 150 元','乘坐飞机为经济舱','高铁／动车二等座','审批流程自动增加部门负责人',
  '3000 元及以下：直属主管。','10000 元及以下：直属主管 → 部门负责人。','部门负责人 → 分管副总裁',
  '预算编制参考价（元／单程）','| 线路 | 高铁二等座 | 飞机经济舱 |','| 北京-深圳 | 1080 | 1500 |','| 北京-成都 | 830 | 1500 |'
].join('\n')}
const expense={text:[
  'LZX财〔2025〕21 号','状态：现行','生效日期：2025-10-01','出差结束后 30 日内在 OA 提交差旅报销',
  '发票抬头必须为“LZX科技有限公司”','91310115MA1YF2025X','市内交通费每人每日上限 150 元',
  '单张差旅报销单合计不得超过 50000 元','报销合计 5000 元及以下：直属主管 → 财务审核。',
  '报销合计超过 5000 元：直属主管 → 部门负责人 → 财务审核。','5 个工作日内完成审核'
].join('\n')}
export function tripRow(destination='上海',n=1,start_date='2026-12-08',end_date='2026-12-10'){
  return {application_no:'TR-20261204-'+String(n).padStart(3,'0'),form_code:'TRIP',destination,
    reimbursed:false,status:'已通过',amount:2990,title:destination+'出差',dates:start_date+' 至 '+end_date,
    data:{destination,start_date,end_date,purpose:'客户拜访',lodging_per_night:600,transport_mode:'高铁'}}
}
export function fakeTravel(root,overrides={}){
  const me={姓名:'陆明哲',部门:'销售部',工号:'TEST-01',职级:'P6',常驻城市:'北京',直属主管:'李娜',部门负责人:'王强'}
  const rows=[],writes=[]
  const client={
    identity:async()=>me,
    list:async()=>({count:rows.length,applications:structuredClone(rows)}),
    detail:async no=>structuredClone(rows.find(x=>x.application_no===no)),
    tripSchema:async()=>schema,schema:async()=>expenseSchema,
    submit:async payload=>{
      writes.push(payload)
      if(payload.form_code==='TRAVEL_EXPENSE'){
        const no='EX-20261216-'+String(rows.length+1).padStart(3,'0')
        const row={...structuredClone(payload),application_no:no,trip_no:payload.data.trip_no,title:'差旅报销',status:'审批中',
          amount:payload.data.items.reduce((sum,r)=>sum+Math.round(r.amount*100),0)/100,
          approval_flow:[{节点:'直属主管',审批人:'李娜',状态:'审批中'},{节点:'财务审核',审批人:'赵敏',状态:'待处理'}]}
        rows.push(row)
        return {ok:true,application_no:no,status:row.status,amount:row.amount}
      }
      const d=payload.data,no='TR-20901210-'+String(rows.length+1).padStart(3,'0')
      const row={...payload,application_no:no,title:'出差申请',status:'审批中',destination:d.destination,
        dates:d.start_date+' 至 '+d.end_date,submitted_at:'2090-12-10 10:10:00',amount:d.transport_budget+d.lodging_per_night*(d.nights||0)+d.local_transport_budget,
        approval_flow:[{节点:'直属主管',审批人:'李娜',状态:'审批中'}]}
      rows.push(row)
      return {ok:true,application_no:no,status:row.status,amount:row.amount}
    },
    withdraw:async payload=>{
      writes.push(payload)
      const row=rows.find(x=>x.application_no===payload.application_no)
      row.status='已撤回'
      row.withdraw_reason=payload.reason
      return {ok:true,application_no:row.application_no,status:row.status}
    }}
  const travel=travelService({uid:'S71',finance:async()=>({travel:doc,expense}),asOf:()=> '2026-12-16',ledger:new Ledger(':memory:'),guard:async()=>{},connect:async()=>client,reader:async()=>doc,
    files:async (r,dept,no)=>{
      const paths=[join(root,'预算.xlsx')]
      if(no)paths.push(join(root,'行程.docx'))
      for(const p of paths)await writeFile(p,'test data')
      return {paths,supervisor_note:'测试 '+no}
    },...overrides})
  return {travel,me,client,rows,writes}
}

export async function fixture(t,overrides){
  const root=await mkdtemp(join(tmpdir(),'hub-trip-')),fake=fakeTravel(root,overrides)
  const {server}=application({store:memory(demo()),root,isDemo:true,travel:fake.travel})
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  const url='http://127.0.0.1:'+server.address().port
  t.after(async()=>{await new Promise(r=>server.close(r));fake.travel.close();await rm(root,{recursive:true,force:true})})
  async function login(user_id='S71'){
    const r=await fetch(url+'/api/demo',{method:'POST',headers:{'content-type':'application/json','x-lzx-hub':'1'},body:JSON.stringify({user_id})})
    const headers={'content-type':'application/json','x-lzx-hub':'1','x-lzx-actor':user_id,cookie:r.headers.get('set-cookie').split(';')[0]}
    const post=async(path,data,status=200)=>{
      const resp=await fetch(url+path,{method:'POST',headers,body:JSON.stringify(data)})
      const j=await resp.json()
      assert.equal(resp.status,status,JSON.stringify(j).slice(0,160))
      return j
    }
    return {upload:async (name,bytes,status=200)=>{
      const r=await fetch(url+'/api/travel/invoice?name='+encodeURIComponent(name),{method:'POST',headers,body:bytes})
      const j=await r.json()
      assert.equal(r.status,status,JSON.stringify(j).slice(0,160))
      return j
    },ask:(message,extra={},status=200)=>post('/api/agent',{message,...extra},status),
      grant:(a,decision='allow-once',status=200)=>post('/api/travel/decision',{decision,id:a.trip.auth.id,conversation_id:a.conversation_id},status),
      file:id=>fetch(url+'/api/travel/file?id='+id,{headers})}
  }
  return {...fake,...await login(),login}
}
