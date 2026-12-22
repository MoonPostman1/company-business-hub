import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdir,mkdtemp,rm,readFile,stat,chmod,symlink,writeFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {demoModels} from '../model-settings.mjs'
import {chatModels} from '../chat-models.mjs'
import {workspace,callsFor} from './agent-fixture.mjs'
import {application} from '../server.mjs'
import {memory} from '../store.mjs'
import {demo} from '../seed.mjs'
import {hash} from '../core.mjs'

const endpoint='/api/model-settings'
const owner={'x-lzx-actor':'B71'}
const action=(action,key,provider='deepseek')=>({action,provider,key})
const first='fixture-first-only',second='fixture-second-only'
async function setup(t,settings={}){
  await mkdir('.tmp',{recursive:true})
  const home=await mkdtemp('.tmp/models-test-')
  t.after(()=>rm(home,{recursive:true,force:true}))
  const load=()=>demoModels({home,env:{},...settings})
  const modelSettings=await load()
  const w=await workspace(t,'B71',{modelSettings})
  return {...w,modelSettings,load,home,file:join(home,'.local/share/lzx-work/config/hub-models/deepseek.key'),
    settings:(data,status=200,headers=owner)=>w.request(endpoint,data,status,headers)}
}
function intercept(t,respond){
  const real=globalThis.fetch,calls=[]
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(String(url).startsWith('http://127.0.0.1:'))return real(url,options)
    calls.push({url,options})
    return respond(JSON.parse(options.body),options)
  })
  return calls
}
const reply=message=>Response.json({choices:[{message}]})

test('空白安装能配置两家，保存即时用于既有对话，重启沿用，移除后可回到本地',async t=>{
  const w=await setup(t)
  const calls=intercept(t,body=>reply(body.messages.some(m=>m.role==='tool')?{content:'已核对。'}:callsFor(['balance'])))
  const state=()=>w.request('/api/state')
  assert.equal((await state()).defaultProvider,'local')
  assert.deepEqual((await w.settings()).providers.map(x=>x.source),['empty','empty'])
  const before=await w.ask('我的待办')
  const saved=await w.settings(action('save',first))
  assert.equal(saved.defaultProvider,'deepseek')
  assert.equal(calls.length,0)
  const after=await w.ask('我的调休余额',{conversation_id:before.conversation_id})
  assert.equal(after.provider,'deepseek')
  assert.equal(after.conversation_id,before.conversation_id)
  assert.equal(calls[0].options.headers.Authorization,'Bearer '+first)
  assert.equal((await stat(w.file)).mode&0o777,0o600)
  assert.equal((await stat(join(w.file,'..'))).mode&0o777,0o700)
  await w.settings(action('save',second))
  await w.settings(action('save',first,'aihubmix'))
  const reloaded=await w.load()
  assert.equal(reloaded.choose({provider:'deepseek'}).key,second)
  assert.equal(reloaded.choose({provider:'aihubmix'}).key,first)
  assert.equal((await state()).modelOptions.length,3)
  assert.doesNotMatch(JSON.stringify([saved,await state(),await w.settings(),await w.thread(after.conversation_id),await w.store.audit()]),/fixture-(first|second)-only/)
  await w.settings(action('remove'))
  assert.equal((await state()).defaultProvider,'local')
  await w.settings(action('remove',undefined,'aihubmix'))
  assert.equal((await w.load()).publicInfo.aiReady,false)
  await assert.rejects(stat(w.file),{code:'ENOENT'})
  assert.equal((await w.store.audit()).length,0)
})
test('验证连接只能请求指定提供商，失败不改密钥，不转发密钥、回复、业务或错误正文',async t=>{
  const w=await setup(t)
  let code=200
  const calls=intercept(t,()=>code===200?reply({content:'Response '+first}):new Response(second,{status:code}))
  const data=await w.settings({...action('test',first,'aihubmix'),url:'https://test.invalid',messages:['内部业务']})
  assert.deepEqual(data,{ok:true})
  assert.equal(calls[0].url,chatModels.aihubmix.url)
  assert.equal(calls[0].options.redirect,'error')
  assert.deepEqual(JSON.parse(calls[0].options.body).messages,[{role:'user',content:'Reply OK.'}])
  assert.equal((await w.load()).publicInfo.aiReady,false)
  await w.settings(action('save',first))
  code=401
  const fail=await w.settings(action('test',second),422)
  assert.match(fail.error,/401/)
  assert.doesNotMatch(fail.error,/fixture/)
  assert.equal(w.modelSettings.choose({}).key,first)
  code=200
  await w.settings(action('test'))
  assert.equal(calls.at(-1).options.headers.Authorization,'Bearer '+first)
  assert.equal(calls.at(-1).url,chatModels.deepseek.url)
  assert.equal(calls.length,3)
})
test('设置仅限本机演示管理身份，拒绝跨站、过期身份和非法参数',async t=>{
  const w=await setup(t)
  const input=action('save',first)
  await w.settings(input,403,{...owner,origin:'https://other.invalid'})
  await w.settings(input,403,{})
  await w.settings(action('test','bad\nvalue'),400)
  await w.settings(action('save',''),400)
  await w.settings(action('save',first,'__proto__'),400)
  await w.settings(action('save',first,'../../outside'),400)
  await w.settings(action('save','x'.repeat(2049)),413)
  await w.login('I71')
  assert.equal((await w.request('/api/state')).canManageModels,false)
  await w.settings(input,409)
  await w.settings(input,403,{'x-lzx-actor':'I71'})
  await w.settings(undefined,403,{'x-lzx-actor':'I71'})
  await w.request('/api/logout',{})
  await w.settings(input,401)
  assert.equal((await w.load()).publicInfo.aiReady,false)
})
test('企业账号即便是老板也只读取部署配置，不能使用演示密钥接口',async t=>{
  const {modelSettings}=await setup(t)
  await modelSettings.update(action('save',first))
  const {server}=application({store:memory(demo()),modelSettings,accounts:[{id:'B71',token_sha256:hash('test-login')}]})
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  t.after(()=>new Promise(r=>server.close(r)))
  const url='http://127.0.0.1:'+server.address().port
  const headers={...owner,'content-type':'application/json','x-lzx-hub':'1'}
  const login=await fetch(url+'/api/login',{headers,method:'POST',body:JSON.stringify({user_id:'B71',token:'test-login'})})
  headers.cookie=login.headers.get('set-cookie').split(';')[0]
  const state=await (await fetch(url+'/api/state',{headers})).json()
  assert.equal(state.aiReady,false)
  assert.equal(state.canManageModels,false)
  assert.equal((await fetch(url+endpoint,{headers,method:'POST',body:JSON.stringify(action('save',second))})).status,403)
  assert.equal(modelSettings.choose({}).key,first)
})
test('启动环境优先，移除界面配置时恢复原配置，绝不覆盖原文件',async t=>{
  const local={DEEPSEEK_API_KEY:first},env={AIHUBMIX_API_KEY:second}
  const w=await setup(t,{env,local})
  assert.deepEqual((await w.settings()).providers.map(x=>x.source),['legacy','environment'])
  await w.settings(action('save',first,'aihubmix'),403)
  await w.settings(action('remove',undefined,'aihubmix'),403)
  await w.settings(action('save',second))
  assert.equal((await w.load()).choose({}).key,second)
  assert.equal((await w.settings()).providers[0].restoresLegacy,true)
  await w.settings(action('remove'))
  assert.equal((await w.load()).choose({}).key,first)
  assert.equal(local.DEEPSEEK_API_KEY,first)
})
test('权限过宽或被替换为符号链接时不加载密钥，不跟随链接写入',async t=>{
  const w=await setup(t)
  await w.settings(action('save',first))
  await chmod(w.file,0o644)
  assert.equal((await w.load()).publicInfo.aiReady,false)
  await rm(w.file)
  const target=join(w.home,'separate.key')
  await writeFile(target,second,{mode:0o600})
  await symlink(resolve(target),w.file)
  assert.equal((await w.load()).publicInfo.aiReady,false)
  await w.settings(action('save',first))
  assert.equal(await readFile(target,'utf8'),second)
})
