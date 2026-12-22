import {execFileSync} from 'node:child_process'
import {existsSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {folder} from './infra.mjs'

const here=import.meta.dirname
async function launch(){
  process.umask(0o077)
  const manifest=JSON.parse(readFileSync(join(here,'package.json'),'utf8')).dependencies
  if(!Object.keys(manifest).every(dep=>existsSync(join(here,'node_modules',dep,'package.json')))){
    console.log('首次启动，正在准备业务中台组件…')
    execFileSync('npm',['ci','--ignore-scripts','--no-fund','--no-audit','--cache',join(folder,'npm-cache')],{cwd:here,stdio:'inherit'})
  }
  const {start}=await import('./server.mjs')
  await start(undefined,!process.argv.includes('--no-open'))
}
launch().catch(e=>{
  console.error(e.name==='Error'&&typeof e.code==='number'?e.message:'启动失败，请检查 Docker、端口、账号文件及数据库配置。')
  process.exitCode=1
})
