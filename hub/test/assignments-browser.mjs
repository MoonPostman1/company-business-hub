import assert from 'node:assert/strict'
import {fixture} from './account-fixture.mjs'

// Three real independent logins sharing one isolated test ledger.
export async function assignmentBrowser(browser,capture){
  const w=await fixture(),ctx=await browser.newContext({viewport:{width:1320,height:840},locale:'zh-CN'})
  const errors=[]
  ctx.setDefaultTimeout(6500)
  ctx.on('page',p=>p.on('pageerror',err=>errors.push(err.message)))
  ctx.on('response',r=>{if(r.status()>=400)errors.push(new URL(r.url()).pathname+' '+r.status())})
  const fits=async p=>assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&
    [...document.querySelectorAll('dialog[open], .task-area')].every(el=>el.scrollWidth<=el.clientWidth+1)))
  const login=async(uid,page='chat',mobile=false)=>{
    const p=await ctx.newPage()
    if(mobile)await p.setViewportSize({width:375,height:812})
    await p.goto(w.origin+'/#'+page)
    await p.fill('#login [name=user_id]',uid)
    await p.click('#login [data-mode=activate]')
    await p.fill('#login [name=code]',await w.code(uid))
    for(const name of ['repeat','token'])await p.fill('#login [name='+name+']',w.password[uid])
    await p.click('#login [type=submit]')
    await p.locator('header .account-chip:has-text("'+uid+'")').waitFor()
    return p
  }
  const save=async(p,root='dialog')=>{
    await Promise.all([p.waitForResponse(r=>r.url().includes('/api/confirm')),p.click(root+' [data-do=confirm]')])
    await p.locator(root+' [data-do=confirm]').waitFor({state:'hidden'})
  }
  const refresh=async p=>Promise.all([p.waitForResponse(r=>r.url().includes('/api/state')),p.click('header [data-do=refresh]')])
  const row='.task-list-row'
  const edit=async(p,op,note)=>{
    await p.locator('.task-actions').getByRole('button',{name:op,exact:true}).click()
    if(note)await p.fill('#entry [name=note]',note)
    await p.click('#entry [type=submit]')
    await p.locator('dialog .confirm').waitFor()
    await fits(p)
  }
  try{
    const b=await login('B71'),a=await login('S71','assignments',true),i=await login('I72','assignments')
    await b.fill('#chat textarea','陆明哲负责整理客户回访名单，沈怡负责整理巡检记录，周五之前给我结果。')
    await b.click('#chat [type=submit]')
    await b.locator('.thread .task-previews').waitFor()
    assert.equal(await b.locator('.task-previews section').count(),2)
    assert.doesNotMatch(await b.locator('.thread .confirm').innerText(),/\[object Object\]/)
    await b.click('.thread [data-do=editChat]')
    await b.locator('#entry [name=title]').first().fill('整理客户回访名单及计划')
    await b.locator('#entry [name=due]').nth(1).fill('2026-12-16')
    await b.locator('#entry [name=due_time]').nth(1).fill('11:00')
    await b.click('#entry [type=submit]')
    await b.locator('.thread .confirm:has-text("名单及计划")').waitFor()
    assert.equal((await w.store.read()).tasks.length,0)
    if(capture)await capture(b,'task-preview')
    await save(b,'.thread')
    await b.locator('.thread [data-do=assignment]').nth(1).waitFor()
    await b.locator('.thread [data-do=assignment]').first().click()
    await b.locator('dialog .task-detail:has-text("名单及计划")').waitFor()
    await b.keyboard.press('Escape')
    await b.click('nav [data-page=assignments]')
    await b.locator(row).nth(1).waitFor()
    await fits(b)
    if(capture)await capture(b,'tasks')
    await refresh(a);await refresh(i)
    for(const [p,own,other] of [[a,'客户回访','巡检记录'],[i,'巡检记录','客户回访']]){
      await p.locator(row).first().waitFor()
      assert.equal(await p.locator(row).count(),1)
      assert.match(await p.locator(row).innerText(),new RegExp(own))
      assert.doesNotMatch(await p.locator('body').innerText(),new RegExp(other))
      await fits(p)
    }
    if(capture)await capture(a,'tasks-mobile')
    await a.click(row)
    await edit(a,'接收')
    assert.equal((await w.store.read()).tasks[0].status,'待接收')
    await save(a)
    await a.locator(row+':has-text("已接收")').click()
    await edit(a,'提交核验','已完成本周名单整理，周一回访。')
    await save(a)
    await a.locator(row+':has-text("待核验")').waitFor()
    await refresh(b)
    await b.fill('#task-search','名单')
    assert.equal(await b.locator(row+':visible').count(),1)
    await b.locator(row+':has-text("待核验")').click()
    await b.locator('.task-trail:has-text("周一回访")').waitFor()
    if(capture)await capture(b,'task-details')
    await edit(b,'核验通过','已与回访表核对')
    await save(b)
    await b.locator(row+':has-text("已完成")').waitFor()
    await refresh(a)
    await a.locator(row+':has-text("已完成")').waitFor()
    await a.click(row)
    await a.locator('dialog[open] .task-trail:has-text("已与回访表核对")').waitFor()
    assert.match(await a.locator('dialog').innerText(),/已与回访表核对/)
    assert.equal(await a.locator('.task-actions button').count(),0)
    await fits(a)
    w.advance(45*60000)
    await refresh(i)
    await i.click('[data-do=assignmentTab][data-key=late]')
    await i.locator(row+':has-text("已逾期")').waitFor()
    await i.click('nav [data-page=messages]')
    await i.locator('button[data-do=note]:has-text("巡检记录")').first().click()
    await i.click('dialog [data-do=assignment]')
    await i.locator('dialog .task-detail').waitFor()
    assert.equal((await w.store.read()).tasks.length,2)
    assert.deepEqual(errors,[])
    console.log('三个独立账号协作、对话批量交办改稿、手机接收和提交、核验回执、消息跳转与逾期筛选通过')
  }catch(err){
    if(capture)for(const [i,p] of ctx.pages().entries())await capture(p,'task-error-'+i)
    throw err
  }finally{await ctx.close();await w.close()}
}
