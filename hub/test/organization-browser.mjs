import assert from 'node:assert/strict'
import {fixture} from './account-fixture.mjs'

export async function organizationBrowser(browser,capture){
  const w=await fixture(),ctx=await browser.newContext({viewport:{width:1330,height:876},locale:'zh-CN'})
  ctx.setDefaultTimeout(6500)
  const errors=[]
  ctx.on('page',p=>p.on('pageerror',err=>errors.push(err.message)))
  ctx.on('response',r=>{
    if(r.status()>=400&&!(r.status()===409&&r.url().includes('/api/report?')))errors.push(new URL(r.url()).pathname+' '+r.status())
  })
  const fits=async p=>assert.deepEqual(await p.evaluate(()=>[document.documentElement,...document.querySelectorAll(
    'dialog[open],.basis,.org-stats,.org-fields,.org-table')].filter(el=>el.scrollWidth>el.clientWidth+1)
    .map(el=>el.className+' '+el.scrollWidth+'/'+el.clientWidth)),[])
  async function login(id,page='chat',mobile=false){
    const p=await ctx.newPage()
    if(mobile)await p.setViewportSize({width:390,height:844})
    await p.goto(w.origin+'/#'+page)
    await p.fill('#login [name=user_id]',id)
    await p.click('#login [data-mode=activate]')
    await p.fill('#login [name=code]',await w.code(id))
    for(const name of ['repeat','token'])await p.fill('#login [name='+name+']',w.password[id])
    await p.click('#login [type=submit]')
    await p.locator('header .account-chip:has-text("'+id+'")').waitFor()
    return p
  }
  async function confirm(p,root='dialog'){
    const click=p.locator(root+' [data-do=confirm]')
    const [res]=await Promise.all([p.waitForResponse(r=>r.url().endsWith('/api/confirm')),click.click()])
    assert.ok(res.ok())
    await click.waitFor({state:'hidden'})
  }
  const ask=async(p,text)=>{
    await p.fill('#chat textarea',text)
    await p.click('#chat [type=submit]')
  }
  try{
    const p=await login('B71')
    await ask(p,'青禾物流还有多少钱没有收回来？')
    await p.click('.basis summary')
    await p.locator('.basis:has-text("项目合同")').waitFor()
    await p.locator('.basis button:has-text("查看流水")').waitFor()
    await fits(p)
    if(capture)await capture(p,'basis')
    await p.click('.basis button:has-text("查看催收记录")')
    await p.locator('.utter:has-text("暂无登记的催收记录")').waitFor()
    await ask(p,'如果我批准沈怡的加班申请，她能增加多少调休？')
    await p.locator('.utter:has-text("150 分钟")').waitFor()
    assert.equal(await p.locator('.confirm').count(),0)
    await ask(p,'生成本月公司管理报告')
    const management=p.locator('.bubblebody').filter({has:p.locator('.utter:has-text("公司管理汇报")')}).last()
    await management.locator('.basis summary').click()
    await management.locator('button:has-text("核对汇报数据")').click()
    await p.locator('.utter:has-text("净现金流 = 回款")').waitFor()
    await fits(p)
    // Hold the directory refresh open. The user should never type into a
    // stale search box that is about to be replaced by the incoming state.
    let resume
    const release=new Promise(resolve=>{resume=resolve})
    await p.route('**/api/state*',async route=>{await release;await route.continue()},{times:1})
    const loading=p.waitForRequest(r=>new URL(r.url()).pathname==='/api/state')
    await p.click('nav [data-page=organization]')
    await loading
    try{assert.equal(await p.locator('.org-table #filter').count(),0)}
    finally{resume()}
    await p.locator('.org-table').waitFor()
    if(capture)await capture(p,'org')
    await p.fill('#filter','S71')
    assert.equal(await p.locator('.org-table tbody tr:visible').count(),1)
    assert.match(await p.locator('.org-table tbody tr:visible').innerText(),/S71/)
    await p.click('[data-do=orgInspect][data-id=S71]')
    await p.locator('dialog .org-stats').waitFor()
    await fits(p)
    if(capture)await capture(p,'handover')
    await p.click('dialog [data-do=close]')
    await p.fill('#filter','')
    await p.click('.heading button:has-text("员工入职")')
    await p.fill('#entry [name=employee_name]','王宁')
    await p.fill('#entry [name=target_user_id]','S02')
    await p.fill('#entry [name=dept]','销售部')
    await p.check('#entry [name=roles][value=ROLE_SALES]')
    await p.click('#entry [type=submit]')
    await p.locator('dialog .confirm:has-text("王宁")').waitFor()
    assert.ok(!(await w.store.read()).users.some(v=>v.id==='S02'))
    await confirm(p)
    await p.locator('dialog:has-text("一次性激活码")').waitFor()
    assert.ok(!(await p.locator('dialog').innerText()).includes(await w.code('S02')))
    await p.click('dialog [data-do=close]')
    await p.locator('.org-table tr:has-text("王宁")').waitFor()
    await p.setViewportSize({width:390,height:844})
    await fits(p)
    if(capture)await capture(p,'org-phone')
    await p.click('[data-do=orgInspect][data-id=S71]')
    await p.click('dialog button:has-text("离职交接")')
    await p.selectOption('#entry [name=successor_id]','S02')
    await fits(p)
    await p.click('#entry [type=submit]')
    await p.locator('dialog .confirm:has-text("未结应收")').waitFor()
    if(capture)await capture(p,'handover-phone')
    await fits(p)
    await confirm(p)
    await p.locator('.org-table tr:has-text("陆明哲"):has-text("已停用")').waitFor()
    assert.equal((await w.store.read()).customers.filter(c=>c.owner==='S02').length,5)
    const employee=await login('I71','chat',true)
    assert.equal(await employee.locator('nav [data-page=organization]').count(),0)
    await ask(employee,'海川智造的进度')
    await employee.click('.basis summary')
    assert.equal(await employee.locator('.basis button:has-text("查看流水")').count(),0)
    await fits(employee)
    assert.deepEqual(errors,[])
    console.log('决策依据、只读预演、入职激活、桌面及移动交接与角色隔离通过')
  }finally{
    await ctx.close()
    await w.close()
  }
}
