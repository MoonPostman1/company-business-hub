import {randomBytes} from 'node:crypto'
import {join,resolve} from 'node:path'
import {mkdir,readFile,rename,lstat,writeFile,unlink} from 'node:fs/promises'
import {createReadStream} from 'node:fs'
import {pipeline} from 'node:stream/promises'
import {spawn,execFileSync} from 'node:child_process'
import {check,number,Problem} from './core.mjs'
import {setupFile} from './accounts.mjs'

const here=import.meta.dirname
const find=path=>lstat(path).catch(err=>{if(err.code!=='ENOENT')throw err})
const valid=id=>/^recovered-[a-f0-9]{24}$/.test(id)
const run=(args,env,capture)=>execFileSync('docker',args,{env,encoding:'utf8',cwd:here,
  timeout:900000,stdio:['inherit',capture?'pipe':'inherit','inherit']})
async function secure(path,dir=false){
  const s=await lstat(path)
  check((dir?s.isDirectory():s.isFile())&&!(s.mode&0o077)&&s.uid===process.getuid(),
    '请确认运行目录仅本人可访问，密钥权限为 600，且均不是链接。')
}

// Development and production have different compose projects, credentials,
// volumes, files, ports and initial ledgers. No corporate mount in development.
export function stack({target,port,base=join(here,'..','secrets','containers'),prefix='yunfan-work',image}){
  check(['development','production'].includes(target),'请选择 development 或 production。')
  check(/^[a-z0-9-]{1,45}$/.test(prefix),'请检查容器项目名。')
  check(process.getuid?.()>0,'请由本机普通用户启动，不要使用 root。')
  const dev=target==='development',name=prefix+(dev?'-dev':'-prod')
  port=number(port||(dev?3105:3106),'本机端口',1024,65535)
  const root=resolve(base,target),data=join(root,'data')
  const marker=join(root,'selected-space'),tag=image||name+':local'
  const env={...process.env,YF_ENV:target,
    YF_PORT:String(port),YF_IMAGE:tag,YF_RESTORE_SPACE:''}
  delete env.COMPOSE_FILE
  const cli=['compose','--env-file','/dev/null','--project-name',name,'-f',join(here,'compose.app.yml')]
  const compose=(args,capture=false)=>run([...cli,...args],env,capture)
  const initialize=()=>compose(['run','--no-deps','--rm','-T','prepare'])
  async function prepare(create=false){
    process.umask(0o077)
    check(!env.DOCKER_HOST||env.DOCKER_HOST.startsWith('unix://'),'本地部署不支持远程 Docker 主机。')
    const host=run(['context','inspect','--format','{{.Endpoints.docker.Host}}'],env,true).trim()
    check(host.startsWith('unix://'),'请先切回本机 Docker 环境。')
    if(create)await mkdir(root,{recursive:true,mode:0o700})
    await secure(root,true)
    if(create)await mkdir(data,{mode:0o700,recursive:true})
    await secure(data,true)
    if(await find(marker)){
      await secure(marker)
      const selected=(await readFile(marker,'utf8')).trim()
      check(valid(selected),'当前副本编号无效。')
      env.YF_RESTORE_SPACE=selected
    }
  }
  const build=()=>run(['build','--tag',tag,here],env)
  const domain='http://127.0.0.1:'+port
  const start=()=>{
    initialize()
    compose(['up','--no-build','-d','--wait','--wait-timeout','160'])
  }
  async function restore(archive,key){
    check(archive&&key,'迁移需要分别指定 .yfb 文件与独立密钥文件路径。')
    const a=resolve(archive),k=resolve(key)
    check(a!==k&&![a,k].some(p=>/[:\r\n]/.test(p))&&a.endsWith('.yfb'),'请核对备份与密钥文件路径。')
    check((await lstat(a)).isFile(),'备份必须为常规文件。')
    await secure(k)
    check((await lstat(k)).size===32,'请使用原环境独立保管的恢复密钥。')
    initialize()
    compose(['up','--no-build','-d','--wait','db','cache'])
    const child=spawn('docker',[...cli,'run','--rm','--no-deps','-T','app','node','container.mjs','restore'],
      {cwd:here,env,stdio:['pipe','pipe','inherit']})
    let out=''
    child.stdout.on('data',b=>{out+=b})
    const exited=new Promise((resolve,reject)=>{
      child.once('close',code=>code===0?resolve():reject(new Error('恢复未完成')))
      child.once('error',reject)
    })
    await Promise.all([exited,pipeline((async function*(){
      yield await readFile(k)
      yield* createReadStream(a)
    })(),child.stdin)])
    const receipt=JSON.parse(out.trim().split('\n').at(-1))
    check(valid(receipt.target),'未生成有效的恢复副本。')
    return receipt
  }
  async function select(id){
    check(id==='original'||valid(id),'请输入恢复时返回的完整副本编号，或 original。')
    if(id!=='original'){
      compose(['run','--no-deps','--rm','-T','app','node','container.mjs','preflight',id])
      const temp=marker+'.'+randomBytes(6).toString('hex')
      await writeFile(temp,id,{mode:0o600,flag:'wx'})
      await rename(temp,marker)
    }else await unlink(marker).catch(err=>{if(err.code!=='ENOENT')throw err})
    env.YF_RESTORE_SPACE=id==='original'?'':id
  }
  async function activate(id){
    const old=env.YF_RESTORE_SPACE||'original'
    await select(id)
    try{start()}
    catch(error){
      await select(old)
      try{start()}catch{console.warn('原副本编号已保留，请先运行诊断。')}
      throw error
    }
  }
  const space=()=>env.YF_RESTORE_SPACE||(dev?'demo-v1':'production-v1')
  const credentials=()=>'/data/'+(env.YF_RESTORE_SPACE?env.YF_RESTORE_SPACE+'/':'')+'secrets/员工激活码'
  async function copyOut(source,category,name){
    const dir=join(data,category)
    await mkdir(dir,{mode:0o700,recursive:true})
    await secure(dir,true)
    const path=join(dir,name)
    check(!await find(path),'目标文件已存在，请先妥善收好原文件。')
    compose(['cp','app:'+source,path])
    await secure(path)
    return path
  }
  async function extract(type,id){
    if(type==='setup'){
      check(!dev&&!env.YF_RESTORE_SPACE,'仅全新生产账本需要首次设置。')
      return copyOut(credentials()+'/'+setupFile,'invitations','setup-'+Date.now()+'.txt')
    }
    if(type==='invite'){
      check(typeof id==='string'&&/^[A-Za-z0-9_-]{1,40}$/.test(id),'请指定一个在职工号。')
      return copyOut(credentials()+'/'+id+'.txt','invitations',id+'-'+Date.now()+'.txt')
    }
    if(type==='key')return copyOut('/data/recovery-keys/backup.key','recovery-keys','backup.key')
    check(typeof id==='string'&&/^\d{13}-(manual|auto)-[a-f0-9]{16}$/.test(id),'请指定页面上的备份编号。')
    return copyOut('/data/'+space()+'/backups/'+id+'.yfb','archives',id+'.yfb')
  }
  return {prepare,domain,root,data,compose,build,start,restore,activate,extract,selected:()=>env.YF_RESTORE_SPACE,credentials}
}

async function main(){
  const [target,command='up',...args]=process.argv.slice(2)
  check(['up','stop','status','restore','activate','doctor','reissue','setup','invite','archive','key'].includes(command),'请核对部署操作。')
  const app=stack({target,port:process.env.HUB_LOCAL_PORT})
  await app.prepare(['up','restore'].includes(command))
  if(['archive','key','invite','setup'].includes(command)){
    const file=await app.extract(command,args[0])
    console.log('已单独取出，请妥善保管',file)
    return
  }
  if(command==='stop')return app.compose(['stop'])
  if(command==='status')return app.compose(['ps'])
  if(command==='doctor'||command==='reissue')return app.compose(['exec',...command==='doctor'?['-T']:[],'app','node','container.mjs',command])
  if(command==='activate')await app.activate(args[0])
  else{
    app.build()
    if(command==='restore'){
      const result=await app.restore(...args)
      console.log('已验证并创建独立副本',result.target,'· 记录',result.documents,'· 附件',result.attachments)
      console.log('当前账本不变。核对通过后运行 npm run hub:deploy -- '+target+' activate '+result.target)
      return
    }
    app.start()
  }
  console.log('LZX Work · '+target+' · '+app.domain)
  if(app.selected())console.log('当前使用恢复副本。请按原工号单独取出新激活文件　npm run hub:deploy -- '+target+' invite <工号>')
  else if(target==='production')console.log('若页面提示创建管理员，请在本机取出设置文件　npm run hub:deploy -- production setup')
  else console.log('按工号单独取出测试激活文件　npm run hub:deploy -- development invite B71')
}
if(import.meta.main)main().catch(error=>{
  console.error(error instanceof Problem?error.message:'未能完成容器操作，请检查 Docker、文件权限、端口及服务健康状态。')
  process.exitCode=1
})
