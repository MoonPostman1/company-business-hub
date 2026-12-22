// Local operator only. No account, including the boss, gets a reset endpoint.
import {createInterface} from 'node:readline/promises'
import {join} from 'node:path'
import {employeeId,invitations,issueInvitation} from './accounts.mjs'
import {check,Problem} from './core.mjs'
import {postgres} from './store.mjs'
import {demo} from './seed.mjs'
import {recoverySpace,selectedSpace} from './backups.mjs'
import {folder,serviceURLs} from './infra.mjs'

export async function reissue(db,dir,ask){
  const id=(await ask('需要重发激活码的员工编号（回车取消）  ')).trim().toUpperCase()
  if(!id)return
  check(employeeId(id),'请检查员工编号。')
  const {users}=await db.read()
  const user=users.find(u=>u.id===id&&!u.disabled)
  check(user,'没有找到该在职员工。')
  const revision=await db.accountRevision(id)
  check(revision,'请先用总启动器完成账号初始化。')
  const confirm=await ask([
    '请先核实员工身份。即将重置 '+user.name+'（'+id+'，'+user.dept+'）的登录。',
    '该员工的密码、旧激活码和现有登录都会失效，需要重新配置模型密钥。',
    '保留本人的对话、草稿和记忆，已提交的业务记录不变。',
    '确认重发请再次输入 '+id+'，其他输入取消  '
  ].join('\n'))
  if(confirm.trim()!==id)return
  check(await issueInvitation(db,dir,user,Date.now(),true,revision),'账号已变化，请重新核对后操作。')
  return join(dir,id+'.txt')
}

export async function main(connection,baseSpace='demo-v1'){
  check(process.stdin.isTTY&&process.stdout.isTTY,'请在本机终端中操作。')
  check(!process.env.HUB_USERS_FILE,'组织登录口令由账号文件管理，不使用本机激活码。')
  const url=connection||serviceURLs().url
  check(url,'请先用总启动器启动业务中台。')
  const space=await selectedSpace(folder)
  check(!space||recoverySpace(space),'请核对恢复副本编号。')
  const dir=space?join(folder,space,'secrets','员工激活码'):invitations
  const db=await postgres(url,space||baseSpace,demo(),undefined,{syncDirectory:false,existingOnly:true})
  const rl=createInterface({input:process.stdin,output:process.stdout})
  try{
    const file=await reissue(db,dir,prompt=>rl.question(prompt))
    console.log(file?'新激活码已生成。请只把下面这份文件交给员工本人。\n'+file:'已取消，账号未修改。')
  }finally{rl.close();await db.close()}
}
if(import.meta.main)main().catch(err=>{
  console.error(err instanceof Problem?err.message:'未完成重发。请检查本机数据库和激活码文件夹权限。')
  process.exitCode=1
})
