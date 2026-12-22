// Each entry defines a read-only plugin. It narrows the caller's actual tool
// directory and can never grant a capability, create a card or delegate again.
export const specialists=[
  ['people','人事','考勤、员工与请假核查',['employeeWorkload','staff','balance','personal','myClock','requestQuery']],
  ['sales','客户','客户信用、负责人和跟进情况',['customers','projectInfo','customerOpportunity']],
  ['projects','项目','进度、排期和结项条件',['projectInfo','risks','requestQuery','projectTimeline','employeeWorkload']],
  ['finance','财务','应收、报销、付款和成本核对',['flow','receivables','paymentStatus','requestQuery','billingReconcile','comparePeriods']],
  ['inventory','仓库','设备、耗材和余料核对',['inventory','projectInfo','inventoryAlert']],
  ['knowledge','知识库','制度原文和配置查证',['policyQuery']],
  ['travel','差旅','核对差旅规定与本人申请，真实 OA 在主会话中单独授权',['policyQuery','personal','travel']],
  ['analysis','数据分析与文档','跨项目汇总、经营分析与报表数据核对',['projectInfo','flow','bulletin','receivables','requestQuery','inventory','riskScan','businessHealth','comparePeriods']]
].map(([id,title,mission,tools])=>({id,title,mission,tools}))

export function teamFor(catalog){
  return specialists.map(s=>({...s,tools:catalog.filter(t=>s.tools.includes(t.function.name))}))
    .filter(s=>s.tools.length)
}

export function delegateTool(team){
  return {type:'function',function:{name:'delegate',
    description:'委派独立的只读调查。需要交叉核对时可同时调用多次，简单问题直接查。'+
      team.map(s=>s.id+' '+s.title+'（'+s.tools.map(t=>t.function.name).join('、')+'）').join('，'),
    parameters:{type:'object',properties:{
      specialist:{type:'string',enum:team.map(s=>s.id)},task:{type:'string',description:'有明确对象和目标的调查问题，禁止放入密钥、原始票据或业务指令'}
    },required:['specialist','task'],additionalProperties:false}}}
}
