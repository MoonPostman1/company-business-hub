import {opsDDL,opsStore} from './ops-store.mjs'
import {historyOwner} from './delegation.mjs'
import {randomUUID} from 'node:crypto'
import {Pool} from 'pg'
import {createClient} from 'redis'
import {hash,check,permit,memoryText} from './core.mjs'
import {apply,scheduled,actor,visibleCard} from './business.mjs'
const canonical=v=>JSON.stringify(v,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x)
const digest=v=>hash(canonical(v))
const address=(space,uid,key)=>space+'/'+uid+'/'+key
// Both adapters store the same JSON projection. Runtime locks and TravelThread
// (which holds OA clients, approval callbacks and live drafts) stay in session.
const sensitive=new Set(['_vectors','lat','lng','gps','voucher','key','visitor_key','apiKey','api_key','token','Authorization','authorization'])
const threadConflict='对话已在其他窗口更新，请刷新后继续。'
const taken='此编号或登录名不可用，请换一个。'
export function threadBody({id,title,at,rows,context,pending,expires,revision},visitor=false){
  // Keep only an invalidation marker for desktop card history. The preview
  // cache is also the visitor's transient session, so it retains active card IDs.
  const body=JSON.parse(JSON.stringify({id,title,at,rows,context,pending,expires,revision},function(key,v){
    if(sensitive.has(key)||key==='address'&&(this.lat!=null||this.lng!=null))return
    if(!visitor&&v&&['confirm_card_id','pending'].includes(key)&&typeof v==='string')return 'expired'
    if(typeof v!=='string')return v
    return memoryText(v)
  }))
  if(!visitor)for(const row of body.rows)if(row.data?.card){
    row.data.card={confirm_card_id:'expired'}
    delete row.data.fields
    delete row.data.tool_call
  }
  for(const row of body.rows){
    // Download tickets are bound to the current login, like trip grants.
    if(row.data?.quarterly)delete row.data.quarterly
    const trip=row.data?.trip
    if(!trip)continue
    delete trip.auth
    delete trip.turn
    delete trip.files
    trip.archived=true
    if(trip.phase==='authorize'){
      trip.phase='stopped'
      row.message='会话已切换或重连，原授权已失效，请重新核对。'
      row.data.reply_to_user=row.message
    }
  }
  return body
}
// Tests and isolated hosted previews. The desktop launcher always uses PostgreSQL.
export function memory(initial,{log=[],done=new Map(),threads=new Map(),preferences=new Map(),checkpoints=new Map(),visitor=false}={}){
  let state=structuredClone(initial)
  const accounts=new Map()
  const aliasOf=name=>[...accounts].find(([,a])=>a.loginName===name)?.[0]
  return {operations:visitor?undefined:opsStore(),read:async()=>structuredClone(state),audit:async()=>structuredClone(log),close:async()=>{},
    logOperation:async(uid,request_id,operation,at)=>{log.unshift({at,uid,request_id,action:'ops.'+operation,changes:[]})},
    readAccount:async uid=>structuredClone(accounts.get(uid)),
    loginOwner:async name=>aliasOf(name),
    finishSetup:async(id,user,next)=>{
      if(!id||state.setupId!==id||state.users.length||accounts.size)return false
      accounts.set(user.id,structuredClone(next))
      state.users.push(structuredClone(user))
      delete state.setupId
      return true
    },
    accountRevision:async uid=>accounts.get(uid)?.revision,
    setAccount:async(uid,expected,next)=>{
      if(accounts.get(uid)?.revision!==expected||!state.users.some(v=>v.id===uid&&!v.disabled))return false
      if(next.loginName){
        const other=aliasOf(next.loginName)
        check((!other||other===uid)&&!state.users.some(u=>u.id.toUpperCase()===next.loginName),taken,409)
      }
      accounts.set(uid,structuredClone(next))
      return true
    },
    readPreferences:async uid=>structuredClone(preferences.get(uid)),
    writePreferences:async(uid,body)=>{if(body)preferences.set(uid,structuredClone(body));else preferences.delete(uid)},
    readCheckpoint:async(uid,id)=>structuredClone(checkpoints.get(uid)?.get(id)),
    writeCheckpoint:async(uid,id,point)=>{
      if(!checkpoints.has(uid))checkpoints.set(uid,new Map())
      const map=checkpoints.get(uid)
      if(!map.has(id)||map.get(id).at<=point.at)map.set(id,structuredClone(point))
    },
    readThreads:async(uid,known={})=>[...(threads.get(uid)?.values()||[])].sort((a,b)=>b.at-a.at).map(t=>
      known[t.id]===(t.revision??0)?{id:t.id,revision:t.revision??0}:structuredClone({revision:0,...t})),
    writeThread:async(uid,thread)=>{
      if(!threads.has(uid))threads.set(uid,new Map())
      const prior=threads.get(uid).get(thread.id)
      check(prior?(prior.revision??0)===thread.revision:thread.revision==null,threadConflict,409)
      const revision=(thread.revision??0)+1
      threads.get(uid).set(thread.id,threadBody({...thread,revision},visitor))
      thread.revision=revision
    },
    removeThread:async(uid,id,revision)=>{
      const prior=threads.get(uid)?.get(id)
      if(revision!==undefined&&(!prior||(prior.revision??0)!==revision))return false
      return threads.get(uid)?.delete(id)
    },
    removeHistory:async(uid,ids,clearPreferences,owner=uid)=>{
      for(const id of ids)threads.get(uid)?.delete(id)
      if(clearPreferences){preferences.delete(owner);checkpoints.delete(owner)}
    },
    run:async(uid,id,ticket,fn)=>{
      const key=uid+'#'+id,hit=done.get(key)
      if(hit){check(hit.ticket===ticket,'请求号已占用。',409);return hit.result}
      const copy=structuredClone(state),record=fn(copy)
      if(!record)return
      for(const u of copy.users.slice(state.users.length))check(!aliasOf(u.id.toUpperCase()),taken,409)
      if(record.revoke)accounts.delete(record.revoke)
      state=copy;log.unshift(record.audit)
      if(id)done.set(key,{ticket,result:record.result})
      return record.result
    }}
}
const ddl=[
  ...opsDDL,
  'CREATE TABLE IF NOT EXISTS hub_org(space text PRIMARY KEY, data jsonb NOT NULL)',
  'CREATE TABLE IF NOT EXISTS hub_accounts(space text NOT NULL,user_id text NOT NULL,revision uuid NOT NULL,body jsonb NOT NULL,PRIMARY KEY(space,user_id))',
  "CREATE UNIQUE INDEX IF NOT EXISTS hub_login_name ON hub_accounts(space,(body->>'loginName')) WHERE body ? 'loginName'",
  'CREATE TABLE IF NOT EXISTS hub_preferences(space text, user_id text, body jsonb NOT NULL, PRIMARY KEY(space,user_id))',
  'CREATE TABLE IF NOT EXISTS hub_checkpoints(space text,user_id text,id text,body jsonb NOT NULL,PRIMARY KEY(space,user_id,id))',
  'CREATE TABLE IF NOT EXISTS hub_threads(space text, user_id text, id text, at bigint, body jsonb NOT NULL, PRIMARY KEY(space,user_id,id))',
  'CREATE TABLE IF NOT EXISTS hub_documents(space text,kind text,id text,body jsonb NOT NULL,PRIMARY KEY(space,kind,id))',
  "CREATE UNIQUE INDEX IF NOT EXISTS hub_phone ON hub_documents(space,(body->>'phone')) WHERE kind='customers'",
  "CREATE UNIQUE INDEX IF NOT EXISTS hub_invoice_active_v2 ON hub_documents(space,(body#>>'{data,key}')) WHERE kind='requests' AND body->>'kind'='报销' AND body->>'status' NOT IN ('已驳回','已撤回')",
  "DROP INDEX IF EXISTS hub_invoice",
  "CREATE TABLE IF NOT EXISTS audit_log (seq bigserial primary key,space text NOT NULL,user_id text NOT NULL,request_id text,ticket text,at bigint,details jsonb,result jsonb,UNIQUE(space,user_id,request_id))"
]
const series=['users','clock','customers','projects','requests','assets','stock','alloc','events','policies','messages','progress','tasks','subscriptions','delegations']
const base=s=>({config:s.config,runs:s.runs,...s.setupId&&{setupId:s.setupId}})
function flatten(s){
  const rows=new Map()
  for(const k of series)for(const r of s[k]||[])rows.set(k+'/'+r.id,{kind:k,id:r.id,body:r})
  return rows
}
async function insert(client,space,rows){
  if(!rows.length)return
  await client.query('INSERT INTO hub_documents SELECT $1,kind,id,body FROM jsonb_to_recordset($2::jsonb) AS t(kind text,id text,body jsonb) ON CONFLICT(space,kind,id) DO UPDATE SET body=excluded.body',[space,JSON.stringify(rows)])
}
export async function ensureSchema(c){
  await c.query('SELECT pg_advisory_xact_lock(15649941)')
  for(const sql of ddl)await c.query(sql)
}
export async function postgres(url,space,initial,cacheURL,{syncDirectory=true,existingOnly=false}={}){
  const pool=new Pool({connectionString:url,max:15,connectionTimeoutMillis:4000})
  pool.on('error',()=>console.warn('数据库连接中断，将重新连接。'))
  const cache=cacheURL?createClient({url:cacheURL,disableOfflineQueue:true,socket:{connectTimeout:1800,reconnectStrategy:n=>n>3?false:500}}):null
  cache?.on('error',()=>{})
  if(cache)await cache.connect().catch(()=>console.warn('Redis 不可用，继续使用 PostgreSQL 的请求唯一约束。'))
  async function tx(work){
    const c=await pool.connect()
    try{
      await c.query('BEGIN')
      const result=await work(c)
      await c.query('COMMIT')
      return result
    }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e}
    finally{c.release()}
  }
  await tx(async c=>{
    await ensureSchema(c)
    if(existingOnly){
      check((await c.query('SELECT 1 FROM hub_org WHERE space=$1',[space])).rowCount===1,'未找到已恢复的账本，原环境保持不变。',409)
      return
    }
    const add=await c.query('INSERT INTO hub_org VALUES ($1,$2) ON CONFLICT DO NOTHING',[space,base(initial)])
    if(add.rowCount)await insert(c,space,[...flatten(initial).values()])
    else if(syncDirectory){
      const existing=await c.query("SELECT id FROM hub_documents WHERE space=$1 AND kind='users'",[space])
      const keep=initial.users.map(u=>u.id)
      check(existing.rows.every(x=>keep.includes(x.id)),'已有员工请通过 disabled 停用，保留历史人员记录。')
      await insert(c,space,initial.users.map(body=>({kind:'users',id:body.id,body})))
    }
  }).catch(async err=>{
    if(cache?.isOpen)await cache.quit().catch(()=>{})
    await pool.end()
    throw err
  })
  async function load(c,lock){
    // Serialize changes across modules; the org lock also covers new invoices and stock rows.
    const s=(await c.query('SELECT data FROM hub_org WHERE space=$1'+(lock?' FOR UPDATE':''),[space])).rows[0].data
    for(const k of series)s[k]=[]
    const {rows}=await c.query("SELECT kind,body FROM hub_documents WHERE space=$1 ORDER BY kind, (body->>'at')::bigint NULLS FIRST, id"+(lock?' FOR UPDATE':''),[space])
    for(const row of rows)s[row.kind].push(row.body)
    return s
  }
  const aliasOwner=async(c,name)=>(await c.query(
    "SELECT user_id FROM hub_accounts WHERE space=$1 AND body ? 'loginName' AND body->>'loginName'=$2",[space,name])).rows[0]?.user_id
  return {pool,cache,space,operations:opsStore(pool,space),read:()=>tx(async c=>{
      await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
      return load(c,false)
    }),
    audit:async()=>(await pool.query('SELECT details FROM audit_log WHERE space=$1 ORDER BY seq DESC LIMIT 150',[space])).rows.map(v=>v.details),
    logOperation:async(uid,request_id,operation,at)=>pool.query(
      'INSERT INTO audit_log(space,user_id,at,details) VALUES($1,$2,$3,$4)',
      [space,uid,at,{at,uid,request_id,action:'ops.'+operation,changes:[]}]),
    // Login records never participate in the business ledger, view(), audit or exports.
    loginOwner:name=>aliasOwner(pool,name),
    finishSetup:(id,user,{revision,...body})=>tx(async c=>{
      // This lock and the one-time marker cover simultaneous tabs and processes.
      const org=await c.query('SELECT data FROM hub_org WHERE space=$1 FOR UPDATE',[space])
      if(!id||org.rows[0]?.data.setupId!==id)return false
      if((await c.query("SELECT 1 FROM hub_documents WHERE space=$1 UNION ALL SELECT 1 FROM hub_accounts WHERE space=$1 LIMIT 1",[space])).rowCount)return false
      await c.query("INSERT INTO hub_documents VALUES ($1,'users',$2,$3)",[space,user.id,user])
      await c.query('INSERT INTO hub_accounts VALUES ($1,$2,$3,$4)',[space,user.id,revision,body])
      await c.query("UPDATE hub_org SET data=data-'setupId' WHERE space=$1",[space])
      return true
    }),
    readAccount:async uid=>{
      const row=(await pool.query('SELECT revision,body FROM hub_accounts WHERE space=$1 AND user_id=$2',[space,uid])).rows[0]
      return row&&{...row.body,revision:row.revision}
    },
    accountRevision:async uid=>(await pool.query('SELECT revision FROM hub_accounts WHERE space=$1 AND user_id=$2',[space,uid])).rows[0]?.revision,
    // Exactly one concurrent activation, change or reissue may consume a revision.
    setAccount:async(uid,expected,{revision,...body})=>{
      const values=[space,uid,revision,body]
      // A delayed invitation may arrive after an administrator has disabled
      // the employee. Serialize initial issuance against that one directory row.
      if(expected===undefined)return tx(async c=>{
        const user=await c.query("SELECT body FROM hub_documents WHERE space=$1 AND kind='users' AND id=$2 FOR SHARE",[space,uid])
        if(!user.rowCount||user.rows[0].body.disabled)return false
        return (await c.query('INSERT INTO hub_accounts(space,user_id,revision,body) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',values)).rowCount===1
      })
      const change=async c=>(await c.query('UPDATE hub_accounts SET revision=$3,body=$4 WHERE space=$1 AND user_id=$2 AND revision=$5',[...values,expected])).rowCount===1
      if(!body.loginName)return change(pool)
      // Serialize namespace changes with enrollment, while keeping credentials
      // out of employee records, organization exports and business audit logs.
      return tx(async c=>{
        await c.query('SELECT 1 FROM hub_org WHERE space=$1 FOR UPDATE',[space])
        const other=await aliasOwner(c,body.loginName)
        const employee=await c.query("SELECT 1 FROM hub_documents WHERE space=$1 AND kind='users' AND upper(id)=$2",[space,body.loginName])
        check(!employee.rowCount&&(!other||other===uid),taken,409)
        return change(c)
      })
    },
    readPreferences:async uid=>(await pool.query('SELECT body FROM hub_preferences WHERE space=$1 AND user_id=$2',[space,uid])).rows[0]?.body,
    writePreferences:async(uid,body)=>{
      if(body)await pool.query('INSERT INTO hub_preferences VALUES ($1,$2,$3) ON CONFLICT(space,user_id) DO UPDATE SET body=excluded.body',[space,uid,body])
      else await pool.query('DELETE FROM hub_preferences WHERE space=$1 AND user_id=$2',[space,uid])
    },
    readCheckpoint:async(uid,id)=>(await pool.query('SELECT body FROM hub_checkpoints WHERE space=$1 AND user_id=$2 AND id=$3',[space,uid,id])).rows[0]?.body,
    writeCheckpoint:async(uid,id,point)=>{
      await pool.query(`INSERT INTO hub_checkpoints(space,user_id,id,body) VALUES($1,$2,$3,$4)
        ON CONFLICT(space,user_id,id) DO UPDATE SET body=excluded.body
        WHERE (hub_checkpoints.body->>'at')::bigint <= (excluded.body->>'at')::bigint`,[space,uid,id,point])
    },
    readThreads:async(uid,known={})=>(await pool.query(`SELECT CASE WHEN ($3::jsonb->>id)::int=coalesce((body->>'revision')::int,0)
      THEN jsonb_build_object('id',id,'revision',coalesce((body->>'revision')::int,0)) ELSE body END AS body
      FROM hub_threads WHERE space=$1 AND user_id=$2 ORDER BY at DESC,id`,[space,uid,known])).rows.map(r=>({revision:0,...r.body})),
    writeThread:async(uid,thread)=>{
      const revision=(thread.revision??0)+1
      const args=[space,uid,thread.id,thread.at,threadBody({...thread,revision})]
      // A stale login cannot overwrite a later turn or recreate a deleted chat.
      const saved=thread.revision==null
        ?await pool.query('INSERT INTO hub_threads(space,user_id,id,at,body) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',args)
        :await pool.query("UPDATE hub_threads SET at=$4,body=$5 WHERE space=$1 AND user_id=$2 AND id=$3 AND coalesce((body->>'revision')::int,0)=$6",[...args,thread.revision])
      check(saved.rowCount===1,threadConflict,409)
      thread.revision=revision
    },
    removeThread:async(uid,id,revision)=>(await pool.query("DELETE FROM hub_threads WHERE space=$1 AND user_id=$2 AND id=$3 AND ($4::int IS NULL OR coalesce((body->>'revision')::int,0)=$4)",[space,uid,id,revision])).rowCount===1,
    removeHistory:async(uid,ids,clearPreferences,owner=uid)=>{
      // Delete only the conversations shown in the confirmation dialog.
      // A concurrent new conversation and the business ledger are independent.
      await pool.query('WITH cleared AS (DELETE FROM hub_checkpoints WHERE space=$1 AND user_id=$5 AND $4::boolean), removed AS (DELETE FROM hub_threads WHERE space=$1 AND user_id=$2 AND id=ANY($3::text[])) DELETE FROM hub_preferences WHERE space=$1 AND user_id=$5 AND $4::boolean',
        [space,uid,ids,clearPreferences,owner])
    },
    close:async()=>{if(cache?.isOpen)await cache.quit().catch(()=>{});await pool.end()},
    run:async(uid,id,ticket,fn)=>{
      const key='yf:done:'+address(space,uid,id)
      if(id&&cache?.isReady){
        const prior=await cache.get(key).catch(()=>null)
        if(prior)check(prior===ticket,'请求号已占用，请刷新后重新核对。',409)
      }
      const result=await tx(async c=>{
        const s=await load(c,true)
        if(id){
          const hit=(await c.query('SELECT result,ticket FROM audit_log WHERE space=$1 AND user_id=$2 AND request_id=$3',[space,uid,id])).rows[0]
          if(hit){check(hit.ticket===ticket,'请求号已占用，请重新核对。',409);return hit.result}
        }
        const before=new Map([...flatten(s)].map(([k,v])=>[k,digest(v.body)]))
        const rec=fn(s)
        if(!rec)return
        const changed=[...flatten(s)].filter(([k,v])=>digest(v.body)!==before.get(k)).map(([,v])=>v)
        for(const row of changed)if(row.kind==='users'&&!before.has('users/'+row.id))
          check(!await aliasOwner(c,row.id.toUpperCase()),taken,409)
        if(rec.revoke)await c.query('DELETE FROM hub_accounts WHERE space=$1 AND user_id=$2',[space,rec.revoke])
        await insert(c,space,changed)
        await c.query('UPDATE hub_org SET data=$2 WHERE space=$1',[space,base(s)])
        await c.query('INSERT INTO audit_log(space,user_id,request_id,ticket,at,details,result) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [space,uid,id,ticket,rec.audit.at,rec.audit,rec.result])
        return rec.result
      })
      if(id&&cache?.isReady)await cache.set(key,ticket,{EX:86400}).catch(()=>{})
      return result
    }}
}

const snap=card=>{
  const copy=structuredClone(card)
  if(card.action==='customer')delete copy.data.at
  if(card.action==='progress')delete copy.data.at
  if(card.action==='checkin')delete copy.data.stamp
  return digest(copy)
}
const audit=(state,before,at,uid,action,id)=>{
  const changes=[]
  for(const [key,r] of flatten(state)){
    const after=digest(r.body)
    if(after!==before.get(key))changes.push({key,before:before.get(key),after})
  }
  if(before.get('config')!==digest(state.config))changes.push({key:'config',before:before.get('config'),after:digest(state.config)})
  return {at,uid,action,request_id:id,changes}
}
function snapshot(s){
  const table=new Map([...flatten(s)].map(([key,v])=>[key,digest(v.body)]))
  table.set('config',digest(s.config))
  return table
}
export function service(store,clock=Date.now,cards=new Map(),{manageDirectory=true}={}){
  const prune=now=>{for(const [id,c] of cards)if(c.expires<now)cards.delete(id)}
  async function preview(user,session,action,input,files={},state,origin){
    if(action==='organization')check(manageDirectory,'员工目录由外部账号文件维护，暂不支持在此变更。',403)
    const now=clock(),id=input.request_id||randomUUID(),token=randomUUID()
    check(typeof id==='string'&&/^[A-Za-z0-9_-]{8,90}$/.test(id),'request_id 须为 8 至 90 位字母、数字、横线或下划线。')
    const s=state?structuredClone(state):await store.read()
    const authority=historyOwner(s,actor(s,user),now)
    const data=structuredClone(input)
    // Business IDs must be independent of client-supplied idempotency keys.
    const recordId=randomUUID()
    const card={...apply(s,user,action,data,now,recordId,files),request_id:id}
    prune(now)
    check(cards.size<3000,'待确认操作过多，请稍后再试。')
    const expires=now+10*60000
    cards.set(token,{user,session,authority,action,id,origin,recordId,data,files,expires,fingerprint:snap(card)})
    return visibleCard({...card,confirm_card_id:token,need_human_confirm:true,expires,preview:true},actor(s,user))
  }
  async function confirm(user,session,{request_id:id,confirm_card_id:token}){
    check(typeof token==='string'&&typeof id==='string'&&id.length<=90&&token.length<=60,'请从当前确认卡操作。')
    const ticket=digest([session,token])
    const origin=cards.get(token)?.origin
    const result=await store.run(user,id,ticket,s=>{
      const c=cards.get(token),now=clock()
      check(c&&c.expires>=now,'确认卡已过期，请重新核对。',409)
      permit(c.user===user&&c.session===session&&c.id===id)
      check(c.authority===historyOwner(s,actor(s,user),now),'账号权限已变化，请重新登录后核对。',409)
      const before=snapshot(s)
      const card={...apply(s,user,c.action,c.data,now,c.recordId,c.files),request_id:id}
      check(snap(card)===c.fingerprint,'数据或打卡时间已变化，请刷新后重新核对。',409)
      const entry=audit(s,before,now,user,c.action,id)
      entry.description=card.data.task_id?'任务'+card.data.operation:card.title
      entry.subject=(card.action==='organization'&&card.data.target_user_id)||card.data.task_id||card.data.assignments?.[0]?.task_id||card.data.apply_id||card.data.project_id||card.data.asset_sn||c.recordId
      entry.fingerprint=c.fingerprint
      const revoke=c.action==='organization'&&['停用','离职交接'].includes(c.data.operation)?c.data.target_user_id:undefined
      return {audit:entry,revoke,result:visibleCard({...card,committed:true,need_human_confirm:false,confirmed_at:now},actor(s,user))}
    })
    if(result?.committed&&origin)await store.operations?.confirmed(origin).catch(()=>console.warn('确认计数暂未更新。'))
    return result
  }
  async function tick(){
    return store.run('system',null,null,s=>{
      if(s.setupId)return
      const now=clock(),n=s.runs.length,before=snapshot(s)
      scheduled(s,now)
      const entry=audit(s,before,now,'system','巡检',null)
      if(entry.changes.length||s.runs.length!==n)return {audit:entry,result:{count:entry.changes.length}}
    })
  }
  function discard(user,session,token){
    const c=cards.get(token)
    if(c){permit(c.user===user&&c.session===session);cards.delete(token)}
    return {ok:true}
  }
  function endSession(id){
    for(const [token,card] of cards)if(card.session===id)cards.delete(token)
  }
  return {preview,confirm,tick,discard,endSession,read:store.read,audit:store.audit,
    readPreferences:store.readPreferences,writePreferences:store.writePreferences,
    readCheckpoint:store.readCheckpoint,writeCheckpoint:store.writeCheckpoint,
    readThreads:store.readThreads,writeThread:store.writeThread,removeThread:store.removeThread,removeHistory:store.removeHistory}
}
