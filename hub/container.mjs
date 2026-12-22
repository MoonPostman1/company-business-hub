import {join} from 'node:path'
import {createWriteStream} from 'node:fs'
import {pipeline} from 'node:stream/promises'
import {readFile,mkdtemp,rm,lstat,writeFile} from 'node:fs/promises'
import {request} from 'node:http'
import {check,number,Problem} from './core.mjs'
import {folder} from './infra.mjs'

async function connection(){
  const read=async name=>{
    const value=(await readFile('/auth/'+name+'/key','utf8')).trim()
    check(/^[0-9a-f]{64}$/.test(value),'数据库或缓存密钥格式有误。')
    return value
  }
  return {url:'postgres://yunfan:'+await read('pg')+'@db:5432/hub',
    cache:'redis://:'+await read('cache')+'@cache:6379'}
}
function healthy(port){
  return new Promise(resolve=>{
    const req=request({host:'127.0.0.1',port:3095,path:'/api/health',headers:{host:'127.0.0.1:'+port},timeout:2000},r=>{
      let value=''
      r.on('data',v=>{value+=v})
      r.on('end',()=>resolve(r.statusCode===200&&value.includes('"login":"password"')))
    })
    req.on('timeout',()=>req.destroy())
    req.on('error',()=>resolve(false))
    req.end()
  })
}
async function main(){
  process.umask(0o077)
  const localPort=number(process.env.HUB_LOCAL_PORT,'映射端口',1024,65535)
  if(process.argv[2]==='health'){
    process.exitCode=await healthy(localPort)?0:1
    return
  }
  check(folder==='/data'&&['development','production'].includes(process.env.HUB_ENV)&&
    process.getuid()!==0&&!process.env.HUB_USERS_FILE,'请使用隔离的业务中台容器配置。')
  const {url,cache}=await connection()
  if(process.argv[2]==='restore'){
    const {Pool}=await import('pg')
    const {recoverCopy}=await import('./backups.mjs')
    const pool=new Pool({connectionString:url,connectionTimeoutMillis:4000})
    const dir=await mkdtemp(join(folder,'.incoming-'))
    try{
      const path=join(dir,'archive.yfb'),keyPath=join(dir,'key')
      let received=0
      await pipeline(process.stdin,async function*(chunks){
        for await(const b of chunks){
          const take=Math.min(32-received,b.length)
          if(take)await writeFile(keyPath,b.subarray(0,take),{flag:'a',mode:0o600})
          received+=take
          if(b.length>take)yield b.subarray(take)
        }
      },createWriteStream(path,{flags:'wx',mode:0o600}))
      const result=await recoverCopy({pool,home:folder,path,keyPath,init:true})
      console.log(JSON.stringify(result))
    }finally{await pool.end();await rm(dir,{recursive:true,force:true})}
    return
  }
  if(process.argv[2]==='preflight'){
    const {Pool}=await import('pg')
    const {recoverySpace}=await import('./backups.mjs')
    const id=process.argv[3]
    check(recoverySpace(id)&&(await lstat(join(folder,id,'attachments'))).isDirectory(),'不存在已校验的恢复副本。')
    const pool=new Pool({connectionString:url,connectionTimeoutMillis:4000})
    try{check((await pool.query('SELECT 1 FROM hub_org WHERE space=$1',[id])).rowCount===1,'恢复副本不存在。')}
    finally{await pool.end()}
    return
  }
  if(process.argv[2]==='doctor'){
    const {diagnose}=await import('./diagnose.mjs')
    return diagnose({url,cache,home:folder,port:3095,localPort,embedded:true})
  }
  if(process.argv[2]==='reissue'){
    const {main}=await import('./reissue.mjs')
    return main(url,process.env.HUB_ENV==='production'?'production-v1':'demo-v1')
  }
  check(!process.argv[2],'不支持的容器操作。')
  const {invokeHosted:runHarness}=await import('./vercel/harness.mjs')
  const {start}=await import('./server.mjs')
  await start(3095,false,{localPort,url,cache,production:process.env.HUB_ENV==='production',runHarness})
}
if(import.meta.main)main().catch(err=>{
  console.error(err instanceof Problem?err.message:'启动或恢复未完成，请核对运行目录、数据库和密钥文件。')
  process.exitCode=1
})
