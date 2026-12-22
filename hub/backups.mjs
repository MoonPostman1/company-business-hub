import {randomUUID,randomBytes,createCipheriv,createDecipheriv} from 'node:crypto'
import {constants,createWriteStream} from 'node:fs'
import {open,mkdir,lstat,link,unlink,rm,writeFile,readdir,appendFile,access,statfs} from 'node:fs/promises'
import {join} from 'node:path'
import {pipeline} from 'node:stream/promises'
import {createGzip,createGunzip} from 'node:zlib'
import {Buffer} from 'node:buffer'
import {Problem,check,hash,day,cn,dayMS,B} from './core.mjs'
import {ensureSchema} from './store.mjs'

// Fixed projection, not an SQL dump. Neither login verifiers nor invitation
// codes, model stores, local configuration, runtime card caches or Redis
// can enter the package. No SQL or filesystem path is taken from its body.
const tables={
  hub_org:'data',hub_documents:'kind,id,body',hub_threads:'user_id,id,at,body',
  hub_preferences:'user_id,body',hub_checkpoints:'user_id,id,body',
  audit_log:'user_id,request_id,ticket,at,details,result',
  hub_agent_events:'id,at,body,review',hub_ops_settings:'revision,body'
}
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const magic=Buffer.from('YFW16A01')
const limit=32*1024*1024
const fileLimit=10*1024*1024
const invalid='备份未通过完整性校验，请检查文件和独立恢复密钥。'
const validate=v=>check(v,invalid,409)
const suffix='.yfb'
export const recoverySpace=id=>typeof id==='string'&&/^recovered-[a-f0-9]{24}$/.test(id)
const filename=id=>typeof id==='string'&&/^\d{13}-(manual|auto)-[a-f0-9]{16}$/.test(id)
const fileInfo=(id,size)=>({id,at:Number(id.slice(0,13)),automatic:id.includes('-auto-'),size})
const exists=path=>lstat(path).catch(e=>{if(e.code!=='ENOENT')throw e})
async function privateDir(path){
  await mkdir(path,{recursive:true,mode:0o700})
  const info=await lstat(path)
  check(info.isDirectory()&&!(info.mode&0o077),'备份目录必须仅允许运行账号访问。',409)
}
async function regular(path,max,restricted=false){
  const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try{
    const stat=await file.stat()
    validate(stat.isFile()&&stat.size<=max&&(!restricted||!(stat.mode&0o077)))
    return await file.readFile()
  }finally{await file.close()}
}
async function keyFor(path,create){
  if(create){
    await privateDir(join(path,'..'))
    await writeFile(path,randomBytes(32),{mode:0o600,flag:'wx'}).catch(e=>{if(e.code!=='EEXIST')throw e})
  }
  const key=await regular(path,32,true)
  validate(key.length===32)
  return key
}

async function* snapshot(client,space,root,id){
  const line=value=>{
    const bytes=Buffer.from(JSON.stringify(value)+'\n')
    check(bytes.length<=limit,'单条记录过大，未完成备份。',409)
    return bytes
  }
  yield line(['manifest',{version:1,space,id}])
  for(const [table,fields] of Object.entries(tables)){
    const order=table==='audit_log'?' ORDER BY seq':''
    await client.query('DECLARE batch NO SCROLL CURSOR FOR SELECT '+fields+' FROM '+table+' WHERE space=$1'+order,[space])
    for(;;){
      const {rows}=await client.query('FETCH FORWARD 64 FROM batch')
      if(!rows.length)break
      for(const row of rows)yield line([table,row])
    }
    await client.query('CLOSE batch')
  }
  const dir=await lstat(root)
  validate(dir.isDirectory())
  for(const name of await readdir(root)){
    if(!name.endsWith('.json')||!uuid.test(name.slice(0,-5)))continue
    const key=name.slice(0,-5)
    const meta=JSON.parse((await regular(join(root,name),2*1024*1024)).toString())
    const bytes=await regular(join(root,key),fileLimit)
    validate(meta.id===key&&meta.hash===hash(bytes))
    yield line(['attachment',{meta,base64:bytes.toString('base64')}])
  }
  yield line(['end',{}])
}
async function encrypt(client,space,root,id,path,key){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv)
  cipher.setAAD(magic)
  await writeFile(path,Buffer.concat([magic,iv]),{flag:'wx',mode:0o600})
  await pipeline(snapshot(client,space,root,id),createGzip({level:4}),cipher,createWriteStream(path,{flags:'a'}))
  await appendFile(path,cipher.getAuthTag())
  const handle=await open(path,'r+')
  try{await handle.sync()}finally{await handle.close()}
}
function references(obj,required){
  if(!obj||typeof obj!=='object')return
  if(uuid.test(obj.id)&&typeof obj.hash==='string'&&obj.kind&&obj.owner)required.set(obj.id,obj.hash)
  for(const value of Object.values(obj))if(value&&typeof value==='object')references(value,required)
}
async function parseLines(stream,onRow){
  let parts=[],length=0
  for await(const bytes of stream){
    let start=0
    while(start<bytes.length){
      const at=bytes.indexOf(10,start),end=at<0?bytes.length:at
      length+=end-start
      validate(length<=limit)
      parts.push(bytes.subarray(start,end))
      if(at<0)break
      await onRow(JSON.parse(Buffer.concat(parts,length).toString()))
      parts=[];length=0;start=end+1
    }
  }
  validate(!length)
}
// Full pass including authentication tag, row shape, original hashes and
// business references. Restoration performs this pass before staging data.
async function decode(path,key,expected,write){
  const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try{
    const {size}=await file.stat().then(s=>{validate(s.isFile()&&s.size>36);return s})
    const header=Buffer.alloc(20),tag=Buffer.alloc(16)
    await file.read(header,0,20,0)
    await file.read(tag,0,16,size-16)
    validate(header.subarray(0,8).equals(magic))
    const decipher=createDecipheriv('aes-256-gcm',key,header.subarray(8))
    decipher.setAAD(magic);decipher.setAuthTag(tag)
    let manifest,ended=false,boss=false
    const counts=Object.fromEntries(Object.keys(tables).map(k=>[k,0]))
    const files=new Map(),required=new Map()
    await pipeline(file.createReadStream({start:20,end:size-17,autoClose:false}),decipher,createGunzip(),
      async stream=>parseLines(stream,async([table,row])=>{
        validate(!ended&&row&&typeof row==='object')
        if(!manifest){
          validate(table==='manifest'&&row.version===1&&filename(row.id)&&typeof row.space==='string')
          validate((!expected?.id||expected.id===row.id)&&(!expected?.space||expected.space===row.space))
          manifest=row
        }else if(table==='end')ended=true
        else if(table==='attachment'){
          const {meta,base64}=row
          validate(uuid.test(meta.id)&&!files.has(meta.id)&&typeof base64==='string')
          const bytes=Buffer.from(base64,'base64')
          validate(bytes.length<=fileLimit&&hash(bytes)===meta.hash)
          files.set(meta.id,meta.hash)
          if(write)await write(table,{meta,bytes})
        }else{
          validate(Object.hasOwn(tables,table)&&Object.keys(row).sort().join()===tables[table].split(',').sort().join())
          if(table==='hub_documents'){
            if(row.kind==='users'&&!row.body.disabled&&row.body.roles.includes(B))boss=true
            references(row.body,required)
          }
          counts[table]++
          if(write)await write(table,row)
        }
      }))
    validate(ended&&counts.hub_org===1&&counts.hub_documents>0&&boss)
    for(const [id,digest] of required)validate(files.get(id)===digest)
    return {...fileInfo(manifest.id,size),counts,attachments:files.size,space:manifest.space}
  }finally{await file.close()}
}

async function transaction(pool,fn,{read=false}={}){
  const client=await pool.connect()
  try{
    await client.query(read?'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY':'BEGIN')
    const result=await fn(client)
    await client.query('COMMIT')
    return result
  }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error}
  finally{client.release()}
}
export async function recoverCopy({pool,home,path,keyPath,expected,init=false}){
  // Only new random, opt-in spaces. A restore is never a destructive replacement.
  const key=await keyFor(keyPath,false)
  const meta=await decode(path,key,expected)
  const target='recovered-'+randomBytes(12).toString('hex')
  const dir=join(home,target),root=join(dir,'attachments')
  await mkdir(home,{recursive:true,mode:0o700})
  await mkdir(dir,{mode:0o700})
  try{
    await mkdir(root,{mode:0o700})
    await transaction(pool,async client=>{
      if(init)await ensureSchema(client)
      let batch=[],kind,bytes=0
      async function flush(){
        if(!batch.length)return
        const fields=tables[kind]
        const result=await client.query('INSERT INTO '+kind+' (space,'+fields+') SELECT $1,'+fields+
          ' FROM jsonb_populate_recordset(NULL::'+kind+',$2::jsonb)',[target,JSON.stringify(batch)])
        validate(result.rowCount===batch.length)
        batch=[];bytes=0
      }
      await decode(path,key,meta,async(table,row)=>{
        if(table==='attachment'){
          const name=join(root,row.meta.id)
          await writeFile(name,row.bytes,{flag:'wx',mode:0o600})
          await writeFile(name+'.json',JSON.stringify(row.meta),{flag:'wx',mode:0o600})
          validate(hash(await regular(name,fileLimit))===row.meta.hash)
          return
        }
        if(kind!==table||batch.length>=100||bytes>1024*1024)await flush()
        kind=table;batch.push(row);bytes+=JSON.stringify(row).length
      })
      await flush()
      for(const table of Object.keys(tables)){
        const count=await client.query('SELECT count(*)::int n FROM '+table+' WHERE space=$1',[target])
        validate(count.rows[0].n===meta.counts[table])
      }
      const login=await client.query('SELECT 1 FROM hub_accounts WHERE space=$1',[target])
      validate(!login.rowCount)
    })
    return {target,documents:meta.counts.hub_documents,attachments:meta.attachments}
  }catch(err){await rm(dir,{recursive:true,force:true});throw err}
}
export async function selectedSpace(home,env=process.env){
  const marker=join(home,'selected-space')
  let selected=env.HUB_RESTORE_SPACE
  if(!selected&&!env.HUB_USERS_FILE&&await exists(marker))selected=(await regular(marker,100,true)).toString().trim()
  if(selected)check(recoverySpace(selected),'本机副本配置无效，请核对副本编号。')
  return selected||undefined
}
export const recoverKey=home=>join(home,'recovery-keys','backup.key')
export function backupService({store,home,root,clock=Date.now}){
  if(!store.pool||!home||!root)return
  const {pool,space}=store,keyPath=recoverKey(home)
  const dir=join(home,space,'backups')
  let busy=false,issue,lastVerified,attempt=0
  async function list(){
    if(!await exists(dir))return []
    await privateDir(dir)
    const files=[]
    for(const name of await readdir(dir)){
      const id=name.slice(0,-suffix.length)
      if(!name.endsWith(suffix)||!filename(id))continue
      const stat=await lstat(join(dir,name))
      validate(stat.isFile())
      files.push(fileInfo(id,stat.size))
    }
    return files.sort((a,b)=>b.at-a.at)
  }
  async function guarded(action,work){
    check(!busy,'已有备份或恢复任务在执行，请稍后核对。',409)
    busy=true
    try{
      const result=await work()
      if(action==='verify'||action==='backup')lastVerified={id:result.id,at:clock()}
      issue=undefined
      return result
    }catch(err){
      issue={action,at:clock()}
      if(err instanceof Problem)throw err
      throw new Problem(action==='backup'?'未能生成完整备份，请检查磁盘、数据库和附件。':invalid,409)
    }finally{busy=false}
  }
  async function create(automatic=false){
    return guarded('backup',async()=>{
      await privateDir(dir)
      const id=String(clock())+(automatic?'-auto-':'-manual-')+randomBytes(8).toString('hex')
      const temp=join(dir,'.'+id+'.tmp'),path=join(dir,id+suffix)
      const older=await list()
      const key=await keyFor(keyPath,!older.length)
      try{
        await transaction(pool,async c=>{
          const lock=await c.query('SELECT pg_try_advisory_xact_lock(hashtext($1),161601) AS ok',[space])
          check(lock.rows[0].ok,'另一进程正在备份，请稍后重试。',409)
          await encrypt(c,space,root,id,temp,key)
        },{read:true})
        const meta=await decode(temp,key,{space,id})
        await link(temp,path)
        if(automatic)for(const file of older.filter(r=>r.automatic).slice(6)){
          await unlink(join(dir,file.id+suffix))
        }
        return meta
      }finally{await unlink(temp).catch(()=>{})}
    })
  }
  async function processFile(action,id){
    check(['verify','restore'].includes(action)&&filename(id),'请选择有效备份。')
    return guarded(action,async()=>{
      await privateDir(dir)
      const path=join(dir,id+suffix),expected={id,space}
      if(action==='verify')return decode(path,await keyFor(keyPath,false),expected)
      return recoverCopy({pool,home,path,keyPath,expected})
    })
  }
  async function status(){
    const files=await list()
    const key=await exists(keyPath)
    const keyReady=key&&key.isFile()&&!(key.mode&0o077)&&key.size===32
    const {bsize,bavail}=await statfs(home)
    await access(home,constants.W_OK)
    const latest=files[0]
    return {enabled:true,busy,issue,lastVerified,files:files.slice(0,24),total:files.length,
      keyMissing:!!(files.length&&!keyReady),lowSpace:bsize*bavail<512*1024*1024,
      overdue:!latest||clock()-latest.at>dayMS+3600000}
  }
  async function tick(){
    const at=clock()
    if(busy||cn(at).slice(11,16)<'02:00'||at-attempt<10*60000)return
    attempt=at
    try{
      await store.operations.prune(at)
      if(!(await store.operations.settings()).automatic)return
      if((await list()).some(f=>f.automatic&&day(f.at)===day(at)))return
      return await create(true)
    }catch{
      issue={action:'backup',at}
      console.warn('自动备份未完成，请在运行中心检查。')
    }
  }
  return {create,processFile,status,tick,list}
}
