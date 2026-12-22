import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {homedir,tmpdir} from 'node:os'
import {mkdir,mkdtemp,lstat,readFile,rm,writeFile} from 'node:fs/promises'
import {today} from './expense.js'
import {reference} from './issuer.js'
import {ownDetail,readOwner,requireFact,isTrip} from './oa-records.js'
import {estimate,tripSignature} from './trip.js'
const output=process.env.LZX_REPORT_DIR||process.env.YUNFAN_REPORT_DIR||join(import.meta.dirname,'../../LZXWork产出')

const exec=promisify(execFile)
export function noteFor(r,number,status){
  const d=r.data
  const suffix='，预算 '+r.budget.total+' 元，单号 '+number+'。'+(status==='审批中'?'请在 OA 查看审批进度。':'已通过审批，请知悉。')+'——'+r.applicant
  const prefix='主管您好，我计划 '+d.start_date+' 至 '+d.end_date+' 赴'+d.destination+'，'
  const max=120-Array.from(prefix+suffix).length
  if(max<4)return
  const purpose=Array.from(d.purpose)
  return prefix+(purpose.length<=max?d.purpose:purpose.slice(0,max-1).join('')+'…')+suffix
}
export async function buildTripFiles(review,department,number='',status='',dir=output,signal){
  const safe=s=>typeof s==='string'&&/^[\p{L}\p{N} ·_-]{1,40}$/u.test(s)
  requireFact(safe(review.applicant)&&safe(department)&&review.state==='trip_ready'&&review.days<=366&&
    (!number||isTrip(number)&&['审批中','已通过'].includes(status)),'申请或署名不完整，暂不能生成文件。')
  const data={review,department,number,status,citation:reference(review.policy.source.number)}
  const runtime=join(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies')
  const temp=await mkdtemp(join(tmpdir(),'lzx-trip-'))
  try{
    await writeFile(join(temp,'trip.json'),JSON.stringify(data),{mode:0o600})
    const opts={cwd:temp,signal:signal??undefined,timeout:60000,env:{HOME:homedir(),LANG:'zh_CN.UTF-8',
      TMPDIR:tmpdir(),PATH:'/usr/bin:/bin',RUNTIME_NODE_MODULES:join(runtime,'node/node_modules')}}
    await exec(join(runtime,'node/bin/node'),[fileURLToPath(new URL('./trip-budget.mjs',import.meta.url))],opts)
    await exec(join(runtime,'python/bin/python3'),['-I',fileURLToPath(new URL('./trip-itinerary.py',import.meta.url))],opts)
    await mkdir(dir,{mode:0o700,recursive:true})
    requireFact((await lstat(dir)).isDirectory(),'产出目录不可用。')
    const paths=[]
    const items=[['budget.xlsx',number?'出差预算':'出差预算草稿','xlsx']]
    if(number)items.push(['itinerary.docx','出差行程单','docx'])
    for(const [filename,label,ext] of items){
      const bytes=await readFile(join(temp,filename))
      const stem='LZX_'+today().replaceAll('-','')+'_'+label+'_'+review.applicant
      for(let i=1;;i++){
        signal?.throwIfAborted()
        const file=join(dir,stem+(i===1?'':'_'+i)+'.'+ext)
        try{await writeFile(file,bytes,{flag:'wx',mode:0o600});paths.push(file);break}
        catch(e){if(e.code!=='EEXIST'||i>=999)throw e}
      }
    }
    return {paths,...(number?{supervisor_note:noteFor(review,number,status)}:{})}
  }finally{await rm(temp,{recursive:true,force:true})}
}
export async function regenerate(gate,number,signal){
  const client=await gate.connect(signal)
  const owner=await readOwner(client)
  const detail=await ownDetail(client,owner.rows,number)
  requireFact(isTrip(number)&&['审批中','已通过'].includes(detail.status),'仅支持本人审批中或已通过的出差单。')
  const [schema,doc]=await Promise.all([client.tripSchema(),gate.tripReader(signal)])
  const day=detail.submitted_at?.slice(0,10)
  requireFact(day&&/^\d{4}-\d\d-\d\d$/.test(day),'无法核实提交日期。')
  const data=Object.fromEntries(Object.entries(detail.data).filter(([,v])=>v!=null))
  if(data.over_standard_reason)data.over_standard_reason=data.over_standard_reason.replace(/^预计每晚 [\d.]+ 元。/,'')
  const review=estimate(data,{me:owner.me,rows:[]},schema,doc,day)
  requireFact(review.state==='trip_ready'&&Math.round(detail.amount*100)===Math.round(review.budget.total*100)&&
    tripSignature(review.data,review.budget.total)===tripSignature(detail.data,detail.amount),
    '原单与当前差旅标准或申请明细无法核对，未补生成。')
  return {state:'trip_files',number,files:await gate.tripFiles(review,owner.me.部门,number,detail.status,undefined,signal)}
}
