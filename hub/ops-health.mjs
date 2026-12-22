import {access} from 'node:fs/promises'
import {constants} from 'node:fs'
import {binary,bundled} from './harness/runtime.mjs'

export async function watch(label,work,timeout=2000){
  let timer
  const at=performance.now()
  try{
    const delay=new Promise((_,reject)=>{timer=setTimeout(reject,timeout)})
    const value=await Promise.race([work(),delay])
    return {label,ok:!!value,ms:Math.round(performance.now()-at)}
  }catch{return {label,ok:false,ms:Math.round(performance.now()-at)}}
  finally{clearTimeout(timer)}
}
export async function checks({store,root,embedded}){
  return Promise.all([
    store.pool?watch('PostgreSQL',async()=>(await store.pool.query({text:'SELECT 1 FROM hub_org WHERE space=$1',values:[store.space],query_timeout:1800})).rowCount===1):
      {label:'内存测试账本',ok:true},
    ...store.cache?[watch('Redis',async()=>store.cache.isReady&&await store.cache.ping()==='PONG')]:[],
    watch('DeepSeek Harness',async()=>embedded||(bundled()?!!(await import('./vercel/harness.mjs')).invokeHosted:await access(binary(),constants.X_OK).then(()=>true))),
    ...root?[watch('附件目录',async()=>access(root,constants.W_OK|constants.R_OK).then(()=>true))]:[]
  ])
}
export function warnings({health,stats,backup,settings,truncated,lost}){
  const messages=[]
  const alerts={
    PostgreSQL:'数据库连接异常，请检查服务状态和连接配置。',
    Redis:'Redis 缓存暂不可用，重复提交仍由数据库拦截。',
    'DeepSeek Harness':'未检测到运行组件，请检查安装目录。本地模式仍可用。',
    '附件目录':'附件目录无法读写，请检查目录权限。'
  }
  for(const h of health)if(!h.ok)messages.push(alerts[h.label]||'服务检查异常，请运行本机诊断。')
  if(lost)messages.push('统计存储出现异常，部分请求可能未计入。业务结果未受影响。')
  if(truncated)messages.push('本时段超过 5 万次请求，当前只统计最近 5 万次，请缩短时段。')
  if(backup.error)messages.push('无法读取备份目录，请检查目录与磁盘。')
  if(backup.issue)messages.push('上次备份或恢复操作异常，请重新检查完整性。')
  if(backup.keyMissing)messages.push('缺少可用恢复密钥，请核对独立保管的密钥文件。')
  if(backup.lowSpace)messages.push('备份磁盘可用空间不足 512 MB，请及时腾出空间。')
  if(backup.overdue)messages.push(backup.total?'距上次备份已超过 25 小时，请检查自动备份。':'还没有可用备份，建议先创建一份。')
  if(backup.enabled&&!settings.automatic)messages.push('每日自动备份已关闭。')
  for(const p of stats.providers){
    const prefix=p.provider==='deepseek'?'DeepSeek':'AIHubMix'
    const e=p.errors
    if(e['401']||e['402']||e['403'])messages.push(prefix+' 出现鉴权或额度错误，请使用者检查个人密钥和余额。')
    else if(p.calls>=3&&p.failRate>=20)messages.push(prefix+' 调用失败率达到 20%，请检查网络、限流或服务状态。')
  }
  if(stats.cloud>=3&&stats.fallbackRate>=20)messages.push('云端任务降级率达到 20%，请检查模型和运行组件。')
  if(stats.total>=5&&stats.p95>=30000)messages.push('最慢的 5% 请求耗时约 30 秒或更久，请排查工具耗时。')
  return messages
}
