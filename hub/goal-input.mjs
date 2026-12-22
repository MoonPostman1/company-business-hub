import {allowed,B,P,day,check} from './core.mjs'
import {taskDate} from './task-input.mjs'
import {countValue} from './agenda.mjs'
import {closurePlan,proposalKey} from './goal-plan.mjs'

const refFor=projects=>projects.length===1?{project_id:projects[0].id}:{project_ids:projects.map(p=>p.id)}
function selection(q,rows,matches,scope){
  const ordinal=/第\s*([一二两三四五六七八九十\d]+(?:\s*[、和及与,，]\s*第?[一二两三四五六七八九十\d]+)*)\s*(?:个|项|条|件事?)?/g
  const numbers=Array.from(q.matchAll(ordinal),m=>m[1].split(/\s*[、和及与,，]\s*第?/).map(n=>countValue(n)-1)).flat()
  check(numbers.every(i=>i>=0&&i<rows.length),'原计划中没有这项，请核对序号。')
  check(!/第.+(?:至|到|-|~|～).+项/.test(q),'请逐项指定序号，例如“按计划交办第 1、2 项”。')
  const people=scope.users.filter(p=>q.includes(p.name)||q.includes(p.id))
  const targets=q.matchAll(/(?:交给|交办给|分派给|指派给|安排给|让|给)([^，,。；;\s]+)/g)
  for(const [,target] of targets)check(people.some(p=>target.startsWith(p.name)||target.startsWith(p.id))||
    /^(?:原?负责人|项目经理|销售|负责销售|持有人|我(?:反馈|答复|结果|汇报|看看))/.test(target),
    '未能核对指定的负责人，请明确工号或使用计划中的负责人。')
  const only=/只(?:要|交办|处理|安排|派)/.test(q)
  const assets=/归还|设备/.test(q),bills=/收款|回款|催收|尾款/.test(q)
  const filtered=rows.filter((a,i)=>(!numbers.length||numbers.includes(i))&&
    (!people.length||people.some(p=>p.id===a.assignee))&&(!matches.length||matches.some(p=>p.id===a.project_id))&&
    (!/项目经理/.test(q)||scope.projects.some(p=>p.id===a.project_id&&p.manager===a.assignee))&&
    (!/销售/.test(q)||a.bill_id)&&(!/持有人/.test(q)||a.asset_sn)&&
    (!assets&&!bills||assets&&a.asset_sn||bills&&a.bill_id))
  check(filtered.length,'没有匹配的待交办事项，请重新核对计划。')
  if(numbers.length)check(new Set(numbers).size===filtered.length,'序号与负责人或项目不符，请重新核对计划。')
  if(people.length)check(people.every(p=>filtered.some(r=>r.assignee===p.id)),'请核对具体负责人及任务编号。')
  const amount=q.match(/(?<!第)(前)?\s*([一二两三四五六七八九十\d]+)\s*(?:个|项|条|件)/)
  if(!numbers.length&&amount){
    const requested=countValue(amount[2])
    check(requested>0&&requested<=filtered.length,'指定数量超过当前可交办事项，请核对计划。')
    if(amount[1])return filtered.slice(0,requested)
    check(requested===filtered.length,'有 '+filtered.length+' 项可交办，请说明具体序号，例如“按计划交办第 1、2 项”。')
  }
  check(!only||numbers.length||people.length||matches.length||assets||bills,'请说明只交办哪些序号。')
  return filtered
}

// Only explicit instructions may advance from a diagnosis to task previews.
export function goalTurn(ctx,matches,getScope){
  const {q,u,now,goalRef}=ctx
  if(ctx.attachment||ctx.selection||ctx.expectedAction)return
  const saved=goalRef?.user===u.id&&goalRef.ids.length?goalRef:undefined
  const plan=/结项(?:处理|办理|收尾|行动|整改)?计划|结项目标|(?:即将|准备|临近|待|快要)结项(?:的)?项目|结项.{0,12}(?:整理|处理方案|解决|分工)|整理.{0,12}结项|所有.{0,8}结项障碍/.test(q)
  const track=/重新核(?:查|对)|重新检查|再核(?:查|对)|复查|复核|追踪|跟踪|解决了吗|解决了没|都解决|全部解决|现在怎么样|办完了吗|还差哪些/.test(q)
  const answering=saved?.selecting&&/^(?:只|就|选择|选)?第[一二两三四五六七八九十\d\s]+/.test(q)
  const assign=(answering||/(?:交办|分派|派发|分配|下达|派单)/.test(q)&&/(?:按|根据|按照).{0,10}计划|按建议|结项计划|交办第|交办全部|交办所有|准备交办/.test(q))&&
    !/(?:不要|不用|不必|取消|暂不|先不|能否|可以|如何|怎么|谁|是否|查询|查看|哪些|[?？])/.test(q)
  const review=saved&&(assign||track&&/项目|计划|结项|解决|办完|进展|跟踪|复核|重新核查/.test(q))
  if(assign&&!saved&&/按.{0,4}计划|结项计划/.test(q))check(false,'请先查看结项计划，再按最新清单指定交办事项。')
  if(!plan&&!review)return
  if(/制度|规定|消息|通知|历史|月度统计|已经结项|已结项的项目/.test(q))return
  const read=fields=>({action:'goalPlan',fields})
  if(review&&!/全部待结项|所有待结项|重新筛选/.test(q)){
    const scope=getScope()
    const project_ids=saved.ids.filter(id=>scope.projects.some(p=>p.id===id))
    check(project_ids.length===saved.ids.length,'原项目范围发生变化，请重新查询可见项目。',409)
    const selected=matches.length?matches:project_ids.map(id=>({id}))
    const fields=refFor(selected)
    if(!assign)return read(fields)
    if(!allowed(u,B,P))return {action:'taskCreate',fields:{},draft:true}
    const current=closurePlan(refFor(project_ids.map(id=>({id}))),{...ctx,scope}).goalPlan
    const keys=current.proposals.map(proposalKey)
    if(keys.length!==saved.offers.length||keys.some((k,i)=>k!==saved.offers[i])||!keys.length)
      return {...read(refFor(project_ids.map(id=>({id})))),changed:true}
    const chosen=selection(q,current.proposals,matches,scope)
    check(chosen.length<=8,'请按编号分批交办，每次最多 8 项。')
    const due=taskDate(q,day(now))
    const assignments=chosen.map(({assignee_name,project,...row})=>({...row,...due?{due}:{}}))
    return {action:'taskCreate',fields:{assignments},draft:true,fromPlan:true}
  }
  if(matches.length)return read(refFor(matches))
  if(/所有|全部|即将结项|待结项|临近结项|快要结项|哪些项目/.test(q))return read({all_projects:true})
  const project_id=ctx.binding?.project_id||(/这个|这个项目|该项目/.test(q)&&ctx.context?.project)
  return read(project_id?{project_id}:{})
}
