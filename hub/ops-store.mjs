import {check} from './core.mjs'
import {periodStart,costOf} from './telemetry.mjs'

// Operational events have no foreign key to a user or a conversation. They
// never need the organization row lock used by business writes.
export const opsDDL=[
  'CREATE TABLE IF NOT EXISTS hub_agent_events(space text NOT NULL,id uuid NOT NULL,at bigint NOT NULL,body jsonb NOT NULL,review text,PRIMARY KEY(space,id))',
  'CREATE INDEX IF NOT EXISTS hub_event_period ON hub_agent_events(space,at DESC)',
  'CREATE TABLE IF NOT EXISTS hub_ops_settings(space text PRIMARY KEY,revision integer NOT NULL,body jsonb NOT NULL)'
]
const defaults=()=>({revision:0,prices:{},automatic:true})
export const retention=30, eventLimit=50000
const conflict='设置或审核状态已更新，请刷新后重新核对。'
export function opsStore(pool,space){
  const rows=new Map()
  let config=defaults(),pruned=0
  async function settings(){
    if(!pool)return structuredClone(config)
    const row=(await pool.query('SELECT revision,body FROM hub_ops_settings WHERE space=$1',[space])).rows[0]
    return row?{...row.body,revision:row.revision}:defaults()
  }
  async function configure(revision,{prices,automatic}){
    const body={prices,automatic}
    if(!pool){
      check(config.revision===revision,conflict,409)
      config={...structuredClone(body),revision:revision+1}
    }else{
      const q=revision===0
        ?await pool.query('INSERT INTO hub_ops_settings VALUES ($1,1,$2) ON CONFLICT DO NOTHING',[space,body])
        :await pool.query('UPDATE hub_ops_settings SET revision=revision+1,body=$2 WHERE space=$1 AND revision=$3',[space,body,revision])
      check(q.rowCount===1,conflict,409)
    }
  }
  async function prune(at){
    const cutoff=periodStart(at,retention)
    if(pruned>=cutoff)return
    if(pool)await pool.query('DELETE FROM hub_agent_events WHERE space=$1 AND at<$2',[space,cutoff])
    else for(const [id,r] of rows)if(r.at<cutoff)rows.delete(id)
    pruned=cutoff
  }
  async function record(event){
    if(!event)return
    const {id,at}=event
    await prune(at)
    if(event.models.length){
      const {prices}=await settings()
      for(const m of event.models)m.cost=costOf(m,prices[m.provider])
    }
    const review=event.reason?'pending':null
    if(pool)await pool.query('INSERT INTO hub_agent_events(space,id,at,body,review) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',[space,id,at,event,review])
    else if(!rows.has(id))rows.set(id,{...structuredClone(event),review})
  }
  async function confirmed(id){
    if(pool)await pool.query("UPDATE hub_agent_events SET body=body||'{\"committed\":true}'::jsonb WHERE space=$1 AND id=$2 AND body->>'status'='preview'",[space,id])
    else if(rows.get(id)?.status==='preview')rows.get(id).committed=true
  }
  async function list(at,days,limit=eventLimit+1){
    const start=periodStart(at,days)
    if(!pool)return structuredClone([...rows.values()].filter(r=>r.at>=start&&r.at<=at).sort((a,b)=>b.at-a.at).slice(0,limit))
    const q=await pool.query('SELECT body,review FROM hub_agent_events WHERE space=$1 AND at BETWEEN $2 AND $3 ORDER BY at DESC,id LIMIT $4',[space,start,at,limit])
    return q.rows.map(({body,review})=>({...body,review}))
  }
  async function find(id){
    if(!pool)return structuredClone(rows.get(id))
    const r=(await pool.query('SELECT body,review FROM hub_agent_events WHERE space=$1 AND id=$2',[space,id])).rows[0]
    if(r)return {...r.body,review:r.review}
  }
  async function review(id,status,scenario){
    check(['approved','dismissed'].includes(status),conflict,409)
    if(pool){
      const result=await pool.query("UPDATE hub_agent_events SET review=$3,body=body||$4::jsonb WHERE space=$1 AND id=$2 AND review='pending'",[space,id,status,JSON.stringify({scenario})])
      check(result.rowCount===1,conflict,409)
    }else{
      const r=rows.get(id)
      check(r?.review==='pending',conflict,409)
      Object.assign(r,{review:status,scenario})
    }
  }
  return {settings,configure,record,prune,confirmed,list,find,review}
}
