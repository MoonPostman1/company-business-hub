import {DatabaseSync} from 'node:sqlite'
import {randomUUID,createHash} from 'node:crypto'
import {spawn} from 'node:child_process'
import {join} from 'node:path'
import {check,extract,normalizeRows,InvoiceError} from './invoice.js'
import {readOwner,ownDetail,isTrip,SafetyStop} from './oa-records.js'
import {prepare,shanghaiPolicy,today} from './expense.js'
import {documentIssuer,policyNumber} from './issuer.js'
import {officeService} from '../installation.mjs'

const MiB=1024*1024
const hash=data=>createHash('sha256').update(data).digest('hex')
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}})
const now=()=>Math.floor(Date.now()/1000)
export function detect(bytes){
  check(bytes.length>0 && bytes.length<=10*MiB,'单份文件应为 1 字节至 10 MB')
  if(bytes.subarray(0,5).toString()==='%PDF-')return 'application/pdf'
  if(bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a')return 'image/png'
  if(bytes.subarray(0,3).toString('hex')==='ffd8ff')return 'image/jpeg'
  throw new InvoiceError('只接受 PDF、PNG 和 JPG 原件')
}
export function recognize(bytes,reader=join(process.env.DSH_HOME,'reader'),preview=null){
  return new Promise((resolve,reject)=>{
    const child=spawn(reader,preview===null?[]:[String(preview)],{timeout:50000,killSignal:'SIGKILL',
      env:{HOME:process.env.HOME,TMPDIR:process.env.TMPDIR,PATH:'/usr/bin:/bin'}})
    const chunks=[]
    let err=''
    child.stdout.on('data',s=>chunks.push(s))
    child.stderr.on('data',s=>{err+=s})
    child.stdin.on('error',()=>{})
    child.on('error',()=>reject(new InvoiceError('无法启动本机识别器，请重新启动工作台')))
    child.on('close',code=>{
      try{
        if(code===0){
          const out=Buffer.concat(chunks)
          if(preview!==null && out[0]===255 && out[1]===216)return resolve(out)
          if(preview===null)return resolve(JSON.parse(out).map(extract))
        }
      }catch{}
      reject(new InvoiceError(err.includes('protectedPDF')?'请先解除 PDF 密码':
        err.includes('tooManyPages')?'PDF 应包含 1 至 6 页':'识别失败，请检查图片尺寸、文件完整性或尝试清晰的单页截图'))
    })
    child.stdin.end(bytes)
  })
}

export class Vault {
  constructor(file,key){
    this.db=new DatabaseSync(file)
    this.owner=hash(key)
    this.db.exec('PRAGMA secure_delete=ON; PRAGMA busy_timeout=3000;'+
      'CREATE TABLE IF NOT EXISTS files (owner TEXT,id TEXT PRIMARY KEY,sha TEXT,name TEXT,mime TEXT,bytes BLOB,pages TEXT, UNIQUE(owner,sha));'+
      'CREATE TABLE IF NOT EXISTS batches (owner TEXT,id TEXT PRIMARY KEY,employee TEXT,trip TEXT,rows TEXT,expires INTEGER)')
  }
  list(){
    return this.db.prepare('SELECT id,name,mime,pages FROM files WHERE owner=? ORDER BY rowid DESC').all(this.owner)
      .map(f=>({...f,pages:JSON.parse(f.pages)}))
  }
  original(id){
    const f=this.db.prepare('SELECT mime,bytes FROM files WHERE owner=? AND id=?').get(this.owner,id)
    check(f,'找不到原件')
    return f
  }
  async upload(bytes,name,reader=recognize){
    const mime=detect(bytes),sha=hash(bytes)
    check(!this.db.prepare('SELECT 1 FROM files WHERE owner=? AND sha=?').get(this.owner,sha),'该文件已上传，请在票夹中查看')
    const pages=await reader(bytes)
    check(pages.length>=1 && pages.length<=6,'页数超出范围')
    const used=this.db.prepare('SELECT sum(length(bytes)) AS n,count(*) AS count FROM files WHERE owner=?').get(this.owner)
    check(used.count<80 && used.n+bytes.length<=200*MiB,'本机票夹已满，请先移除不需要的文件')
    const id=randomUUID()
    const saved=this.db.prepare('INSERT OR IGNORE INTO files VALUES (?,?,?,?,?,?,?)').run(
      this.owner,id,sha,name.replace(/[\p{Cc}\p{Cf}/\\]/gu,'').slice(0,120),mime,bytes,JSON.stringify(pages))
    check(saved.changes,'该文件已上传')
    return id
  }
  remove(id){
    this.db.prepare('DELETE FROM files WHERE owner=? AND id=?').run(this.owner,id)
    this.db.prepare('DELETE FROM batches WHERE owner=? AND instr(rows,?)>0').run(this.owner,id)
  }
  stage(employee,trip,rows){
    check(employee && isTrip(trip),'请选择本人出差申请')
    const items=normalizeRows(rows)
    const files=this.list()
    const used=new Set()
    const saved=items.map((item,i)=>{
      const {id,page}=rows[i],source=files.find(f=>f.id===id)?.pages[page]
      check(Number.isInteger(page)&&source&&!source.excluded&&!used.has(id+page),'第 '+(i+1)+' 笔原件无效、已删除或重复')
      used.add(id+page)
      return {id,page,item}
    })
    const id=randomUUID()
    this.db.exec('BEGIN IMMEDIATE')
    try{
      this.db.prepare('DELETE FROM batches WHERE expires<=? OR (owner=? AND trip=?)').run(now(),this.owner,trip)
      this.db.prepare('INSERT INTO batches VALUES (?,?,?,?,?,?)').run(this.owner,id,employee,trip,JSON.stringify(saved),now()+3600)
      for(const f of files){
        const changes=saved.filter(r=>r.id===f.id)
        if(!changes.length)continue
        for(const r of changes)Object.assign(f.pages[r.page],{items:r.item,lastTrip:trip})
        this.db.prepare('UPDATE files SET pages=? WHERE owner=? AND id=?').run(JSON.stringify(f.pages),this.owner,f.id)
      }
      this.db.exec('COMMIT')
    }catch(e){this.db.exec('ROLLBACK');throw e}
    return id
  }
  batch(id,employee){
    const b=this.db.prepare('SELECT * FROM batches WHERE owner=? AND id=? AND employee=? AND expires>?')
      .get(this.owner,id,employee,now())
    check(b,'这份票据已失效，请回到发票夹重新核对并生成')
    return {trip:b.trip,items:JSON.parse(b.rows).map(r=>r.item)}
  }
  close(){this.db.close()}
}

// Read only the current policy document from the authorized finance library.
export async function travelDocument(signal,env=process.env){
  return (await financeDocuments(signal,env,false)).travel
}
export async function financeDocuments(signal,env=process.env,claim=true){
  const {url,key}=officeService(env,'KB')||{}
  check(url&&key,'知识库配置无效')
  async function read(path,retry=true){
    const timeout=AbortSignal.timeout(20000)
    const res=await fetch(url+'/api/v1/'+path,{redirect:'error',
      headers:{'X-API-Key':key},signal:signal?AbortSignal.any([timeout,signal]):timeout}).catch(error=>{
        if(retry&&!signal?.aborted&&(error.name==='TimeoutError'||['UND_ERR_SOCKET','ECONNRESET','ETIMEDOUT'].includes(error.cause?.code)))return null
        throw error
      })
    if(!res)return read(path,false)
    check(res.ok,'制度库暂不可用，请稍后重试')
    const body=await res.json()
    check(Array.isArray(body.data)&&!body.has_more&&!body.truncated&&!(body.total>body.data.length),'未取得完整制度依据')
    return body.data
  }
  const lib=(await read('knowledge-bases')).filter(l=>l.name==='财务与差旅库')
  check(lib.length===1,'未找到财务与差旅库')
  const source={title:'差旅费用标准与出差申请规定',clause:'第四条'}
  const docs=await read('knowledge-bases/'+encodeURIComponent(lib[0].id)+'/knowledge?page=1&page_size=100')
  async function document(source,number){
    const doc=docs.filter(d=>d.title===source.title && d.parse_status==='completed')
    check(doc.length===1,'无法唯一确定现行制度')
    const chunks=await read('chunks/'+encodeURIComponent(doc[0].id)+'?page=1&page_size=100')
    const text=chunks.filter(c=>c.knowledge_id===doc[0].id && c.is_enabled!==false)
      .sort((a,b)=>a.chunk_index-b.chunk_index).map(c=>c.content).join('\n')
    if(number){
      const issuer=documentIssuer(text,number)
      check(issuer,'无法核实制度发文单位和文号')
      return {text,source:{...source,number:policyNumber(issuer,number)}}
    }
    return {text,source}
  }
  const notice='关于 '+today().slice(0,4)+' 年 12 月报销截止时间的通知'
  const [travel,expense,cutoff]=await Promise.all([document(source,20),
    claim&&document({title:'费用报销管理办法'},21),
    claim&&today().slice(5,7)==='12'&&docs.some(d=>d.title===notice)&&document({title:notice})])
  return {travel,expense,cutoff}
}
export async function readPolicy(grade,signal,env=process.env){
  const {text,source}=await travelDocument(signal,env)
  const policy=shanghaiPolicy([text],[source],grade)
  check(policy,'未核实适用的上海差旅标准，目前仅支持 P6–P7')
  return policy
}

export async function reviewBatch(vault,id,ctx,gate,signal,policyReader=readPolicy){
  gate.invalidate()
  const client=await gate.connect(signal)
  const {me,rows}=await readOwner(client)
  const {trip,items}=vault.batch(id,me.工号)
  const detail=await ownDetail(client,rows,trip)
  const [schema,policy]=await Promise.all([client.schema(),policyReader(me.职级,signal)])
  const message=[trip,...items.map(r=>[r.date,r.type,r.amount+'元','票号 '+r.invoice_no,r.invoice_title,r.nights?r.nights+'晚':''].join(' '))].join('\n')
  const turn=randomUUID()
  const {draft,...review}=prepare({message,turn,employee:me,rows,details:new Map([[trip,detail]]),policy,schema,asOf:today()},
    {trip_no:trip,items})
  vault.batch(id,me.工号)
  check(!signal?.aborted,'已中止核对')
  if(draft){
    draft.invoiceBatch=id
    draft.version=review.result.version=(ctx.employee?.工号===me.工号?ctx.draft?.version??0:0)+1
    Object.assign(ctx,{employee:me,policy,draft})
    gate.review(me.工号,draft,review)
    bindBatch(vault,gate,draft)
  }
  return {...review,local_only:true}
}

export function bindBatch(vault,gate,draft){
  if(!vault||!gate.plan||!draft?.invoiceBatch)return
  gate.plan.validBatch=()=>{
    try{vault.batch(draft.invoiceBatch,draft.employee);return true}catch{return false}
  }
}
