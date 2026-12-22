// Local rehearsal only. Neither a model tool nor a transport to Yunfan OA.
import {createHash,randomUUID} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {snapshot} from '../../hub/oa/snapshot.js'
import {today} from '../../hub/oa/expense.js'

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const operation='yunfan_simulate_expense'
const blocked=reason=>({state:'blocked',reason,simulation:true})
const unknown=()=>({state:'unknown',simulation:true,reason:'模拟请求结果未知，禁止重提。请发送“查询模拟回执”核对。'})
const duplicate=()=>blocked('同一原单已有模拟请求，请查询模拟回执。')
const format=v=>Number(v).toFixed(2)
const status='模拟审批中'

// The claim survives process restarts and is acquired before sending. A lost
// response must not release it. The receipt table models the isolated service.
export class SimulationStore {
  constructor(path){
    this.db=new DatabaseSync(path)
    this.db.exec(`
      PRAGMA busy_timeout=2500;
      CREATE TABLE IF NOT EXISTS claims(
        scope TEXT PRIMARY KEY, digest TEXT NOT NULL, attempt TEXT UNIQUE NOT NULL,
        amount INTEGER NOT NULL, created TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS receipts(
        attempt TEXT PRIMARY KEY, number TEXT UNIQUE NOT NULL, amount INTEGER NOT NULL,
        digest TEXT NOT NULL, status TEXT NOT NULL
      );`)
  }
  claim(record){
    const {scope,digest,attempt,amount}=record
    return this.db.prepare('INSERT OR IGNORE INTO claims VALUES(?,?,?,?,?)')
      .run(scope,digest,attempt,amount,new Date().toISOString()).changes===1
  }
  lookup(scope){
    const row=this.db.prepare(`SELECT c.amount,c.digest,r.amount AS paid,r.digest AS seen,r.number,r.status
      FROM claims c LEFT JOIN receipts r ON c.attempt=r.attempt WHERE c.scope=?`).get(scope)
    if(!row)return null
    if(!row.number?.startsWith('SIM-')||row.paid!==row.amount||row.seen!==row.digest||row.status!==status)return unknown()
    return {state:'done',simulation:true,number:row.number,total:row.amount/100,status}
  }
  async send({attempt,amount,digest}){
    const number='SIM-'+randomUUID().slice(0,12).toUpperCase()
    this.db.prepare('INSERT INTO receipts VALUES(?,?,?,?,?)').run(attempt,number,amount,digest,status)
    return {ok:true,number,status}
  }
  close(){this.db.close()}
}

export class Submission {
  constructor(session,store,audit=()=>{},timeout=90000){
    this.session=session
    this.store=store
    this.audit=audit
    this.timeout=timeout
    this.consumed=new Set()
  }
  invalidate(){
    this.current=null
    this.pending?.cancel.abort()
  }
  clear(){
    this.invalidate()
    this.task=null
    this.identity=null
    this.scope=null
  }
  review(employee,draft,review){
    this.invalidate()
    if(!draft || !employee || draft.employee!==employee){this.clear();return}
    const identity=hash([employee,draft.trip_no])
    if(identity!==this.identity){
      this.task=randomUUID()
      this.identity=identity
      this.scope=null
    }
    const record=snapshot(this.session,this.task,employee,draft,review,operation)
    if(!record)return
    this.current={record,draft,review,employee}
    this.scope=record.scope
    this.log('reviewed',record)
  }
  log(action,record){
    this.audit('simulation',{action,task:this.task,version:record.version,
      attempt:record.attempt,digest:record.digest.slice(0,16)})
  }
  // Only events appended by the host in this exact session count. A string
  // in a message, a model response, or a child session cannot satisfy either.
  observe(event){
    const pending=this.pending
    if(!pending)return
    const d=event.data
    if(event.type==='approval/asked' && d.toolName===operation && d.reason===pending.reason && d.id){
      pending.id=d.id
    }
    if(event.type==='approval/decided' && pending.id && d.id===pending.id){
      pending.outcome=d.outcome
    }
    if(event.type==='agent/inbox/spliced' && d.inserted?.some(m=>m.source?.kind==='user')){
      pending.cancel.abort()
    }
  }
  lookup(){
    return this.scope && this.store.lookup(this.scope) || blocked('本次演练还没有模拟回执。')
  }
  async confirm({message,agent,approval,signal,employee}){
    const cmd=message?.content?.length===1 && message.content[0].type==='text'
      && message.content[0].text.trim().match(/^确认提交(?:\s*[vV](\d+))?[。！!]?$/)
    if(!cmd||message.source?.kind!=='user'||!message.source.rpcId||!message.id||agent.id!==this.session ||
        this.consumed.has(message.source.rpcId))return blocked('需要本人重新核对当前版本。')
    this.consumed.add(message.source.rpcId)
    const current=this.current
    if(!current||employee!==current.employee||this.pending)return blocked('没有可授权的已核对草稿，或正在处理。')
    const record={...current.record,attempt:randomUUID()}
    const valid=()=>this.current===current && record.day===today() &&
      snapshot(this.session,this.task,employee,current.draft,current.review,operation)?.digest===record.digest
    if((cmd[1] && Number(cmd[1])!==record.version)||!valid())return blocked('草稿已变更，请重新核对。')
    if(this.store.lookup(record.scope)){this.log('duplicate',record);return duplicate()}
    if(!approval?.request||signal?.aborted)return blocked('平台授权不可用，本次未提交。')
    const lines=record.payload.data.items.map((r,i)=>(i+1)+' · '+r.date+' '+r.type+(r.nights?' '+r.nights+'晚':'')+' ¥'+format(r.amount))
    const reason='仅本机模拟，不写入 OA。确认提交差旅报销 v'+record.version+'？\n'+
      record.payload.data.trip_no+' · '+lines.length+' 笔 · ¥'+format(record.amount/100)+'\n'+lines.join('\n')+
      '\n本次摘要 '+record.digest.slice(0,12)+'，只允许一次。'
    const pending={reason,cancel:new AbortController()}
    this.pending=pending
    const deadline=AbortSignal.timeout(this.timeout)
    const requestSignal=AbortSignal.any([pending.cancel.signal,deadline,...(signal?[signal]:[])])
    try{
      this.log('confirmed',record)
      let outcome
      try{
        outcome=await Promise.race([
          approval.request({agent,toolName:operation,reason,signal:requestSignal}),
          new Promise(resolve=>{
            if(requestSignal.aborted)resolve('cancelled')
            else requestSignal.addEventListener('abort',()=>resolve('cancelled'),{once:true})
          })
        ])
      }catch{outcome='unavailable'}
      if(outcome!=='allowed-once'||pending.outcome!==outcome||requestSignal.aborted||!valid()){
        const action=requestSignal.aborted?'cancelled':outcome==='rejected'?'rejected':'unavailable'
        this.log(action,record)
        return {state:action,simulation:true,reason:'未提交，保留草稿。再次核对后可重新发送确认提交。'}
      }
      this.log('allowed-once',record)
      if(!this.store.claim(record))return duplicate()
      this.log('sending',record)
      let timer
      try{
        const reply=await Promise.race([this.store.send(record),new Promise(resolve=>{
          timer=setTimeout(()=>resolve(null),this.timeout)
        })])
        const verified=this.store.lookup(record.scope)
        if(reply?.ok===true && verified?.state==='done' && reply.number===verified.number && reply.status===verified.status){
          this.log('done',record)
          return verified
        }
      }catch{/* A transport error cannot prove the request was never received. */}
      finally{clearTimeout(timer)}
      this.log('unknown',record)
      return unknown()
    }finally{
      pending.cancel.abort()
      if(this.pending===pending)this.pending=null
    }
  }
}
