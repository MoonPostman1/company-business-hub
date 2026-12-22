import {Pool} from 'pg'
import {join,resolve} from 'node:path'
import {writeFile,rename,unlink,lstat,mkdir,readdir} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {backupService,recoverCopy,recoverySpace,recoverKey,selectedSpace} from './backups.mjs'
import {folder,serviceURLs,provision} from './infra.mjs'
import {check,Problem,cn} from './core.mjs'

// For a local operator with access to the original files. This works with
// the HTTP server stopped. It never modifies the live ledger or its users.
export async function chooseCopy(pool,home,target){
  const marker=join(home,'selected-space')
  if(target==='original'){
    await unlink(marker).catch(e=>{if(e.code!=='ENOENT')throw e})
    return
  }
  check(recoverySpace(target),'请输入完整的恢复副本编号。')
  check((await lstat(join(home,target,'attachments')).catch(()=>null))?.isDirectory(),'恢复副本的附件目录不存在。')
  const q=await pool.query('SELECT 1 FROM hub_org WHERE space=$1',[target])
  check(q.rowCount===1,'恢复副本的数据库记录不存在。')
  const temp=marker+'.'+randomUUID()+'.tmp'
  try{
    await writeFile(temp,target,{mode:0o600,flag:'wx'})
    await rename(temp,marker)
  }finally{await unlink(temp).catch(()=>{})}
}
async function main(){
  process.umask(0o077)
  const [op='list',target,key]=process.argv.slice(2)
  check(['list','import','activate','verify'].includes(op),'支持 list、verify、import 或 activate。')
  check(!process.env.HUB_USERS_FILE,'外部账号目录需由本机管理员单独核对。')
  check(!process.env.HUB_RESTORE_SPACE,'请先移除临时副本环境变量，再切换本机账本。')
  const space=await selectedSpace(folder)||'demo-v1'
  if(op==='list'){
    console.log('本机当前账本',space)
    const others=await readdir(folder).catch(e=>{if(e.code==='ENOENT')return [];throw e})
    for(const name of others.filter(recoverySpace))console.log('恢复副本',name)
    const files=await backupService({store:{space,pool:{}},home:folder,root:join(folder,space,'attachments')}).list()
    for(const f of files)console.log(cn(f.at).replace('T',' '),f.size+' 字节',f.id)
    console.log('备份目录',join(folder,space,'backups'))
    if(recoverySpace(space))console.log('副本激活码目录',join(folder,space,'secrets','员工激活码'))
    console.log('恢复密钥请另行保管',recoverKey(folder))
    return
  }
  if(op==='import')check(target?.endsWith('.yfb')&&key&&resolve(target)!==resolve(key),'请分别指定 .yfb 备份和独立恢复密钥文件路径。')
  if(op==='verify'){
    const result=await backupService({store:{space,pool:{}},home:folder,root:join(folder,space,'attachments')}).processFile('verify',target)
    console.log('通过完整性检查',result.counts.hub_documents,'条业务记录',result.attachments,'份附件')
    return
  }
  if(!process.env.HUB_DATABASE_URL&&target!=='original')provision()
  const {url}=serviceURLs()
  check(url||target==='original','请先配置本机数据库。')
  const pool=url?new Pool({connectionString:url,connectionTimeoutMillis:4000}):null
  try{
    if(op==='activate'){
      await chooseCopy(pool,folder,target)
      console.log('下次启动使用',target,'。当前进程不切换。')
      if(recoverySpace(target))console.log('下次启动后，请使用该副本独立的激活码目录',join(folder,target,'secrets','员工激活码'))
      return
    }
    await mkdir(folder,{mode:0o700,recursive:true})
    const copy=await recoverCopy({pool,home:folder,path:resolve(target),keyPath:resolve(key),init:true})
    console.log('已恢复到独立副本',copy.target,copy.documents,'条业务记录',copy.attachments,'份附件')
    console.log('原账本仍在使用。核对后如需切换，请退出总启动器并运行 npm run hub:recovery -- activate '+copy.target)
  }finally{await pool?.end()}
}
if(import.meta.main)main().catch(e=>{
  console.error(e instanceof Problem?e.message:'未完成恢复操作，请核对数据库、备份及恢复密钥。')
  process.exitCode=1
})
