import {request} from 'node:http'
import {Pool} from 'pg'
import {createClient} from 'redis'
import {join} from 'node:path'
import {lstat} from 'node:fs/promises'
import {selectedSpace} from './backups.mjs'
import {checks,watch} from './ops-health.mjs'
import {folder,serviceURLs} from './infra.mjs'

function ready(port,hostPort){
  return new Promise(resolve=>{
    const req=request({host:'127.0.0.1',port,path:'/api/health',headers:{host:'127.0.0.1:'+hostPort},timeout:1800},r=>{
      let text=''
      r.on('data',part=>{if(text.length<512)text+=part})
      r.on('end',()=>{
        try{resolve(r.statusCode===200&&JSON.parse(text).app==='lzx-hub-v1')}
        catch{resolve(false)}
      })
    })
    req.on('error',()=>resolve(false));req.on('timeout',()=>req.destroy());req.end()
  })
}
// This command works even if sign-in is unavailable. Report only component
// labels, time and next actions, never DSNs, secrets, stack traces or names.
export async function diagnose({url,cache,home,port,localPort=port,embedded=false}){
  const space=await selectedSpace(home)||
    (embedded&&process.env.HUB_ENV==='production'?'production-v1':process.env.HUB_USERS_FILE?'company-v1':'demo-v1')
  const pool=url?new Pool({connectionString:url,max:1,connectionTimeoutMillis:1700}):null
  const redis=cache?createClient({url:cache,disableOfflineQueue:true,socket:{connectTimeout:1500,reconnectStrategy:false}}):null
  pool?.on('error',()=>{})
  redis?.on('error',()=>{})
  try{
    await redis?.connect().catch(()=>{})
    const [http,...providers]=await Promise.all([
      watch('本机服务',()=>ready(port,localPort)),
      checks({store:{pool,space,cache:redis},root:join(home,space,'attachments'),embedded}),
      watch('数据目录',async()=>(await lstat(home)).isDirectory())
    ])
    const items=[http,...providers.flat()]
    if(!pool)items[1]={label:'PostgreSQL',ok:false}
    const help={'本机服务':'确认总启动器及端口','PostgreSQL':'检查数据库与当前账本','Redis':'检查缓存服务',
      '附件目录':'检查目录与读写权限','DeepSeek Harness':'检查运行组件','数据目录':'检查工作路径与磁盘'}
    for(const r of items)console.log((r.ok?'通过  ':'异常  ')+r.label+'  '+(r.ok?(r.ms??0)+' ms':help[r.label]))
    if(items.some(v=>!v.ok))process.exitCode=1
    return items
  }finally{if(redis?.isOpen)redis.destroy();await pool?.end()}
}
if(import.meta.main)Promise.resolve().then(()=>diagnose({...serviceURLs(),home:folder,port:Number(process.env.HUB_PORT||3095)}))
  .catch(()=>{console.error('诊断未完成，请检查运行配置和本机连接。');process.exitCode=1})
