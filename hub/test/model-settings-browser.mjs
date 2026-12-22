import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {preview} from '../vercel/preview.mjs'
import {chatModels} from '../chat-models.mjs'

export async function modelSettingsBrowser(page,hosted=false){
  const calls=[],original=globalThis.fetch
  globalThis.fetch=async(url,options)=>{
    calls.push({url,auth:options.headers.Authorization})
    return Response.json({choices:[{message:{content:'OK'}}]})
  }
  const open=async()=>{
    await page.click('#chat [data-do=modelSettings]')
    await page.locator('#model-settings').waitFor()
  }
  const input=page.locator('#model-secret')
  const draft=page.locator('#chat textarea')
  const compact=async(width)=>{
    await page.setViewportSize({width,height:790})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    assert.ok(await page.locator('#chat').evaluate(el=>el.scrollWidth<=el.clientWidth))
  }
  try{
    assert.equal(await page.locator('#ai').count(),0)
    await draft.fill('这是尚未发送的草稿')
    await open()
    assert.equal(await input.getAttribute('type'),'password')
    assert.equal(await page.locator('.model-status.inactive').count(),2)
    await input.fill('fixture-staged-only')
    await page.click('[data-service=aihubmix]')
    assert.equal(await input.inputValue(),'')
    await page.click('[data-service=deepseek]')
    await input.fill('fixture-browser-deepseek')
    await page.click('[data-key-action=test]')
    await page.locator('.model-result.ok').waitFor()
    assert.equal(await page.locator('#ai').count(),0)
    await page.click('#model-settings [type=submit]')
    await page.locator('#ai').waitFor()
    assert.equal(await page.locator('#ai').inputValue(),'deepseek')
    assert.equal(await draft.inputValue(),'这是尚未发送的草稿')
    await compact(390)
    await open()
    assert.equal(await input.inputValue(),'')
    await page.click('[data-service=aihubmix]')
    await input.fill('fixture-browser-relay')
    await page.click('#model-settings [type=submit]')
    await page.locator('#dialog').waitFor({state:'hidden'})
    assert.equal(await page.locator('#ai').inputValue(),'aihubmix')
    assert.equal(await page.locator('#ai option').count(),3)
    await compact(347)
    await page.reload()
    await page.locator('#ai').waitFor()
    assert.equal(await page.locator('#ai').inputValue(),'aihubmix')
    await open()
    await page.click('[data-key-action=test]')
    await page.locator('.model-result.ok').waitFor()
    assert.deepEqual(calls,[{url:chatModels.deepseek.url,auth:'Bearer fixture-browser-deepseek'},
      {url:chatModels.aihubmix.url,auth:'Bearer fixture-browser-relay'}])
    assert.doesNotMatch(await page.evaluate(hosted=>JSON.stringify([localStorage,hosted?null:sessionStorage,document.body.innerHTML]),hosted),/fixture-browser/)
    if(hosted){
      const other=await page.context().newPage()
      try{
        await other.goto(page.url())
        await other.locator('#chat [data-do=modelSettings]').waitFor()
        assert.equal(await other.locator('#ai').count(),0)
      }finally{await other.close()}
    }
    await input.fill('fixture-abandoned')
    await page.keyboard.press('Escape')
    await page.locator('#model-secret').waitFor({state:'detached'})
    for(const id of ['aihubmix','deepseek']){
      await open()
      await page.click('[data-service='+id+']')
      await page.click('[data-key-action=remove]')
      await page.click('[data-key-action=delete]')
      await page.locator('#dialog').waitFor({state:'hidden'})
    }
    assert.equal(await page.locator('#ai').count(),0)
    assert.equal(await page.locator('.thread').count(),0)
    assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(sessionStorage)),/fixture-browser/)
  }finally{
    globalThis.fetch=original
    await page.setViewportSize({width:1366,height:898})
  }
  console.log((hosted?'线上访客标签页隔离、':'本机演示、')+'桌面与手机配置 API，测试、保存、替换提供商、刷新与移除通过，聊天草稿未丢失')
}

// Serve the same client bundle with the hosted API and two independent tabs.
export async function hostedBrowser(browser,serveStatic){
  const cache=new Map()
  const server=createServer((req,res)=>{
    if(!req.url.startsWith('/api/'))return serveStatic(req,res)
    req.headers.host='example.vercel.app'
    if(req.headers.origin)req.headers.origin='https://example.vercel.app'
    return preview(req,res,cache)
  })
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  const context=await browser.newContext()
  const page=await context.newPage()
  page.setDefaultTimeout(5000)
  try{
    await page.goto('http://127.0.0.1:'+server.address().port+'/')
    await page.locator('.start-screen #chat').waitFor()
    await modelSettingsBrowser(page,true)
  }finally{
    await context.close()
    await new Promise(r=>server.close(r))
  }
}
