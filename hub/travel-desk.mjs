import {randomUUID} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {existsSync} from 'node:fs'
import {check,permit,hash} from './core.mjs'
import {reportIntent,ReportError} from './oa/statistics.js'
import {Reports,fetchReport} from './oa/reports.js'

// Read existing personal originals in place. New uploads still only hold fields
// for this login. Neither a model nor a request may supply a vault owner or path.
export function invoiceArchive(path,key){
  return id=>{
    if(!key||!existsSync(path))return id?null:[]
    const db=new DatabaseSync(path,{readOnly:true})
    try{
      const owner=hash(key)
      if(id)return db.prepare('SELECT name,bytes FROM files WHERE owner=? AND id=?').get(owner,id)
      return db.prepare('SELECT id,name FROM files WHERE owner=? ORDER BY rowid DESC LIMIT 80').all(owner)
    }finally{db.close()}
  }
}

export async function quarterlyReport(q,thread,session,u,travel,signal){
  if(!travel?.statistics||!/差旅|各部门|季度|20\d\dQ[1-4]|费用(?:汇报|分析|统计)/i.test(q)&&!thread.report?.last&&!thread.report?.waiting)return
  if(/项目|公司公共|公司经营|公司收支|应收|仓库/.test(q))return
  const history=thread.report??={}
  const intent=reportIntent(q,history)
  if(!intent)return
  if(u.id!==travel.uid)return {reply_to_user:'季度差旅统计仅限已绑定的个人身份。请切换后查询。',permission_passed:false}
  if(intent.error)return {reply_to_user:intent.error}
  if(!intent.quarter){
    history.waiting=intent.write?'ppt':'query'
    return {reply_to_user:'请告诉我要查询的年份和季度，例如 2026Q3。'}
  }
  try{
    const {result,file}=await travel.statistics(u,intent,history,signal)
    thread.report={last:intent.quarter,revision:result.revision}
    const reply_to_user=[result.title,result.subtitle,'实际 '+result.total.actual+' 元，预算 '+result.total.budget+' 元。',
      ...result.facts,...result.top.map(r=>r.name+' 超支 '+r.delta+' 元'),result.advice].join('\n')
    if(!file)return {reply_to_user}
    const files=session.tripFiles??=new Map()
    const id=randomUUID()
    for(const [k,v] of files)if(v.expires<Date.now())files.delete(k)
    const reports=[...files].filter(([,x])=>x.bytes)
    if(reports.length>=8)files.delete(reports[0][0])
    files.set(id,{...file,expires:Date.now()+3600000})
    return {reply_to_user,quarterly:id}
  }catch(err){
    delete thread.report
    if(err instanceof ReportError)return {reply_to_user:err.message}
    return {reply_to_user:'无法核实本人身份、季度数据或文件版本。请检查 OA 连接与统计权限后重查。'}
  }
}
export function statisticsService(connect){
  const inflight=new Map()
  return async(u,intent,history,signal)=>{
    permit(u.name&&u.dept)
    const abort=AbortSignal.timeout(25000)
    const bounded=signal?AbortSignal.any([abort,signal]):abort
    const client=await connect(bounded)
    const me=await client.identity()
    check(me?.工号&&me.姓名===u.name&&me.部门===u.dept&&!me.error&&me.ok!==false,'身份不一致')
    const service=new Reports(undefined,(q,s)=>fetchReport(q,s,async()=>({identity:async()=>me,stats:x=>client.stats(x)})))
    service.inflight=inflight
    return service.execute(intent.quarter,intent.write,history.last===intent.quarter?history.revision:null,bounded)
  }
}
