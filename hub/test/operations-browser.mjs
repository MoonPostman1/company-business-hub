import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {fixture} from './account-fixture.mjs'

export async function operationsBrowser(browser,capture){
  const env=await fixture()
  const ctx=await browser.newContext({viewport:{width:1360,height:950},locale:'zh-CN'})
  ctx.setDefaultTimeout(6500)
  const errors=[]
  ctx.on('page',p=>p.on('pageerror',err=>errors.push(err.message)))
  async function login(id,page){
    const p=await ctx.newPage()
    await p.goto(env.origin+'/#'+page)
    await p.fill('#login [name=user_id]',id)
    await p.click('#login [data-mode=activate]')
    await p.fill('#login [name=code]',await env.code(id))
    for(const name of ['repeat','token'])await p.fill('#login [name='+name+']',env.password[id])
    await p.click('#login [type=submit]')
    await p.locator('header .account-chip:has-text("'+id+'")').waitFor()
    return p
  }
  function fits(p){
    return p.evaluate(()=>[document.documentElement,...document.querySelectorAll('#operations, .ops-toolbar, .ops-top, dialog[open]')]
      .filter(v=>v.clientWidth+1<v.scrollWidth).map(v=>v.className+' '+v.clientWidth+'/'+v.scrollWidth))
  }
  try{
    const employee=await login('I71','chat')
    assert.equal(await employee.locator('nav [data-page=operations]').count(),0)
    for(const text of ['看看我参与的项目','看看我参与的项目','查询我的考勤','哪些设备是我领用的','查海川智造的毛利']){
      await employee.fill('#chat textarea',text)
      const [res]=await Promise.all([employee.waitForResponse(r=>r.url().endsWith('/api/agent')),employee.click('#chat [type=submit]')])
      assert.ok(res.ok())
      await employee.locator('#chat [type=submit]:not([disabled])').waitFor()
    }
    const p=await login('B71','operations')
    await p.locator('#operations .ops-kpis').waitFor()
    assert.deepEqual(await fits(p),[])
    if(capture)await capture(p,'operations')
    for(const width of [1360,390,320]){
      await p.setViewportSize({width,height:width>400?950:844})
      for(const name of ['overview','health','models','quality']){
        await p.click('[data-ops="tab"][data-id="'+name+'"]')
        assert.deepEqual(await fits(p),[])
        if(capture&&width===390)await capture(p,'phone-'+name)
      }
    }
    await p.setViewportSize({width:390,height:844})
    await p.locator('[data-ops=case]').first().click()
    await p.selectOption('#ops-scenario','project')
    await p.click('[data-verdict=approved]')
    assert.deepEqual(await fits(p),[])
    await p.click('[data-ops-confirm]')
    await p.locator('.ops-receipt').waitFor()
    await p.click('.ops-receipt button')
    const [download]=await Promise.all([p.waitForEvent('download'),p.click('[data-ops=export]')])
    const data=JSON.parse(await readFile(await download.path(),'utf8'))
    assert.equal(data.format,'agent-studio.cases.v1')
    assert.equal(data.cases[0].role,'P71')
    await p.click('[data-ops=tab][data-id=models]')
    await p.click('[data-ops=price][data-id=deepseek]')
    for(const k of ['input','output','cached'])await p.fill('#ops-price input[name='+k+']','2')
    await p.click('#ops-price [type=submit]')
    await p.click('[data-ops-confirm]')
    await p.locator('.ops-receipt').waitFor()
    await p.click('.ops-receipt button')
    await p.locator('.ops-models :text("输入 ¥2")').first().waitFor()
    await p.click('.heading [data-do=askContext]')
    assert.match(await p.inputValue('#chat textarea'),/Agent 运行情况/)
    await p.click('#chat [type=submit]')
    await p.locator('.thread [data-do=go][data-page=operations]').waitFor()
    assert.deepEqual(errors,[])
    console.log('账号隔离、运行中心桌面与移动端、案例审核和导出、定价与对话查询通过')
    return data
  }finally{await ctx.close();await env.close()}
}
