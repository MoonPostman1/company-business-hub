// One-shot setup on empty Docker volumes only. No network and no host files.
// The long-running app and cache run unprivileged, with read-only credentials.
import {randomBytes} from 'node:crypto'
import {lstat,chown,chmod,writeFile} from 'node:fs/promises'
import {check} from './core.mjs'
async function init(){
  check(process.getuid()===0,'需要在准备容器内执行。')
  process.umask(0o077)
  for(const dir of ['/auth/pg','/auth/cache','/data']){
    check((await lstat(dir)).isDirectory(),'卷目录异常。')
    await chmod(dir,0o700);await chown(dir,1000,1000)
    if(dir==='/data')continue
    const path=dir+'/key'
    try{
      await writeFile(path,randomBytes(32).toString('hex'),{flag:'wx',mode:0o600})
      await chown(path,1000,1000)
    }catch(err){if(err.code!=='EEXIST')throw err}
    const s=await lstat(path)
    check(s.isFile()&&s.uid===1000&&s.size===64&&!(s.mode&0o077),'服务密钥文件异常。')
  }
}
if(import.meta.main)init().catch(()=>{console.error('容器数据目录初始化未完成。');process.exitCode=1})
