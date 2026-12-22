import {randomBytes,randomUUID,scrypt,timingSafeEqual} from 'node:crypto'
import {promisify} from 'node:util'
import {lstat,mkdir,readFile,rename,unlink,writeFile} from 'node:fs/promises'
import {join,dirname} from 'node:path'
import {B,blank,check,hash,roles,required,memoryText} from './core.mjs'
import {classroomIssuer} from './oa/issuer.js'

const invitationTitle='LZX Work · 首次登录'
const invitationFile=text=>text.startsWith(invitationTitle+'\n')||text.startsWith(classroomIssuer+' Work · 首次登录\n')

// The seed directory, submitted records and conversation history contain no
// login secrets. Only single-use invitations are ever written in readable form.
export const invitations=join(process.env.HUB_HOME||join(import.meta.dirname,'..'),'secrets','员工激活码')
export const employeeId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,40}$/.test(id)
export const availableId=id=>employeeId(id)&&!Object.hasOwn(roles,id.toUpperCase())&&!['system','__proto__','constructor','prototype'].includes(id.toLowerCase())
// Only a newly inserted, empty company receives this marker. Missing, disabled
// or restored accounts must never be interpreted as a request for a new owner.
export const newCompany=()=>({...blank([]),setupId:randomUUID()})
const passwordMin=15
const ttl=7*86400000
const derive=promisify(scrypt)
const cost={N:32768,r:8,p:3,maxmem:64*1024*1024}
const derivePassword=(input,salt)=>derive(input,Buffer.from(salt,'hex'),32,cost)
const wrong='工号或密码不正确，或账号不可用。'
const invalid='工号或激活码不正确、已使用或已过期。'
const stale='账号凭据已更新，请重新登录。'
const validPass=value=>typeof value==='string'&&value.length<=256&&[...value].length<=128
function validatePassword(value){
  check(validPass(value)&&[...value.trim()].length>=passwordMin&&!/[\u0000-\u001f]/.test(value),
    '请设置 15 至 128 个字符的密码，可以使用容易记住的长句。')
}
function equalHex(a,b){
  if(!/^[0-9a-f]{64}$/.test(a)||!/^[0-9a-f]{64}$/.test(b))return false
  return timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'))
}
async function passwordRecord(password,keyspace=randomUUID()){
  const salt=randomBytes(16).toString('hex')
  const verifier=(await derivePassword(password,salt)).toString('hex')
  return {revision:randomUUID(),kind:'scrypt-v1',keyspace,salt,verifier}
}
const privatePath=info=>!(info.mode&0o077)&&(!process.getuid||info.uid===process.getuid())
async function ensurePrivate(dir){
  await mkdir(dir,{recursive:true,mode:0o700})
  const info=await lstat(dir)
  check(info.isDirectory()&&privatePath(info),'账号文件夹必须为当前用户所有且权限为 700。',500)
}
const fileFor=(dir,id)=>join(dir,id+'.txt')
async function clearUsed(dir,uid,code){
  try{
    const path=fileFor(dir,uid)
    const info=await lstat(path)
    if(info.isFile()&&privatePath(info)&&info.size<4096&&(await readFile(path,'utf8')).includes('\n'+code+'\n'))await unlink(path)
  }catch(err){
    if(err.code!=='ENOENT')console.warn('已使激活码失效，请清理旧的激活文件。')
  }
}
// Called only after the account has been revoked. A user ID cannot be reused.
// Never remove an unrelated file in the administrator's invitation directory.
export async function retireInvitation(dir,uid){
  if(!employeeId(uid))return
  const path=fileFor(dir,uid)
  try{
    const info=await lstat(path)
    if(!info.isFile()||!privatePath(info)||info.size>=4096)return
    const text=await readFile(path,'utf8')
    if(invitationFile(text)&&text.includes('\n员工编号  '+uid+'\n\n一次性激活码\n'))await unlink(path)
  }catch(err){
    if(err.code!=='ENOENT')console.warn('账号已停用，请清理旧的激活文件。')
  }
}
export async function issueInvitation(db,dir,user,now=Date.now(),replace=false,expected){
  check(user&&employeeId(user.id)&&!user.disabled,'未找到在职工号。')
  const uid=user.id
  const previous=await db.accountRevision(uid)
  if((previous&&!replace)||(expected!==undefined&&previous!==expected))return false
  await ensurePrivate(dirname(dir))
  await ensurePrivate(dir)
  const code=randomBytes(18).toString('base64url')
  const next={kind:'invite',revision:randomUUID(),verifier:hash(code),expires:now+ttl}
  const file=fileFor(dir,uid),temp=join(dir,'.'+randomUUID()+'.tmp')
  // Never replace a directory, link or an unrelated, non-private file.
  const existing=await lstat(file).catch(err=>{if(err.code!=='ENOENT')throw err})
  check(!existing||existing.isFile()&&privatePath(existing)&&existing.size<4096&&
    invitationFile(await readFile(file,'utf8')),'激活码文件不可用，请检查本机目录。',500)
  const until=new Date(next.expires).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})
  const lines=[invitationTitle,'',user.name+'  ·  '+user.dept,'员工编号  '+uid,'',
    '一次性激活码',code,'','有效期至 '+until+'（北京时间）','',
    '打开工作台，选择「首次登录」，填入员工编号、激活码并设置自己的密码。',
    '可选填个人登录名。以后使用登录名或工号和新密码登录。此激活码仅限本人使用，用后失效。','']
  await writeFile(temp,lines.join('\n'),{flag:'wx',mode:0o600})
  try{
    if(!await db.setAccount(uid,previous,next))return false
    await rename(temp,file)
    if(await db.accountRevision(uid)!==next.revision){
      await clearUsed(dir,uid,code)
      return false
    }
    return true
  }finally{await unlink(temp).catch(()=>{})}
}

// A local operator must have access to this installation's private file.
// The setup code is never returned by HTTP, written to the ledger or logged.
export const setupFile='首次设置.txt'
const setupTitle='LZX Work · 创建管理员'
async function setupEnvelope(dir){
  const file=join(dir,setupFile)
  const info=await lstat(file).catch(err=>{if(err.code!=='ENOENT')throw err})
  if(!info)return
  check(info.isFile()&&privatePath(info)&&info.size<4096,'请检查首次设置文件权限。',500)
  const lines=(await readFile(file,'utf8')).split('\n')
  check(lines[0]===setupTitle&&lines[2]==='一次性设置码'&&/^[\w-]{24}$/.test(lines[3]),'请检查首次设置文件。',500)
  return {code:lines[3],id:lines[5],expires:Number(lines[6])}
}
async function prepareSetup(dir,id,now){
  await ensurePrivate(dirname(dir))
  await ensurePrivate(dir)
  const old=await setupEnvelope(dir)
  if(old?.id===id&&old.expires>now)return
  const code=randomBytes(18).toString('base64url')
  const temp=join(dir,'.'+randomUUID()+'.tmp')
  try{
    await writeFile(temp,[setupTitle,'','一次性设置码',code,'',id,String(now+ttl),'',
      '仅限本机安装者。请在首次设置页填写上方设置码，自行创建管理员账号和密码。',
      '7 天内有效，使用后失效。请勿转发。',''].join('\n'),{flag:'wx',mode:0o600})
    await rename(temp,join(dir,setupFile))
  }finally{await unlink(temp).catch(()=>{})}
}
export async function provisionAccounts(db,dir=invitations,now=Date.now()){
  const {users,setupId}=await db.read()
  if(setupId&&!users.length){
    await prepareSetup(dir,setupId,now)
    return setupId
  }
  for(const u of users)if(!u.disabled)await issueInvitation(db,dir,u,now)
}

// Limit consecutive failures by account. A success for one employee must not
// reset a different employee's limit. Count attempts before async password work.
function limitAttempts(clock){
  const attempts=new Map()
  return async(id,work)=>{
    const now=clock()
    for(const [uid,record] of attempts)if(record.until<=now)attempts.delete(uid)
    const record=attempts.get(id)||{until:now+60000,n:0}
    check(record.n<8,'该账号尝试过于频繁，请一分钟后重试。',429)
    check(attempts.size<2000||attempts.has(id),'登录繁忙，请稍后再试。',429)
    record.n++;attempts.set(id,record)
    const result=await work()
    if(attempts.get(id)===record)attempts.delete(id)
    return result
  }
}

export function accountLogin({store,dir,accounts=[],clock=Date.now}){
  const limit=limitAttempts(clock)
  const dummy=randomBytes(16).toString('hex')
  const managed=!!dir
  async function setup(d,id){
    check(managed&&id,'初始化已关闭，请刷新并登录。',409)
    return limit(Symbol.for('first-setup'),async()=>{
      const proof=await setupEnvelope(dir)
      const code=typeof d.code==='string'?d.code.trim():''
      check(proof&&proof.id===id&&proof.expires>clock()&&equalHex(hash(proof.code),hash(code)),
        '设置码错误或已过期。请核对本机首次设置文件，过期时重启服务。',401)
      const uid=required(d.user_id,'管理员账号',40)
      check(availableId(uid),'账号请用 1 至 40 位字母、数字、下划线或短横线，避开系统保留字。')
      const name=required(d.employee_name,'姓名',40)
      check(!/[\r\n\t]/.test(name)&&memoryText(name)===name,'请填写有效的姓名。')
      validatePassword(d.token)
      check(d.token.trim()!==code,'请使用与设置码不同的密码。')
      const next=await passwordRecord(d.token)
      const user={id:uid.toUpperCase(),name,dept:'总经办',roles:[B],initialComp:0}
      check(await store.finishSetup(id,user,next),'初始化已关闭，请刷新并登录。',409)
      try{
        if((await setupEnvelope(dir))?.code===code)await unlink(join(dir,setupFile))
      }catch{console.warn('首次设置已完成，请清理失效的设置文件。')}
      return {uid:user.id,revision:next.revision,keyspace:next.keyspace}
    })
  }
  async function matches(current,token){
    // Do equivalent work for a mistyped ID and for a mistyped password.
    const ok=current?.kind==='scrypt-v1'
    const value=await derivePassword(validPass(token)?token:'',ok?current.salt:dummy)
    return ok&&validPass(token)&&equalHex(value.toString('hex'),current.verifier)
  }
  async function authenticate(d,users){
    const id=typeof d.user_id==='string'?d.user_id.trim():''
    const activate=d.action==='activate'
    check(employeeId(id),activate?invalid:wrong,401)
    const uid=users.find(u=>u.id===id)?.id||users.find(u=>u.id===id.toUpperCase())?.id||
      (managed&&!activate?await store.loginOwner(id.toUpperCase()):undefined)
    const active=uid&&users.some(u=>u.id===uid&&!u.disabled)
    return limit(uid||id,async()=>{
      if(!managed){
        const record=accounts.find(a=>a.id===uid)
        check(!activate&&active&&record&&typeof d.token==='string'&&d.token.trim()&&d.token.length<=2048&&
          equalHex(hash(d.token.trim()),record.token_sha256),'账号或口令错误。',401)
        return {uid}
      }
      const current=uid&&await store.readAccount(uid)
      if(!activate){
        const ok=await matches(current,d.token)
        check(ok&&active,wrong,401)
        return {uid,revision:current.revision,keyspace:current.keyspace}
      }
      const code=typeof d.code==='string'?d.code.trim():''
      check(active&&current?.kind==='invite'&&current.expires>clock()&&code&&equalHex(hash(code),current.verifier),invalid,401)
      validatePassword(d.token)
      check(d.token.trim()!==code,'请使用与激活码不同的密码。')
      const alias=typeof d.login_name==='string'?d.login_name.trim():''
      check(!alias||availableId(alias),'登录名请用 1 至 40 位字母、数字、下划线或短横线，避开系统保留字。')
      const next=await passwordRecord(d.token)
      if(alias&&alias.toUpperCase()!==uid.toUpperCase())next.loginName=alias.toUpperCase()
      check(await store.setAccount(uid,current.revision,next),invalid,401)
      await clearUsed(dir,uid,code)
      return {uid,revision:next.revision,keyspace:next.keyspace}
    })
  }
  async function change(session,d){
    check(managed,'当前账号由组织统一管理。',403)
    const uid=session.user
    return limit(uid,async()=>{
      const current=await store.readAccount(uid)
      check(current&&current.revision===session.revision,stale,401)
      check(await matches(current,d.current),'原密码不正确。')
      validatePassword(d.token)
      check(d.token!==d.current,'新密码与原密码相同。')
      const next=await passwordRecord(d.token,current.keyspace)
      if(current.loginName)next.loginName=current.loginName
      check(await store.setAccount(uid,current.revision,next),stale,401)
      return next.revision
    })
  }
  return {managed,setup,authenticate,change,current:async session=>!managed||
    !!session.revision&&session.revision===await store.accountRevision(session.user)}
}
