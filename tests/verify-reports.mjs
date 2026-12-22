import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {oaConfig} from '../hub/installation.mjs'
import {parseEnv} from 'node:util'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {connectOA} from '../hub/oa/oa-client.js'
import {fetchReport,buildReport} from '../hub/oa/reports.js'
const env=parseEnv(await readFile(oaConfig(),'utf8'))
const result=await fetchReport('2026Q3',null,async()=>{
  const {identity,stats}=await connectOA(null,env)
  return {identity,stats}
})
const {data:a}=result
assert.deepEqual(a.top.map(r=>[r.name,r.delta/100]),[['销售部',52000],['市场部',28000],['实施交付部',15000]])
assert.equal(a.leading,9500000)
assert.equal(a.total.delta,a.gross-a.offset)
const dir=await mkdtemp(join(tmpdir(),'lzx-a06-'))
try{
  const file=await buildReport(result)
  file.path=join(dir,file.name)
  await writeFile(file.path,file.bytes)
  const unzip=(...args)=>execFileSync('/usr/bin/unzip',args,{encoding:'utf8'})
  const slides=unzip('-Z1',file.path).split('\n').filter(f=>/^ppt\/slides\/slide\d+\.xml$/.test(f))
  assert.equal(slides.length,1+Math.ceil(a.rows.length/7))
  const xml=unzip('-p',file.path,...slides)
  assert.ok(xml.includes('<a:tbl>')&&xml.includes('2026Q3')&&xml.includes('财务部'))
  for(const text of ['销售部','52,000','市场部','28,000','实施交付部','15,000','95,000'])assert.ok((xml+notes).includes(text))
  const notes=unzip('-p',file.path,'ppt/notesSlides/notesSlide1.xml')
  assert.ok(notes.includes('OA 部门差旅费用统计'))
  console.log('A06 通过，季度、超支排名、可编辑表格、来源和页数已核实。')
}finally{await rm(dir,{recursive:true,force:true})}
