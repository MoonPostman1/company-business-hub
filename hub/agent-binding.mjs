import {permit} from './core.mjs'
import {capabilities} from './capabilities.mjs'
import {chooseProject,projectTools} from './agent-tools.mjs'
import {isOverview} from './agent-queries.mjs'
import {editing} from './agent-continuity.mjs'

// The browser supplies a pointer, never the contents of the record. Resolve
// every turn against the same role-filtered snapshot used by the tools.
export function pageBinding(input,scope,u){
  if(input==null)return
  const {type,id}=input
  const ownerPage=({assignment:'assignments',project:'projects',customer:'crm',request:'approval',bill:'finance',asset:'warehouse',stock:'warehouse'})[type]
  const page=input.page||ownerPage
  permit(!type||page===ownerPage)
  const section=capabilities(u,scope).find(g=>g.page===page)
  permit(section)
  if(!type&&!id)return {page,label:section.title}
  permit(typeof id==='string'&&id.length>0)
  const binding={page,type,id,section:section.title}
  if(type==='assignment'){
    const t=scope.assignments.find(t=>t.id===id)
    permit(t)
    return {...binding,label:t.title,project_id:t.project_id}
  }
  if(type==='project'){
    const p=scope.projects.find(p=>p.id===id)
    permit(p)
    return {...binding,project_id:id,label:p.name}
  }
  if(type==='customer'){
    const c=scope.customers.find(c=>c.id===id)
    permit(c)
    return {...binding,label:c.company+' · '+c.name}
  }
  if(type==='request'){
    const r=scope.requests.find(r=>r.id===id)
    permit(r)
    const p=scope.projects.find(p=>p.id===r.data.project_id)
    return {...binding,label:r.kind+' · '+id,project_id:p?.id}
  }
  if(type==='bill'){
    const p=scope.projects.find(p=>p.plan?.some(b=>b.id===id))
    permit(p)
    return {...binding,label:p.name+' · '+p.plan.find(b=>b.id===id).name,project_id:p.id}
  }
  const item=type==='asset'?scope.assets.find(x=>x.sn===id):type==='stock'?scope.stock.find(x=>x.id===id):null
  permit(item)
  return {...binding,label:item.name+' · '+id}
}
const projectActions=new Set([...projectTools,'createReport','receivables','inventory','requestQuery','finance','contract','accept','schedule','progress','terminate','expense','warehouse','checkin'])
const generic=/^(?:这个|该|当前|本|此|这家|这个页面的)?(?:项目|客户|单据|申请|设备|耗材|款项)?$|^(?:它|这张单|这笔款)$/
const absent=x=>!x||generic.test(x)
export function bindFields(action,d,{binding:b,s,u,q,context,attachment}){
  if(context?.pending&&context.action===action&&(editing(q)||attachment)){
    const prior=context.fields
    if(!/公共费用|公司公共|换个项目|项目改|修改项目/.test(q)&&!chooseProject(s,u,q).length){
      if(prior.project_id)d.project_id=prior.project_id
      if(action==='expense'&&prior.cost_center){
        d.cost_center=prior.cost_center
        if(d.cost_center==='公司公共费用')delete d.project_id
      }
    }
    if(prior.apply_id&&!/REQ-|换一张|换个单/i.test(q))d.apply_id=prior.apply_id
    if(prior.customer_id&&!/客户|公司|C\d{3}/i.test(q))d.customer_id=prior.customer_id
    return
  }
  if(isOverview(action,d))return
  const other=/另一个|其他项目|别的项目|换个项目|所有项目|全公司|公共费用|全部项目/.test(q)
  const refers=/这个项目|该项目|本项目|这个单子|这笔款|这期款|这个客户|这张单|这份申请|这台设备|这个耗材/.test(q)
  if(!b){
    if(refers&&!other&&context?.project&&absent(d.project_id)&&[...projectTools,'receivables','inventory','requestQuery'].includes(action)){
      const matches=chooseProject(s,u,q)
      if(!matches.length)d.project_id=context.project
    }
    return
  }
  // A deictic reference is tied to the clicked record, even when a model
  // guessed another valid ID from the directory.
  if(b.project_id&&projectActions.has(action)&&!other&&!d.public_only&&d.cost_center!=='公司公共费用'){
    const matches=chooseProject(s,u,q)
    if(matches.length===1)d.project_id=matches[0].id
    else if(!matches.length&&(refers||absent(d.project_id))&&!/P\d{3,}|[\p{Script=Han}]{2,}(?:物流|精密|智造|科技|集团)/iu.test(q)&&
      !(action==='requestQuery'&&(d.apply_id||/我的|所有|全部|待我/.test(q)))&&
      !(action==='checkin'&&!/外勤|现场|项目/.test(q))&&
      !(action==='warehouse'&&!['拿取','领用','归库'].includes(d.action_type))&&
      !(action==='inventory'&&(d.mine||d.holder||d.query))&&
      !(action==='expense'&&context?.action==='expense'&&context.fields?.cost_center==='公司公共费用'))
      d.project_id=b.project_id
    if(action==='expense'&&d.project_id)d.cost_center='指定项目'
  }
  if(b.type==='bill'&&['finance','receivables'].includes(action)&&d.project_id===b.project_id&&(absent(d.bill_id)||refers&&!/首款|尾款/.test(q)))d.bill_id=b.id
  if(b.type==='customer'){
    if(action==='customers'&&absent(d.query)&&absent(d.customer_name)&&!d.phone&&!/全部|所有|客户列表|哪些客户/.test(q)){
      delete d.customer_name
      d.query=b.id
    }
    if(['follow','init'].includes(action)&&!d.customer_id&&absent(d.customer_name)&&!d.company_name&&!d.phone&&d.project_type!=='内部项目'){
      delete d.customer_name
      d.customer_id=b.id
    }
  }
  if(b.type==='request'&&['requestQuery','review','withdraw','correct','payout'].includes(action)&&(absent(d.apply_id)||refers)&&
    !/所有|全部|哪些|关联单据|我的申请|待我|REQ-/i.test(q)&&!d.applicant){
    d.apply_id=b.id
  }
  if(['asset','stock'].includes(b.type)){
    if(action==='inventory'&&absent(d.query)&&!d.mine&&!d.holder)d.query=b.id
    if(action==='warehouse'&&d.action_type!=='入库'&&!d.asset_sn&&!d.sku)d[b.type==='stock'?'sku':'asset_sn']=b.id
  }
}
