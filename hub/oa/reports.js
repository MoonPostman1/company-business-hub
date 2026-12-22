import {renderReport} from '../work-reports.mjs'
import {connectOA} from './oa-client.js'
import {analyze,describe,fmt,signed,validQuarter,ensure} from './statistics.js'

export async function fetchReport(quarter,signal,connect=connectOA){
  ensure(validQuarter(quarter),'请指定季度，例如 2026Q3。')
  const oa=await connect(signal)
  const me=await oa.identity()
  ensure(me?.工号 && !me.error && me.ok!==false,'未核实本人身份，已停止查询。')
  const data=analyze(quarter,await oa.stats(quarter))
  return {data,me}
}

// All DTOs returned to the UI or the model use displayed yuan, never internal fen.
export function display(a){
  const row=r=>({name:r.name,actual:fmt(r.actual),budget:fmt(r.budget),delta:signed(r.delta),
    trips:r.出差人次,超标单数:r.超标单数,
    intercity:r.城市间交通费==null?null:fmt(r.城市间交通费),
    hotel:r.住宿费==null?null:fmt(r.住宿费),local:r.市内交通费==null?null:fmt(r.市内交通费)})
  return {...describe(a),quarter:a.quarter,revision:a.revision,source:a.source,unit:a.unit,sourceUnit:a.sourceUnit,
    rows:a.rows.map(row),total:row(a.total),overCount:a.overCount,gross:fmt(a.gross),offset:fmt(a.offset),
    leading:fmt(a.leading),top:a.top.map(row)}
}

export async function buildReport({data,me}){
  const summary=describe(data)
  const lines=[summary.subtitle,'实际 '+fmt(data.total.actual)+' 元，预算 '+fmt(data.total.budget)+' 元。',summary.advice]
  const bytes=await renderReport({title:summary.title,source:data.source+' · '+me.部门,asOf:data.quarter,
    lines,notes:summary.facts,headers:['部门','实际（元）','预算（元）','差额（元）','出差人次'],
    rows:data.rows.map(r=>[r.name,fmt(r.actual),fmt(r.budget),signed(r.delta),r.出差人次??'—'])},'pptx')
  return {bytes,name:'LZX_'+data.quarter+'差旅汇报.pptx',type:'presentationml.presentation'}
}

export class Reports{
  constructor(audit=()=>{},read=fetchReport,build=buildReport){
    this.audit=audit
    this.read=read
    this.build=build
    this.inflight=new Map()
  }
  async execute(quarter,write,revision,signal){
    const snapshot=await this.read(quarter,signal)
    const {data,me}=snapshot
    ensure(data.quarter===quarter,'查询季度与结果不匹配。')
    if(write&&revision)ensure(data.revision===revision,'OA 数据已更新，请重新查询并核对后再导出。')
    const result=display(data)
    let file
    if(write){
      const key=JSON.stringify([me.工号,quarter,data.revision])
      ensure(!this.inflight.has(key),'该季度正在生成，请勿重复点击。')
      this.inflight.set(key,true)
      try{file=await this.build(snapshot,signal)}
      finally{this.inflight.delete(key)}
    }
    this.audit('expense-report',{quarter,action:file?'export':'read',departments:data.rows.length,revision:data.revision.slice(0,12)})
    return {result,file}
  }
}
