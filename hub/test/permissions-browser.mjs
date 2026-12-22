// Replay the workbook in an isolated UI. Never point this at a live workspace:
// a 21-conversation batch would evict the user's older chats.
import {chromium} from 'playwright-core'
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {application} from '../server.mjs'
import {memory} from '../store.mjs'
import {demo} from '../seed.mjs'
import {time} from '../core.mjs'
import {fakeTravel} from './travel-fixture.mjs'
import {cases,checkTurn} from './permission-cases.mjs'

const now=()=>time('2026-12-17T11:30')
const store=memory(demo(now())),before=await store.read()
const out=process.argv[2]
if(out)await mkdir(out,{recursive:true})
await mkdir('.tmp',{recursive:true})
const root=await mkdtemp('.tmp/permission-')
let external=0,connections=0
const travel=fakeTravel(root,{connect:async()=>{connections++;throw Error('OA must not be opened')}}).travel
const {server}=application({store,root,isDemo:true,now,travel,deepseekKey:'test-no-external-access'})
const original=globalThis.fetch
globalThis.fetch=async()=>{external++;throw Error('No external requests during replay')}
let browser
try{
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  browser=await chromium.launch({channel:'chrome',headless:true})
  const page=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN'})
  page.setDefaultTimeout(6000)
  const errors=[],ids=new Map(),results=[],writes=[]
  page.on('pageerror',err=>errors.push(err.message))
  page.on('request',r=>{
    const path=new URL(r.url()).pathname
    if(r.method()==='POST'&&!['/api/agent','/api/demo'].includes(path))writes.push(path)
  })
  await page.goto('http://127.0.0.1:'+server.address().port+'/#chat')
  await page.click('[data-do="profile"].demo')
  await page.click('.profiles [data-id="I71"]')
  await page.locator('.profile strong',{hasText:'苏航'}).waitFor()
  await page.click('nav [data-page=attendance]')
  const vacation=page.locator('section.panel').filter({has:page.locator('h3',{hasText:'我的假期'})})
  const balanceUI=await vacation.innerText()
  assert.match(balanceUI,/可用调休\s*11 小时.*冻结 0 小时[\s\S]*可用年假\s*40 小时/)
  if(out)await vacation.screenshot({path:join(out,'balance.png')})
  await page.click('nav [data-page=chat]')
  assert.equal(await page.locator('#ai').inputValue(),'deepseek')
  for(const row of cases){
    const [group,turn]=row.turn.split('.')
    if(turn==='1')await page.click('aside [data-do=newChat]')
    const start=performance.now()
    await page.fill('#chat textarea',row.question)
    const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/agent')),page.click('#chat [type=submit]')])
    const input=response.request().postDataJSON()
    assert.equal(input.message,row.question)
    assert.equal(input.provider,'deepseek')
    assert.equal(input.new_turn,turn==='1')
    assert.equal(response.status(),200)
    const reply=await response.json()
    if(turn==='1')ids.set(group,reply.conversation_id)
    assert.equal(reply.conversation_id,ids.get(group),row.id)
    const bubble=page.locator('.thread .bubbleline:not(.right)').last()
    await page.waitForFunction(text=>Array.from(document.querySelectorAll('.thread .bubbleline:not(.right) .utter')).at(-1)?.textContent===text,reply.reply_to_user)
    const elapsed=Math.round(performance.now()-start)
    assert.equal(await page.locator('.thread .bubbleline:not(.right)').count(),Number(turn))
    const shown=await bubble.locator('.utter').innerText()
    const controls=await bubble.locator('button:visible, a:visible').allTextContents()
    const ui=await bubble.innerText()
    assert.equal(shown,reply.reply_to_user)
    assert.doesNotMatch(ui,/切换到|允许一次|确认办理|打开表单|先建档|正在核对|打开定位/)
    assert.equal(await page.locator('.thread [data-do=tripSwitch], .thread [data-do=confirm], .trip-card, dialog[open]').count(),0)
    checkTurn(row.id,{...reply,reply_to_user:shown})
    assert.equal(reply.mode,'local')
    results.push({...row,answer:shown,controls,elapsed,action:reply.action,mode:reply.mode})
    console.log(row.id,row.turn,reply.action,controls.join('/'),elapsed+'ms')
    if(out&&['S2','T4','M1','M3','P4','A1'].includes(row.id))await bubble.screenshot({path:join(out,row.id+'.png')})
  }
  assert.deepEqual(errors,[])
  assert.equal(new Set(ids.values()).size,21)
  assert.deepEqual(writes,[])
  assert.equal(external,0)
  assert.equal(connections,0)
  assert.deepEqual(await store.read(),before)
  assert.deepEqual(await store.audit(),[])
  const run={at:new Date().toISOString(),actor:'I71',browser:browser.version(),sessions:ids.size,balanceUI,external,connections,writes,results}
  if(out)await writeFile(join(out,'replay.json'),JSON.stringify(run,null,2)+'\n')
  console.log(ids.size+' sessions, '+results.length+' replies, no external fetch, OA, preview or ledger writes')
}finally{
  globalThis.fetch=original
  if(browser)await browser.close()
  await new Promise(r=>server.close(r))
  travel.close()
  await rm(root,{recursive:true,force:true})
}
