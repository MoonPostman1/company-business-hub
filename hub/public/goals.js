import {e,ico,btn} from './forms.js'

export function verification(x){
  if(!x?.checks?.length)return ''
  const n=x.checks.filter(c=>c.ok).length,failed=n<x.checks.length
  return '<details class="result-check '+(failed?'needs-review':'')+'" '+(failed?'open':'')+'><summary>'+
    ico(failed?'circle-alert':'circle-check',15)+e(x.title)+' · '+n+' / '+x.checks.length+
    (failed?' 项通过，需重新核对':x.attempts>1?' 项通过，已重新生成':' 项已核对')+ico('chevron-down',15)+'</summary>'+
    '<div>'+x.checks.map(c=>'<p class="'+(c.ok?'':'bad')+'">'+ico(c.ok?'check':'circle-alert',14)+e(c.label)+
      (c.detail?'<small>'+e(c.detail)+'</small>':'')+'</p>').join('')+'</div></details>'
}

const recheck=()=>btn(ico('refresh-cw',15)+'重新核查结项计划','ask','data-text="重新核查结项计划"')
export function planActions(x,latest){
  if(!latest||!x?.goalPlan&&!x?.trackGoal)return ''
  return recheck()
}
export function goalCard(plan,latest,state){
  const suggestions=plan.proposals.map((p,i)=>{
    const prefix=latest?'<input type="checkbox" name="planIndex" value="'+(i+1)+'">':''
    return '<label>'+prefix+'<span><b>'+(i+1)+'. '+e(p.assignee_name)+'</b> · '+e(p.title)+
      '<small>'+e(p.project)+' · '+e(p.asset_sn||p.bill_id||p.criterion)+'</small></span></label>'
  }).join('')
  const projects=plan.projects.map(p=>{
    const outstanding=p.checks.filter(c=>c.state!=='通过')
    const verdict=p.closed?'已结项':p.terminated?'已终止':p.ready?'满足结项条件':p.blockers+' 项待处理'
    const steps=outstanding.map(c=>'<div class="goal-issue'+(c.state==='待核实'?' advisory':'')+'"><b>'+e(c.label)+
      (c.state==='待核实'?'<small>待核实</small>':'')+'</b><span>'+e(c.detail)+
      (c.next?'<small>'+e(c.owner)+' · '+e(c.next)+'</small>':'')+'</span></div>').join('')
    const passed=p.checks.filter(c=>c.state==='通过').map(c=>c.label)
    const requests=(p.requests||[]).map(r=>btn(ico('clipboard-check',15)+e(r.id+' · '+r.kind+' · '+r.stage),
      'request','data-id="'+e(r.id)+'"','link')).join('')
    const tasks=p.tasks.map(t=>btn(ico('list-checks',15)+e(t.assignee+' · '+t.title+' · '+t.status)+
      (t.attention?'<small>'+e(t.attention)+'</small>':''),'assignment','data-id="'+e(t.id)+'"','link')).join('')
    return '<section class="goal-project"><div class="line spread">'+btn(e(p.name)+ico('chevron-right',14),'project','data-id="'+e(p.id)+'"','link')+
      '<span class="tag '+(p.blockers?'amber':'')+'">'+e(verdict)+'</span></div>'+steps+
      (passed.length?'<small>已通过 · '+e(passed.join('、'))+'</small>':'')+
      (requests||tasks?'<div class="goal-tasks">'+requests+tasks+'</div>':'')+'</section>'
  }).join('')
  const choose=latest&&suggestions?'<div class="goal-assign"><label>截止日期<input aria-label="交办截止日期" type="date" name="goalDue" min="'+e(state.now.slice(0,10))+'"></label>'+
    btn('核对所选任务','assignPlan','','primary')+'</div>':''
  return '<section class="goal-card"><strong>'+e(plan.summary)+'</strong><small>'+e(plan.at.replace('T',' '))+' · '+e(plan.filter)+'</small>'+
    projects+(suggestions?'<div class="goal-picks"><b>建议交办</b>'+suggestions+choose+'</div>':'')+
    (plan.instruction?'<p>'+e(plan.instruction)+'</p>':'')+'</section>'
}
export function assignmentMessage(section){
  const ids=[...section.querySelectorAll('input[name=planIndex]:checked')].map(el=>el.value)
  if(!ids.length)throw Error('请先勾选需要交办的事项。')
  if(ids.length>8)throw Error('请分批选择，每批最多 8 项。')
  const deadline=section.querySelector('input[name=goalDue]').value
  return '按计划交办第'+ids.join('、')+'项'+(deadline?'，截止日期 '+deadline:'')
}
