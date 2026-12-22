export const oa = 'mcp__yunfan_oa__'
export const rules = {
  lead: [oa+'whoami', 'subagent', 'send_message'],
  policy: ['weknora_list_knowledge_bases', 'weknora_search', 'weknora_read_document'],
  approval: ['list_forms','get_form_schema','list_my_applications','get_application','query_expense_stats'].map(s=>oa+s)
}
export function resolveRole(preset, header, runtimeDepth=0) {
  const depth = Math.max(header.delegationDepth ?? 0, runtimeDepth)
  if (depth === 0 && preset === 'lead' && !header.parentSession && header.origin !== 'subagent') return preset
  if (depth === 1 && header.origin === 'subagent' && header.parentSession && ['policy','approval'].includes(preset)) return preset
}
export function allowed(role, name) {
  return Object.hasOwn(rules,role) && rules[role].includes(name)
}
// Keep the live definition's identity across declaration and execution, even after an MCP reconnect.
export function scopedRegistry(roleOf, available=()=>true) {
  let source
  return {
    include(registry) {
      if (source) throw new Error('重复注册工具来源')
      source = registry
      return () => { source = undefined }
    },
    get(name,agent) {
      // A reserved final call must still resolve when the pipeline dispatches it.
      return allowed(roleOf(agent),name) ? source?.get(name,agent) : undefined
    },
    getAll(agent) {
      const role = roleOf(agent)
      if (!role) return []
      return rules[role].filter(name=>available(agent,name)).map(name => source?.get(name, agent)).filter(Boolean)
    }
  }
}
export function limits() {
  const counts = new WeakMap()
  const max = {weknora_search:2,weknora_read_document:3,weknora_list_knowledge_bases:1}
  const available = (agent,name) => (counts.get(agent)?.get(name) ?? 0) < (max[name] ?? Infinity)
  function take(agent,name) {
    if (!available(agent,name)) return false
    if (max[name]) {
      if (!counts.has(agent)) counts.set(agent,new Map())
      const calls=counts.get(agent)
      calls.set(name,(calls.get(name)??0)+1)
    }
    return true
  }
  return {available,take,reset:agent=>counts.delete(agent)}
}
export function denyReason(role,name,args,identity,owned,expenseTask=false) {
  if (!allowed(role,name)) return '当前角色没有此工具权限'
  if (name === oa+'whoami') return
  if (!identity) return '请先单独查询本人身份，完成核实后再委派'
  if (name === 'subagent' && !['policy','approval'].includes(args?.agent_preset)) return '请明确选择 policy 或 approval'
  if (name === oa+'get_application' && (!args?.application_no || !owned?.has(args.application_no))) return '请先列出本人差旅单据，且仅可查列表内的单号'
  if (name === oa+'get_form_schema' && !['TRIP','TRAVEL_EXPENSE'].includes(args?.form_code)) return '本阶段仅支持差旅'
  if (name === oa+'list_my_applications' && args?.form_code && !['TRIP','TRAVEL_EXPENSE'].includes(args.form_code)) return '仅限本人差旅单据'
  if (expenseTask && name===oa+'list_my_applications' && (args?.form_code || args?.status)) return '报销必须核对原单与关联报销，请重新调用 list_my_applications({})，不传 form_code 和 status'
  if (name === oa+'query_expense_stats' && !/^\d{4}Q[1-4]$/.test(args?.quarter)) return '请给出明确季度'
}
const normalize = s=>typeof s==='string'?s.normalize('NFKC').replace(/[\s《》〔〕【】\[\]（）()]/g,''):''
export function verifiedSources(sources,documents){
  if(!Array.isArray(sources)) return []
  return sources.filter(source=>{
    const title=normalize(source?.title),number=normalize(source?.number)
    const clause=normalize(source?.clause).match(/第[一二三四五六七八九十百0-9]+[条章节]/)?.[0]
    if(!title || !number || !clause)return false
    return documents.some(doc=>{
      const body=normalize(doc)
      return body.includes(title) && body.includes(number) && body.includes(clause)
    })
  })
}
export function validate(role,value,tools) {
  if (!value || !['done','blocked','needs_input','unknown'].includes(value.state)) return false
  if (value.state === 'needs_input' && !value.missing?.length) return false
  if (role === 'policy') {
    if (value.state === 'unknown') return false
    if (value.state !== 'done') return true
    return !!(value.conclusion && tools.has('weknora_search') && tools.has('weknora_read_document')
      && Array.isArray(value.sources) && value.sources.length && value.sources.every(s=>s?.title && s?.number && s?.clause))
  }
  return role === 'approval' && value.receipt == null && !value.write_attempted
    && (value.state !== 'done' || (value.result != null && rules.approval.some(t=>tools.has(t))))
}

// A draft cannot check prior approval using the summary alone.
export function draftSequence(name,args,record,priorNo){
  if(name!==oa+'get_form_schema'||args?.form_code!=='TRAVEL_EXPENSE')return
  const rows=record?.rows
  if(!rows)return '先单独执行 list_my_applications({})，不能筛选。再取匹配的原单详情，最后重新读取报销表单。'
  const eligible=rows.filter(r=>r.form_code==='TRIP' && r.destination==='上海' && r.status==='已通过' && r.reimbursed===false)
  const selected=eligible.find(r=>r.application_no===priorNo) ?? (eligible.length===1?eligible[0]:null)
  if(selected && !record.details?.has(selected.application_no)){
    return '本轮还没有核实原单的事前超标审批。先调用 get_application 查询本人原单 '+selected.application_no+'，再重新调用 get_form_schema。'
  }
}
