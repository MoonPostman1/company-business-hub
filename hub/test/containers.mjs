// Explicit integration test. Every container, file and volume below belongs
// to a fresh random test project. Never reset the desktop launcher or its DB.
import assert from 'node:assert/strict'
import {randomUUID,randomBytes} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {mkdtemp,readFile,rm,mkdir} from 'node:fs/promises'
import {createServer} from 'node:net'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {stack} from '../deployment.mjs'

async function port(){
  const server=createServer()
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve))
  const n=server.address().port
  await new Promise(r=>server.close(r))
  return n
}
async function login(stack,user_id,browser,token){
  const p=await browser.newPage({viewport:{width:1280,height:900}})
  p.setDefaultTimeout(8000)
  await p.goto(stack.domain)
  await p.fill('#login [name=user_id]',user_id)
  if(await p.locator('#login [name=employee_name]').count()){
    const file=await stack.extract('setup')
    const code=(await readFile(file,'utf8')).split('一次性设置码\n')[1].split('\n')[0]
    await rm(file)
    token=randomUUID()
    await p.fill('#login [name=employee_name]','安装验证')
    await p.fill('#login [name=code]',code)
    await p.fill('#login [name=repeat]',token)
  }else if(!token){
    const file=await stack.extract('invite',user_id)
    const code=(await readFile(file,'utf8')).split('一次性激活码\n')[1].split('\n')[0]
    await rm(file)
    token=randomUUID()
    await p.click('#login [data-mode=activate]')
    await p.fill('#login [name=code]',code)
    await p.fill('#login [name=repeat]',token)
  }
  await p.fill('#login [name=token]',token)
  await p.click('#login [type=submit]')
  await p.locator('header .account-chip:has-text("'+user_id+'")').waitFor()
  return {p,token}
}
export async function verifyContainers(app,prod,browser,capture){
  const dev=await login(app,'I71',browser)
  const invoice=await browser.newPage()
  await invoice.setContent('<html lang="zh"><style>body{font:38px "PingFang SC";line-height:2.4;padding:30px}</style>电子发票<br>发票号码：92345678901234567890<br>购买方名称：LZX科技有限公司<br>开票日期：2026年12月15日<br>酒店住宿费<br>价税合计（小写）¥368.00</html>')
  const pdf=await invoice.pdf({format:'A4',scale:.65})
  const png=await invoice.screenshot({fullPage:true})
  await invoice.close()
  const {p}=dev
  const upload=async(buffer,name,mimeType)=>{
    await p.locator('#chat-file').setInputFiles({buffer,name,mimeType})
    await p.fill('#chat textarea','报销海川智造项目的住宿费')
    const [res]=await Promise.all([p.waitForResponse(r=>r.url().includes('/api/upload?')),p.click('#chat [type=submit]')])
    assert.ok(res.ok(),'容器票据上传失败 '+res.status())
    return res.json()
  }
  const parsed=await upload(pdf,'住宿发票.pdf','application/pdf')
  assert.equal(parsed.fields.invoice_no,'92345678901234567890')
  assert.equal(Number(parsed.fields.amount),368)
  await p.locator('.thread [data-do=confirm]').waitFor()
  await p.click('.thread [data-do=confirm]')
  await p.locator('.thread [data-do=confirm]').waitFor({state:'detached'})
  await p.click('nav [data-do=newChat]')
  const raster=await upload(png,'住宿发票.png','image/png')
  assert.ok(raster.fields.invoice_no||raster.fields.amount||raster.fields.date,'图片未能识别出可核对字段。')
  console.log('本机 PDF 文本和图片识别、报销确认通过')
  const {p:boss}=await login(app,'B71',browser)
  await boss.click('nav [data-page=operations]')
  await boss.click('[data-ops=tab][data-id=health]')
  const act=async name=>{
    await boss.locator('[data-ops='+name+']').first().click()
    await boss.click('[data-ops-confirm]')
    await boss.locator('.ops-receipt').waitFor()
    const text=await boss.locator('.ops-receipt').innerText()
    await boss.click('.ops-receipt button')
    return text
  }
  assert.match(await act('backup'),/已保存并校验/)
  assert.match(await act('verify'),/校验通过/)
  if(capture)await capture(boss,'backup')
  assert.match(await act('restore'),/recovered-/)
  const id=await boss.locator('[data-ops=restore]').first().getAttribute('data-id')
  const archive=await app.extract('archive',id),key=await app.extract('key')
  assert.ok(!(await readFile(archive)).includes('LZX科技有限公司'))
  console.log('浏览器备份、校验、恢复副本和独立导出通过')
  await prod.prepare(true)
  prod.start()
  const manager='OWNER-'+randomBytes(3).toString('hex').toUpperCase()
  const fresh=await login(prod,manager,browser)
  assert.equal(await fresh.p.locator('.recent button').count(),0)
  const original=await prod.restore(archive,key)
  assert.equal(original.attachments,2)
  assert.equal(prod.selected(),'')
  await prod.activate(original.target)
  const restored=await login(prod,'I71',browser)
  await restored.p.locator('.recent button').first().waitFor()
  assert.ok(await restored.p.locator('.recent').innerText().then(x=>x.includes('海川智造')))
  await prod.activate('original')
  await login(prod,manager,browser,fresh.token)
  console.log('开发与生产隔离、跨环境迁移、重新激活和回切原账本通过')
}
async function main(){
  const prefix='yf-test-'+randomBytes(6).toString('hex')
  const tmp=join(import.meta.dirname,'../../.tmp')
  await mkdir(tmp,{recursive:true})
  const base=await mkdtemp(join(tmp,'docker-'))
  const image=prefix+':local'
  const env=async target=>stack({prefix,base,image,target,port:await port()})
  const app=await env('development'),prod=await env('production')
  let browser,local=false,built=false
  try{
    await app.prepare(true)
    local=true
    app.build()
    built=true
    app.start()
    app.compose(['exec','-T','app','node','container.mjs','doctor'])
    browser=await chromium.launch({channel:'chrome',headless:true})
    await verifyContainers(app,prod,browser)
  }finally{
    await browser?.close()
    try{
      if(local)for(const s of [app,prod])s.compose(['--profile','setup','down','-v','--remove-orphans'])
      if(built)execFileSync('docker',['image','rm',image],{stdio:'ignore'})
    }finally{await rm(base,{recursive:true,force:true})}
  }
}
if(import.meta.main)await main()
