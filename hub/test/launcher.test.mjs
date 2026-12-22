import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,existsSync,mkdtempSync,mkdirSync,rmSync,writeFileSync} from 'node:fs'
import {workRoot,oaConfig,serviceConfig,officeService} from '../installation.mjs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {DatabaseSync} from 'node:sqlite'
import {parse} from 'yaml'
import {workspace} from './agent-fixture.mjs'
import {invoiceArchive} from '../travel-desk.mjs'
import {hash} from '../core.mjs'

const root=join(import.meta.dirname,'../..')
const source=file=>readFileSync(join(root,file),'utf8')

test('首次启动等待 PostgreSQL 正式开放 TCP，初始化用的临时套接字不算就绪',()=>{
  for(const file of ['hub/compose.yml','hub/compose.app.yml']){
    const probe=parse(source(file)).services.db.healthcheck.test
    assert.deepEqual(probe.slice(0,4),['CMD','pg_isready','-h','127.0.0.1'])
  }
})

test('启动器和命令行共用一个服务，健康检查可以辨别目标运行组件',async t=>{
  assert.equal(JSON.parse(source('package.json')).scripts.start,'node hub/launch.mjs')
  assert.match(source('native/launcher/start-hub.zsh'),/exec node \.\/hub\/launch\.mjs --no-open/)
  assert.match(source('native/launcher/main.swift'),/api\/health/)
  assert.equal(existsSync(join(root,'run.mjs')),false)
  for(const file of ['native/launcher/main.swift','hub/launch.mjs','hub/public/app.js','hub/server.mjs'])
    assert.doesNotMatch(source(file),/\b309[0-4]\b|--with-oa|\brun\.mjs\b/)
  const w=await workspace(t,'I71')
  assert.deepEqual(await w.request('/api/health'),{app:'lzx-hub-v1',demo:true,engine:'harness'})
})

test('本机缺少运行组件时仍可在原会话查询，告知原因且不请求外部服务',async t=>{
  const previous=process.env.LZX_DSH_BIN
  process.env.LZX_DSH_BIN=join(root,'.tmp','absent-executable')
  t.after(()=>{if(previous===undefined)delete process.env.LZX_DSH_BIN
    else process.env.LZX_DSH_BIN=previous})
  const original=globalThis.fetch
  let calls=0
  t.mock.method(globalThis,'fetch',(url,opts)=>{
    if(!String(url).startsWith('http://127.0.0.1:')){calls++;throw Error('unexpected remote request')}
    return original(url,opts)
  })
  const w=await workspace(t,'I71',{deepseekKey:'test'})
  const a=await w.ask('我的调休余额')
  assert.equal(a.mode,'fallback')
  assert.match(a.notice,/Harness 未能启动/)
  assert.equal(a.action,'balance')
  const b=await w.ask('我的待办',{provider:'local',conversation_id:a.conversation_id})
  assert.equal(b.conversation_id,a.conversation_id)
  assert.equal(b.mode,'local')
  assert.equal(calls,0)
})

test('原发票夹按绑定身份只读访问，其他身份看不到原件或目录',t=>{
  const dir=mkdtempSync(join(tmpdir(),'invoice-archive-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const path=join(dir,'receipts.sqlite')
  const read=invoiceArchive(path,'employee-one')
  assert.deepEqual(read(),[])
  assert.equal(existsSync(path),false)
  const db=new DatabaseSync(path)
  db.exec('CREATE TABLE files(owner TEXT,id TEXT PRIMARY KEY,name TEXT,bytes BLOB)')
  const insert=db.prepare('INSERT INTO files VALUES(?,?,?,?)')
  insert.run(hash('employee-one'),'a','A.pdf',Buffer.from('file-a'))
  insert.run(hash('employee-two'),'b','B.pdf',Buffer.from('file-b'))
  db.close()
  const before=hash(readFileSync(path))
  assert.deepEqual(read().map(x=>({...x})),[{id:'a',name:'A.pdf'}])
  assert.equal(Buffer.from(read('a').bytes).toString(),'file-a')
  assert.ok(!read('b'))
  assert.deepEqual(invoiceArchive(path,'')(),[])
  assert.equal(hash(readFileSync(path)),before)
})

test('启动器、登录页、工作台和产品说明使用相同产品名',()=>{
  assert.match(source('native/launcher/Info.plist'),/CFBundleDisplayName<\/key><string>LZX Work 总启动器<\/string>/)
  assert.match(source('native/launcher/build.zsh'),/LZX Work 总启动器\.app/)
  assert.match(source('native/launcher/main.swift'),/window.title = "LZX Work 总启动器"/)
  assert.match(source('hub/public/account.js'),/登录 · LZX Work/)
  assert.match(source('hub/public/index.html'),/<title>LZX Work/)
  assert.match(source('README.md'),/<h1 align="center">公司业务中台<\/h1>/)
  assert.match(source('README.md'),/LZX Work/)
  assert.match(source('hub/README.md'),/^# LZX Work/)
})

test('新安装没有预设 OA 账号，服务地址只允许明确配置的 HTTPS 端点',()=>{
  const url='https://office.example.invalid/mcp'
  const env={LZX_OA_URL:url,LZX_OA_KEY:'synthetic'}
  assert.equal(officeService({},'OA'),undefined)
  assert.equal(officeService(env,'OA').uid,undefined)
  assert.equal(officeService({...env,LZX_OA_USER_ID:'test-seller'},'OA').uid,'TEST-SELLER')
  for(const bad of ['http://office.example.invalid/mcp',url+'?redirect=1',url+'#fragment',url+'/extra','https://user@office.example.invalid/mcp']){
    assert.equal(officeService({...env,LZX_OA_URL:bad},'OA'),undefined)
  }
})

test('新安装使用 LZX 目录，升级沿用旧配置，禁止混用不同配置里的地址和密钥',t=>{
  const home=mkdtempSync(join(tmpdir(),'lzx-home-'))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  assert.equal(workRoot(home),join(home,'.local/share/lzx-work'))
  const original=join(home,'.local/share/yunfan-work')
  mkdirSync(join(original,'config'),{recursive:true})
  const previous=join(original,'config/yunfan.env')
  writeFileSync(previous,'')
  assert.equal(workRoot(home),original)
  assert.equal(oaConfig(original),previous)
  const file=join(original,'config/lzx.env')
  writeFileSync(file,'')
  assert.equal(oaConfig(original),file)
  const env={YUNFAN_OA_URL:'one',YUNFAN_OA_KEY:'previous',LZX_KB_URL:'kb',LZX_KB_KEY:'sample'}
  assert.deepEqual(serviceConfig(env,'OA'),{url:'one',key:'previous'})
  assert.deepEqual(serviceConfig(env,'KB'),{url:'kb',key:'sample'})
  assert.equal(serviceConfig({...env,LZX_OA_URL:'two'},'OA').key,undefined)
  assert.equal(serviceConfig({...env,LZX_OA_KEY:'current'},'OA').url,undefined)
})
