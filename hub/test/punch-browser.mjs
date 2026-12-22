import assert from 'node:assert/strict'
import {mock} from 'node:test'
import {application} from '../server.mjs'
import {chatModels} from '../chat-models.mjs'
import {time} from '../core.mjs'
import {demo} from '../seed.mjs'
import {memory} from '../store.mjs'

// Use the real chat, session, location and confirmation endpoints. Only the
// external model and browser position are simulated.
export async function punchBrowser(browser){
  let at=time('2026-12-16T08:20')
  const store=memory(demo(at))
  const {server}=application({store,isDemo:true,now:()=>at,deepseekKey:'offline-fixture'})
  const requests=[]
  const fake=mock.method(globalThis,'fetch',async(url,opts)=>{
    requests.push({url,body:JSON.parse(opts.body)})
    if(requests.at(-1).body.messages.at(-1).content==='查询我今天的待办'){
      return new Promise((_,reject)=>opts.signal.addEventListener('abort',()=>reject(opts.signal.reason),{once:true}))
    }
    return Response.json({choices:[{message:{content:'请手动提供经纬度。\n上下文 {"action":"checkin","fields":{"kind":"签到"},"missing":["lat"]}'}}]})
  })
  const ctx=await browser.newContext({permissions:['geolocation'],geolocation:{latitude:31.23,longitude:121.47}})
  const page=await ctx.newPage()
  page.setDefaultTimeout(5000)
  const errors=[],posts=[]
  page.on('pageerror',err=>errors.push(err.message))
  page.on('request',r=>{if(r.method()==='POST')posts.push(new URL(r.url()).pathname)})
  const records=async()=>(await store.read()).clock.filter(r=>r.uid==='B71')
  const locate=page.locator('[data-do=chatLocate]')
  const ask=async text=>{
    await page.locator('#chat textarea').fill(text)
    await Promise.all([page.waitForResponse(r=>r.url().includes('/api/conversation?')),page.locator('#chat [type=submit]').click()])
    await page.getByText('正在核对…',{exact:true}).waitFor({state:'hidden'})
  }
  const finish=async()=>{
    await page.locator('.thread [data-do=confirm]').click()
    await page.locator('.thread .confirm').waitFor({state:'hidden'})
  }
  try{
    await new Promise(r=>server.listen(0,'127.0.0.1',r))
    await page.goto('http://127.0.0.1:'+server.address().port+'/')
    await ask('签到')
    assert.match(await locate.innerText(),/获取定位并核对签到/)
    await locate.click()
    await page.locator('.thread .confirm').waitFor()
    assert.equal((await records()).length,0)
    await finish()
    assert.equal((await records())[0].kind,'签到')

    at=time('2026-12-16T18:02')
    // More than eight hours later the demo browser needs a new session.
    await page.locator('#chat textarea').fill('签退')
    await page.locator('#chat [type=submit]').click()
    await page.locator('#login:has-text("登录已过期")').waitFor()
    assert.equal((await records()).length,1)
    await page.locator('#login button:has-text("重新进入")').click()
    await page.locator('#chat textarea').waitFor()
    assert.equal(requests.length,1)
    for(let i=0;i<3;i++){
      await ask('签退')
      assert.match(await locate.innerText(),/获取定位并核对签退/)
      assert.equal(await page.locator('.thread [data-name=checkin]').count(),1)
    }
    await page.reload()
    await locate.waitFor()
    assert.match(await page.locator('.punch-prompt').innerText(),/08:20/)
    assert.doesNotMatch(await page.locator('.thread').innerText(),/上下文|missing|lat|手动提供/)
    assert.equal(posts.filter(p=>p==='/api/location').length,1)
    await page.evaluate(()=>{
      const get=navigator.geolocation.getCurrentPosition.bind(navigator.geolocation)
      let denied=true
      navigator.geolocation.getCurrentPosition=(ok,fail,options)=>{
        if(denied){denied=false;fail({code:1});return}
        get(ok,fail,options)
      }
    })
    await locate.click()
    await page.locator('.punch-prompt [role=alert]:has-text("定位权限未开启")').waitFor()
    assert.match(await locate.innerText(),/重新定位/)
    assert.equal(posts.filter(p=>p==='/api/attendance/checkin').length,1)
    assert.equal((await records()).length,1)
    await page.setViewportSize({width:390,height:844})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=390))
    await ctx.setGeolocation({latitude:30.27,longitude:120.15})
    await locate.click()
    const card=page.locator('.thread .confirm')
    assert.match(await card.innerText(),/内勤 · 签退/)
    assert.match(await card.innerText(),/30\.27/)
    assert.equal(await page.locator('dialog[open]').count(),0)
    assert.equal((await records()).length,1)
    await finish()
    const out=(await records()).at(-1)
    assert.equal(out.kind,'签退')
    assert.equal(out.lat,30.27)
    assert.equal(out.stamp,'2026-12-16T18:02')
    await ask('下班打卡')
    assert.match(await page.locator('.utter').last().innerText(),/已签退.*18:02/)
    assert.equal(await locate.count(),0)
    assert.equal(posts.filter(p=>p==='/api/confirm').length,2)
    assert.equal(requests.length,5)
    assert.ok(requests.every(r=>r.url===chatModels.deepseek.url))
    assert.doesNotMatch(JSON.stringify(requests),/31\.23|121\.47|30\.27|120\.15/)
    await page.locator('#chat textarea').fill('查询我今天的待办')
    await page.locator('#chat [type=submit]').click()
    const stop=page.locator('[data-do=stopAgent]')
    await stop.waitFor()
    await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/agent/cancel')&&r.ok()),stop.click()])
    await page.locator('.utter:has-text("已停止本次处理")').waitFor()
    assert.equal(await stop.count(),0)
    assert.equal(posts.filter(p=>p==='/api/confirm').length,2)
    assert.equal((await records()).length,2)
    console.log('手机端可在原对话停止模型处理，停止不会触发确认')
    assert.deepEqual(errors,[])
    console.log('老板签到及连续三次签退、云端漏调、刷新、拒绝定位后重试、手机确认及防重通过')
  }finally{
    fake.mock.restore()
    await ctx.close()
    server.close()
  }
}
