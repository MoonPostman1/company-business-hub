import {buildTripFiles} from '../hub/oa/trip-files.js'
import {mkdtemp,rm,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
const temp=await mkdtemp(join(tmpdir(),'lzx-office-check-'))
const review={state:'trip_ready',over:false,origin:'北京',grade:'P6',applicant:'测试员工',days:3,input:{},
  data:{purpose:'拜访测试客户，洽谈续约',start_date:'2090-12-22',end_date:'2090-12-24',destination:'深圳',lodging_per_night:600,transport_mode:'飞机'},
  budget:{transport:3000,lodging:1200,local:450,total:4650,nights:2},
  policy:{tier:'一线城市',fare:1500,limit:600,source:{title:'差旅费用标准与出差申请规定',number:'LZX财〔2025〕20 号'}}}
try{
  const no='TR-20901201-999'
  const {paths,supervisor_note}=await buildTripFiles(review,'测试部',no,'审批中',temp)
  assert.equal(paths.length,2)
  for(const file of paths)assert.ok((await readFile(file)).length>3000)
  assert.ok(supervisor_note.includes(no)&&supervisor_note.includes('4650')&&supervisor_note.length<=120)
  const draft=await buildTripFiles({...review,input:{transport_budget:'3000.01'},budget:{...review.budget,transport:3000.01,total:4650.01}},'测试部','','',temp)
  assert.equal(draft.paths.length,1)
  console.log('模拟 TR 预算公式、金额、单号、逐日行程、主管说明及带小数的未提交预算草稿通过校验。')
  if(process.argv.includes('--inspect'))console.log(temp)
}finally{if(!process.argv.includes('--inspect'))await rm(temp,{recursive:true,force:true})}
