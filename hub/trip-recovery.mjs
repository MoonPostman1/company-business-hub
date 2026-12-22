import {DatabaseSync} from 'node:sqlite'
import {closeSync,openSync,chmodSync} from 'node:fs'
import {tripKey,tripSignature} from './oa/trip.js'
import {scopeOf,submit} from './oa/oa-records.js'

// Separate from the shared, fingerprint-only duplicate guard. Never restore a
// grant, an arbitrary chat message, or an unverified draft from this cache.
export class TripRecovery {
  constructor(path=':memory:'){
    if(path!==':memory:'){
      closeSync(openSync(path,'a',0o600))
      chmodSync(path,0o600)
    }
    this.db=new DatabaseSync(path)
    this.db.exec('PRAGMA busy_timeout=3000; PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS pending(attempt TEXT PRIMARY KEY, scope TEXT UNIQUE NOT NULL, data TEXT NOT NULL, total REAL NOT NULL, origin TEXT, missing INTEGER NOT NULL)')
  }
  save(record,missing=false){
    const {scope,attempt,signature,amount,employee,payload:{data}}=record
    if(scope!==scopeOf(employee,submit,tripKey(data))||tripSignature(data,amount/100)!==signature)throw Error('原行程与提交记录不一致')
    this.db.prepare('INSERT OR REPLACE INTO pending VALUES (?,?,?,?,?,?)')
      .run(attempt,scope,JSON.stringify(data),amount/100,record.review?.origin??null,Number(missing))
  }
  list(ledger,employee){
    const result=[]
    for(const row of this.db.prepare('SELECT * FROM pending ORDER BY rowid DESC').all()){
      const claim=ledger.get(row.scope)
      if(claim?.attempt!==row.attempt)continue
      let data
      try{data=JSON.parse(row.data)}catch{continue}
      if(!data||tripSignature(data,row.total)!==claim.signature)continue
      const no=tripKey(data)
      if(scopeOf(employee,submit,no)!==row.scope)continue
      const input={...data}
      if(row.origin)input.origin=row.origin
      if(input.over_standard_reason)input.over_standard_reason=input.over_standard_reason.replace(/^预计每晚 [\d.]+ 元。/,'')
      result.push({no,claim,input,missing:!!row.missing,total:row.total})
    }
    return result
  }
  remove(attempt){this.db.prepare('DELETE FROM pending WHERE attempt=?').run(attempt)}
  close(){this.db.close()}
}

export function overlaps(rows,x){
  return rows.filter(r=>{
    if(r.form_code!=='TRIP'||!['审批中','已通过'].includes(r.status))return false
    const [start,end]=r.dates?.match(/\d{4}-\d\d-\d\d/g)||[]
    return start<=x.end_date&&end>=x.start_date
  }).map(r=>[r.destination,r.dates,r.application_no,r.status].join(' · '))
}
export const routeLabel=x=>x.destination+' '+x.start_date+' 至 '+x.end_date
export const lookupTrip=/^(?:查询提交结果|核实操作结果|核实上次出差申请|查询出差申请提交结果)(?:\s*(行程-[a-f0-9]{20}))?[。！？?]*$/
export const restoreTrip='重新核对原草稿'
