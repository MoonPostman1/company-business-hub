import {e,ico,btn} from './forms.js'

// Follow-up questions contain only a public record identifier. All links
// resolve against a fresh, role-filtered view when the user opens them.
export function basisCard(x){
  const basis=x?.basis
  if(!basis)return ''
  const {project_id:id,contract_id,financial,ledger,remind,records,at,scope,formula,apply_ids=[]}=basis
  const ref=(title,op,id)=>btn(e(title),op,'data-id="'+e(id)+'"','link')
  const query=(title,q)=>btn(e(title),'ask','data-text="'+e(q)+'"','link')
  const actions=[]
  if(x.management){
    const range=x.management.range.replace(/^(20\d\d)$/,'$1年')
    actions.push(query('核对汇报数据',range+' 公司管理汇报的数据来源'))
  }
  if(id){
    if(financial)actions.push(contract_id?ref('查看合同','request',contract_id):ref('查看合同','project',id))
    if(ledger)actions.push(query('查看流水',id+' 的流水数据来源'))
    if(financial)actions.push(query('查看催收记录',id+' 的催收记录来源'))
    if(remind)actions.push(query('准备催办','准备 '+id+' 的回款催办'))
    if(x.action!=='dataSource')actions.push(query('核对原始记录',id+' 的数据来源'))
  }else if(x.action!=='dataSource'){
    for(const key of (basis.project_ids||[]).slice(0,8))actions.push(query(key+' 记录',key+' 的数据来源'))
  }
  // The visible request rows already open their own details. Avoid a second,
  // collapsed control pointing to the same receipt in the same message.
  const listed=new Set((x.items||[]).filter(row=>(Object.hasOwn(row,'itemAction')?row.itemAction:x.itemAction)==='request').map(row=>row.id))
  for(const key of apply_ids.filter(key=>!listed.has(key)&&key!==contract_id).slice(0,5))actions.push(ref(key,'request',key))
  return '<details class="basis"><summary>'+ico('book-open-check',15)+'数据依据'+
    '<span>'+e(records.join(' · '))+'</span>'+ico('chevron-down',14)+'</summary>'+
    '<div><p>'+e(scope)+' · '+e(at.replace('T',' '))+' 北京时间</p>'+
    (formula?'<p>'+e(formula)+'</p>':'')+(basis.simulated?'<p>预演按查询时状态计算，没有提交审批或变更业务。</p>':'')+
    (actions.length?'<div class="basis-links">'+actions.join('')+'</div>':'')+'</div></details>'
}
