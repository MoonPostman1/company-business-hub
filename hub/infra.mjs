import {randomBytes} from 'node:crypto'
import {join} from 'node:path'
import {workRoot} from './installation.mjs'
import {execFileSync} from 'node:child_process'
import {existsSync,mkdirSync,writeFileSync,readFileSync} from 'node:fs'
import {parseEnv} from 'node:util'

const localRoot=workRoot()
export const folder=process.env.HUB_HOME||join(localRoot,'hub-v1')
const file=join(folder,'services.env')
export function provision(){
  mkdirSync(folder,{recursive:true,mode:0o700})
  if(!existsSync(file)){
    const key=()=>randomBytes(24).toString('hex')
    writeFileSync(file,'HUB_DB_PASSWORD='+key()+'\nHUB_CACHE_PASSWORD='+key()+'\n',{flag:'wx',mode:0o600})
  }
  execFileSync('docker',['compose','--env-file',file,'-f',join(import.meta.dirname,'compose.yml'),'up','-d','--wait'],{stdio:'inherit',timeout:120000})
}
export function serviceURLs(){
  if(process.env.HUB_DATABASE_URL)return {url:process.env.HUB_DATABASE_URL,cache:process.env.HUB_REDIS_URL}
  if(!existsSync(file))return {}
  const conf=parseEnv(readFileSync(file,'utf8'))
  return {url:'postgres://yunfan:'+conf.HUB_DB_PASSWORD+'@127.0.0.1:'+(process.env.HUB_PG_PORT||15495)+'/hub',
    cache:'redis://:'+conf.HUB_CACHE_PASSWORD+'@127.0.0.1:'+(process.env.HUB_REDIS_PORT||16395)}
}
if(import.meta.main){
  if(process.argv.includes('--paths'))console.log('本机配置目录  '+localRoot+'\n服务目录  '+folder)
  else provision()
}
