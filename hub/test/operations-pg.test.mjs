import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,rm,readFile,unlink,chmod,symlink,readdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {postgres,service} from '../store.mjs'
import {chooseCopy} from '../recovery.mjs'
import {backupService,recoverySpace,recoverKey,selectedSpace} from '../backups.mjs'
import {serviceURLs} from '../infra.mjs'
import {demo} from '../seed.mjs'
import {hash,time,dayMS} from '../core.mjs'
import {turnMeter} from '../telemetry.mjs'

test('运行中心 · PostgreSQL 加密备份、隔离恢复、自动轮换与附件完整性',{skip:process.env.HUB_INTEGRATION!=='1'},async t=>{
  const {url,cache}=serviceURLs(),space='ops-test-'+randomUUID()
  const home=await mkdtemp(join(tmpdir(),'yf-backup-')),spaces=[space]
  const root=await mkdtemp(join(home,'files-'))
  let at=time('2026-12-16T09:30')
  const seed=demo(at)
  const id=randomUUID(),data=Buffer.from('synthetic-private-upload')
  const file={id,hash:hash(data),kind:'photo',owner:'I71',name:'现场.png',at}
  seed.progress[0].attachment=file
  await writeFile(join(root,id),data)
  await writeFile(join(root,id+'.json'),JSON.stringify(file))
  const db=await postgres(url,space,seed,cache)
  t.after(async()=>{
    try{
      for(const name of spaces){
        const ids=await db.pool.query('SELECT user_id,request_id FROM audit_log WHERE space=$1',[name])
        if(ids.rows.length)await db.cache.del(ids.rows.map(r=>'yf:done:'+name+'/'+r.user_id+'/'+r.request_id))
        for(const table of ['hub_agent_events','hub_ops_settings','hub_accounts','audit_log','hub_preferences','hub_checkpoints','hub_threads','hub_documents','hub_org'])
          await db.pool.query('DELETE FROM '+table+' WHERE space=$1',[name])
      }
    }finally{await db.close();await rm(home,{recursive:true,force:true})}
  })
  const backups=backupService({store:db,home,root,clock:()=>at})
  await db.setAccount('I71',undefined,{revision:randomUUID(),body:{secret:'never-back-up-login'}})
  await db.writeThread('I71',{id:'t',title:'private',at,rows:[{user:true,message:'synthetic-private-chat'}]})
  await db.writePreferences('I71',{enabled:true})
  await db.writeCheckpoint('B71','*',{at})
  const api=service(db,()=>at),card=await api.preview('B71','session','review',{apply_id:'REQ-0001',decision:'同意'})
  await api.confirm('B71','session',card)
  const meter=turnMeter({at,provider:'deepseek'})
  meter.model('deepseek')({prompt_tokens:100,completion_tokens:20})
  const event=meter.finish({action:'projectInfo',mode:'fallback',card:{}})
  const opts={prices:{deepseek:{input:1,cached:1,output:3}},automatic:true}
  await db.operations.configure(0,opts)
  await assert.rejects(db.operations.configure(0,opts),{code:409})
  await db.operations.record(event)
  await db.operations.confirmed(event.id)
  const results=await Promise.allSettled(['approved','dismissed'].map(s=>db.operations.review(event.id,s,'project')))
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
  assert.equal((await db.operations.find(event.id)).committed,true)
  assert.equal((await db.operations.find(event.id)).models[0].cost,0.00016)
  const first=await backups.create()
  const dir=join(home,space,'backups'),path=join(dir,first.id+'.yfb')
  assert.equal(first.counts.hub_org,1)
  assert.equal(first.counts.audit_log,1)
  assert.equal(first.attachments,1)
  assert.equal(first.counts.hub_accounts,undefined)
  assert.equal((await backups.processFile('verify',first.id)).id,first.id)
  const bytes=await readFile(path)
  assert.ok(!bytes.includes('synthetic-private')&&!bytes.includes('never-back-up-login'))
  const copy=await backups.processFile('restore',first.id)
  spaces.push(copy.target)
  assert.ok(recoverySpace(copy.target))
  await chooseCopy(db.pool,home,copy.target)
  assert.equal(await selectedSpace(home,{}),copy.target)
  await assert.rejects(chooseCopy(db.pool,home,'../other'),{code:400})
  await chooseCopy(db.pool,home,'original')
  assert.equal(await selectedSpace(home,{}),undefined)
  const clone=await postgres(url,copy.target,null,null,{existingOnly:true})
  try{
    assert.deepEqual(await db.read(),await clone.read())
    assert.deepEqual(await clone.readThreads('I71'),await db.readThreads('I71'))
    assert.deepEqual(await clone.readPreferences('I71'),{enabled:true})
    assert.deepEqual(await clone.readCheckpoint('B71','*'),{at})
    assert.deepEqual(await clone.audit(),await db.audit())
    assert.ok(await db.readAccount('I71'))
    assert.equal(await clone.readAccount('I71'),undefined)
    assert.deepEqual(await clone.operations.list(at,1),await db.operations.list(at,1))
    assert.deepEqual(await clone.operations.settings(),await db.operations.settings())
    assert.deepEqual(await readFile(join(home,copy.target,'attachments',id)),data)
    await clone.removeThread('I71','t')
    assert.equal((await db.readThreads('I71')).length,1)
  }finally{await clone.close()}
  // Simulate a different machine. Only the encrypted file and separate key
  // are inputs. Always use a new home and the random restored namespace.
  const newHome=join(home,'another-host')
  const options={cwd:join(import.meta.dirname,'..'),timeout:20000,env:{
    PATH:process.env.PATH,HOME:newHome,HUB_HOME:newHome,HUB_DATABASE_URL:url,HUB_REDIS_URL:cache}}
  const cli=async(...args)=>(await promisify(execFile)(process.execPath,['recovery.mjs',...args],options)).stdout
  const report=await cli('import',path,recoverKey(home))
  const imported=report.match(/recovered-[a-f0-9]{24}/)?.[0]
  assert.ok(recoverySpace(imported))
  spaces.push(imported)
  assert.notEqual(imported,copy.target)
  assert.equal(await selectedSpace(newHome,{}),undefined)
  assert.match(await cli('activate',imported),/独立的激活码目录/)
  assert.equal(await selectedSpace(newHome,{}),imported)
  assert.ok((await cli('list')).includes(imported))
  const probe=await promisify(execFile)(process.execPath,['--input-type=module','--eval',`
    import {start} from './server.mjs'
    import {folder} from './infra.mjs'
    import {selectedSpace} from './backups.mjs'
    import assert from 'node:assert/strict'
    if(await selectedSpace(folder)!==process.argv[1])throw Error('invalid test space')
    const {server,stop,api}=await start(0)
    try{
      const addr='http://127.0.0.1:'+server.address().port
      const health=await fetch(addr+'/api/health')
      assert.equal((await health.json()).login,'password')
      assert.ok((await api.read()).progress.some(x=>x.attachment?.id===process.argv[2]))
      console.log('startup-ok')
    }finally{stop()}
  `,imported,id],options)
  assert.match(probe.stdout,/startup-ok/)
  assert.ok((await readdir(join(newHome,imported,'secrets','员工激活码'))).includes('I71.txt'))
  await cli('activate','original')
  assert.equal(await selectedSpace(newHome,{}),undefined)
  assert.equal(await selectedSpace(home,{}),undefined)
  const damaged=Buffer.from(bytes)
  damaged[damaged.length-1]^=1
  await writeFile(path,damaged)
  await assert.rejects(backups.processFile('restore',first.id),{code:409})
  await assert.rejects(backups.processFile('verify',first.id),{code:409})
  assert.equal((await readdir(home)).filter(recoverySpace).length,1)
  await writeFile(path,bytes)
  await chmod(recoverKey(home),0o644)
  await assert.rejects(backups.processFile('verify',first.id),{code:409})
  await chmod(recoverKey(home),0o600)
  await assert.rejects(backups.processFile('verify','../other'),{code:400})
  await unlink(join(root,id))
  await symlink(path,join(root,id))
  await assert.rejects(backups.create(),{code:409})
  await unlink(join(root,id))
  await writeFile(join(root,id),data)
  for(let i=0;i<9;i++){
    at+=dayMS
    await backups.tick()
    at+=15*60000
    assert.equal(await backups.tick(),undefined)
  }
  const status=await backups.status()
  assert.equal(status.files.filter(v=>v.automatic).length,7)
  assert.equal(status.files.filter(v=>!v.automatic).length,1)
  assert.equal(status.overdue,false)
  await db.operations.configure(1,{...opts,automatic:false})
  at+=31*dayMS
  assert.equal(await backups.tick(),undefined)
  assert.equal((await backups.status()).overdue,true)
  assert.equal(await db.operations.find(event.id),undefined)
})
