import test from 'node:test'
import assert from 'node:assert/strict'
import {rules,oa,allowed,scopedRegistry,denyReason,resolveRole,validate,limits,verifiedSources} from './fixtures/access.js'
import {readFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {profile} from '../hub/harness/profile.mjs'
import {teamFor} from '../hub/harness/specialists.mjs'
import {chatConfig} from '../hub/chat-models.mjs'
import {catalog,isDraft} from '../hub/agent-planner.mjs'
import {demo} from '../hub/seed.mjs'
import {view} from '../hub/business.mjs'

const child={origin:'subagent',parentSession:'parent',delegationDepth:1}
test('主依据有效时丢弃无文号附加材料，不能拼接两份原文的出处',()=>{
  const valid={title:'《差旅规定》',number:'财〔2025〕1 号',clause:'第四条 费用'}
  const docs=['差旅规定 财〔2025〕1号 第四条','另一份材料 财〔2025〕2号 第五条']
  assert.deepEqual(verifiedSources([valid,{...valid,number:null},{...valid,clause:'第五条'}],docs),[valid])
  assert.deepEqual(verifiedSources([{...valid,number:'财〔2025〕2号'}],docs),[])
  assert.deepEqual(verifiedSources([valid],[]),[])
})
test('按子任务限制检索次数，最后一次已预留调用仍可完成',()=>{
  const budget=limits(),agent={},other={}
  const registry=scopedRegistry(()=>'policy',budget.available)
  const search={name:'weknora_search'}
  registry.include({get:n=>n===search.name?search:undefined})
  for(let i=0;i<2;i++) assert.ok(budget.take(agent,search.name))
  assert.deepEqual(registry.getAll(agent),[])
  assert.equal(registry.get(search.name,agent),search)
  assert.equal(budget.take(agent,search.name),false)
  assert.ok(budget.take(other,search.name))
  budget.reset(agent)
  assert.ok(budget.take(agent,search.name))
})
test('入口只允许主助手，子角色必须属于父会话且只有一层',()=>{
  assert.equal(resolveRole('lead',{}),'lead')
  for(const role of ['policy','approval']){
    assert.equal(resolveRole(role,child),role)
    assert.equal(resolveRole(role,{}),undefined)
    assert.equal(resolveRole(role,child,2),undefined)
    assert.equal(resolveRole(role,{...child,delegationDepth:2}),undefined)
    assert.equal(resolveRole(role,{...child,parentSession:null}),undefined)
  }
  assert.equal(resolveRole('lead',child),undefined)
  assert.equal(resolveRole('standard',{}),undefined)
})
test('动态工具注册只暴露各自的清单，重连后不会捡到新增工具',()=>{
  const registry=scopedRegistry(agent=>agent?.role)
  const extra=['bash','read','web_search','run_code','subagent_fork',oa+'submit_application',oa+'withdraw_application']
  const tools=new Map([...Object.values(rules).flat(),...extra].map(name=>[name,{name}]))
  registry.include({get:name=>tools.get(name)})
  tools.set('future_write',{name:'future_write'})
  for(const [role,list] of Object.entries(rules)){
    assert.deepEqual(registry.getAll({role}).map(t=>t.name),list)
    for(const [name,def] of tools) assert.equal(registry.get(name,{role}),list.includes(name)?def:undefined)
    for(const name of extra) assert.ok(denyReason(role,name,{},true))
  }
  assert.deepEqual(registry.getAll(),[])
  assert.ok(!allowed('constructor','bash'))
  assert.equal(allowed('approval','subagent'),false)
  assert.equal(allowed('lead','weknora_search'),false)
  assert.equal(allowed('policy',oa+'whoami'),false)
})
test('身份核实之前不委派，缺少角色或指定未经允许的角色时拒绝',()=>{
  assert.equal(denyReason('lead',oa+'whoami',{},false),undefined)
  for(const role of ['policy','approval']){
    const args={agent_preset:role}
    assert.ok(denyReason('lead','subagent',args,false))
    assert.equal(denyReason('lead','subagent',args,true),undefined)
  }
  for(const id of [undefined,'lead','standard','other'])assert.ok(denyReason('lead','subagent',{agent_preset:id},true))
})
test('查单只接受本人列表内的单号，限制表单和季度',()=>{
  const check=(n,p)=>denyReason('approval',oa+n,p,true,new Set(['TR-1']))
  assert.ok(check('get_application',{application_no:'TR-2'}))
  assert.equal(check('get_application',{application_no:'TR-1'}),undefined)
  assert.ok(check('get_form_schema',{form_code:'LEAVE'}))
  assert.ok(check('list_my_applications',{form_code:'SEAL'}))
  assert.equal(check('get_form_schema',{form_code:'TRAVEL_EXPENSE'}),undefined)
  assert.ok(check('query_expense_stats',{quarter:'2026Q5'}))
  assert.equal(check('query_expense_stats',{quarter:'2026Q3'}),undefined)
})
test('制度结论需有原文读取记录和出处，审批查询不得伪造回执',()=>{
  const policy={state:'done',conclusion:'依据',sources:[{title:'规定',number:'文号',clause:'条款'}]}
  const tools=new Set(['weknora_search'])
  assert.equal(validate('policy',policy,tools),false)
  tools.add('weknora_read_document')
  assert.equal(validate('policy',policy,tools),true)
  assert.equal(validate('policy',{...policy,sources:[]},tools),false)
  const inquiry={state:'done',result:{count:0}}
  assert.equal(validate('approval',inquiry,tools),false)
  tools.add(oa+'list_my_applications')
  assert.equal(validate('approval',inquiry,tools),true)
  assert.equal(validate('approval',{...inquiry,receipt:{id:'x'}},tools),false)
  assert.equal(validate('approval',null,tools),false)
})
test('运行配置保持主子预设、单层委派和工具隔离',()=>{
  const home=profile()
  try{
    const cfg=readFileSync(join(home,'profiles/work/cordis.patch.yml'),'utf8')
    const plugins=JSON.parse(cfg)[0].insert.map(p=>p.id)
    assert.ok(plugins.includes('work')&&plugins.includes('agent-loop'))
    assert.doesNotMatch(cfg,/yf_[A-Za-z0-9_-]{16,}|bash|web-search|subagent|mcp-server|http-server/)
    const now=Date.now(),s=demo(now)
    for(const u of s.users){
      const tools=catalog(u,view(s,u.id,now))
      const team=teamFor(tools)
      assert.equal(team.length,8)
      for(const {tools:list} of team)for(const tool of list){
        assert.ok(tools.includes(tool))
        assert.ok(!isDraft(tool.function.name))
        assert.ok(!['delegate','confirm','planWork'].includes(tool.function.name))
      }
    }
  }finally{rmSync(home,{recursive:true,force:true})}
})
test('草稿查询需要同时覆盖原单和关联报销，普通查单仍可筛选',()=>{
  for(const filter of [{form_code:'TRIP'},{status:'已通过'}]){
    assert.ok(denyReason('approval',oa+'list_my_applications',filter,true,null,true))
    assert.equal(denyReason('approval',oa+'list_my_applications',filter,true),undefined)
  }
  assert.equal(denyReason('approval',oa+'list_my_applications',{},true,null,true),undefined)
})
test('补票改单也必须重新查询原单详情，不能拿列表充当超标审批依据',async()=>{
  const {draftSequence}=await import('./fixtures/access.js')
  const gate=record=>draftSequence(oa+'get_form_schema',{form_code:'TRAVEL_EXPENSE'},record,'trip-b')
  const row={form_code:'TRIP',status:'已通过',destination:'上海',reimbursed:false}
  const rows=[{...row,application_no:'trip-a'},{...row,application_no:'trip-b'}]
  assert.match(gate(undefined),/list_my_applications/)
  assert.match(gate({rows}),/get_application/)
  assert.match(gate({rows,details:new Map([['trip-a',{}]])}),/trip-b/)
  assert.equal(gate({rows,details:new Map([['trip-b',{}]])}),undefined)
})

test('办公助手只列出用户配置的模型，选择模型不会改变可用工具',()=>{
  const {choose,publicInfo}=chatConfig({deepseekKey:'fake-a',aiKey:'fake-b'})
  assert.equal(choose({}).provider,'deepseek')
  assert.deepEqual(publicInfo.modelOptions.map(r=>r[0]),['deepseek','aihubmix','local'])
  assert.equal(choose({provider:'aihubmix'}).key,'fake-b')
  assert.deepEqual(choose({provider:'local'}),{provider:'local'})
  assert.throws(()=>choose({provider:'https://example.org'}))
  assert.doesNotMatch(JSON.stringify(publicInfo),/fake-/)
  assert.throws(()=>chatConfig({}).choose({provider:'deepseek'}))
})
