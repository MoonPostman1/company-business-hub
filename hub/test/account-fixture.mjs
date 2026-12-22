import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {application} from '../server.mjs'
import {memory} from '../store.mjs'
import {demo} from '../seed.mjs'
import {time} from '../core.mjs'
import {provisionAccounts,newCompany,setupFile} from '../accounts.mjs'
import {personalModels} from '../model-settings.mjs'

// Synthetic directory, ledger, invitations and models only. No access to the
// launcher's database or its invitation files, even if a test fails.
export async function fixture({travel,fresh=false}={}){
  let instant=time('2026-12-16T10:30')
  const now=()=>instant
  const seed=fresh?newCompany():demo(instant)
  const root=await mkdtemp(join(tmpdir(),'yf-login-'))
  const dir=join(root,'codes'),models=join(root,'models'),store=memory(seed)
  const password=Object.fromEntries(seed.users.map(u=>[u.id,randomUUID()]))
  const code=async id=>{
    const info=await readFile(join(dir,id+'.txt'),'utf8')
    return info.split('一次性激活码\n')[1].split('\n')[0]
  }
  const setupId=await provisionAccounts(store,dir,instant)
  const setupCode=async()=>(await readFile(join(dir,setupFile),'utf8')).split('一次性设置码\n')[1].split('\n')[0]
  const {server}=application({store,root,credentialsDir:dir,setupId,individualModels:personalModels(models),now,travel})
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const origin='http://127.0.0.1:'+server.address().port
  return {origin,store,dir,models,now,seed,code,password,setupCode,advance:ms=>instant+=ms,close:async()=>{
    await new Promise(resolve=>server.close(resolve))
    await rm(root,{recursive:true,force:true})
  }}
}
