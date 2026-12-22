import {B,H,allowed,lookup,yuan,internal} from './core.mjs'
import {closureState,outstanding} from './projects.mjs'

// Blockers reflect the entire project. Only disclose details from the view,
// including when another employee's expense is the sole blocking record.
export function diagnoseClosure(s,v,id,today,warnings){
  const p=lookup(v.projects,id,'项目')
  const checks=[],admin=allowed(v.me,B,H)
  const name=uid=>v.users.find(u=>u.id===uid)?.name
  const manager=name(p.manager)||'项目经理'
  const state=closureState(s,lookup(s.projects,id))
  const diagnosis={project_id:id,can_close:state.ready,status:p.status,checks,alerts:warnings?.(v,v.me,p,today)||[]}
  const result=reply_to_user=>({reply_to_user,diagnosis,link:'projects'})
  if(p.stage>=6)return result(p.name+' 已'+(p.stage===6?'结项':'终止')+'。')
  const add=(label,blocked,detail,owner,next,query,advisory=false)=>{
    checks.push({label,state:blocked?'待处理':advisory?'待核实':'通过',detail,owner,next,query})
  }
  add('项目验收',p.stage<5,p.stage<5?'当前为'+p.status:'已验收'+(p.accepted?' · '+p.accepted:''),
    manager,['跟进立项审批','跟进签约','排期并分配实施人员','完成实施并提交验收单','跟进验收审批'][p.stage],
    '查看这个项目的进度')
  const open=state.missingPlan||state.open.length>0
  const bills=p.plan?.filter(b=>outstanding(b)>0)
  const collection=internal(p)?'内部项目，无应收':!p.plan?'请由财务核对收款情况':
    state.missingPlan?'尚未设置收款计划':bills.length?bills.map(b=>b.name+'待收 '+yuan(outstanding(b))+
      (!b.due?'，待验收激活':b.due<today?'，已逾期':'，到期日 '+b.due)).join('，'):'合同款已收齐或按审批减免'
  add('合同回款',open,collection,[name(p.owner),'人事财务'].filter(Boolean).join('、'),
    open?(p.stage<2?'签约后建立收款计划':state.missingPlan?'核对收款计划':'跟进应收并核对回款凭证'):undefined,
    p.plan&&!internal(p)?'这个项目还有多少钱没收回来？':undefined)
  const count=state.requests.length
  const visible=v.requests.filter(r=>state.requests.some(x=>x.id===r.id))
  const expenses=visible.filter(r=>r.kind==='报销')
  const unpaid=expenses.filter(r=>r.status==='已通过').length
  const summary=count?'还有 '+count+' 笔项目关联单据待审核或付款':'没有待审或待打款单据'
  const breakdown=admin&&expenses.length?'。可见报销中 '+(expenses.length-unpaid)+' 笔在审，'+unpaid+' 笔待打款':''
  const reviewers=[...new Set(visible.map(r=>r.waiting).filter(Boolean))]
  add('审批与报销',!!count,summary+breakdown,admin&&reviewers.length?reviewers.join('、')+'、人事财务':'当前审批人、人事财务',
    count?'处理待审单据，终审通过后登记打款凭证':undefined,'查看这个项目的关联单据')
  const assets=v.assets.filter(a=>a.project_id===id)
  const holders=[...new Set(assets.map(a=>name(a.holder)).filter(Boolean))]
  const equipment=assets.map(a=>a.name+' '+a.sn+'（'+[name(a.holder),a.status].filter(Boolean).join(' · ')+'）')
  if(state.assets.length>assets.length)equipment.push('另有在途设备，请仓管核对')
  add('设备归还',!!state.assets.length,equipment.length?equipment.join('、')+'尚未归库':'设备已清零',
    [...holders,'仓管'].join('、'),equipment.length?'跟进设备归还和仓管质检':undefined,'这个项目有哪些在途设备？')
  const alloc=v.alloc.filter(a=>a.project_id===id&&(a.qty||a.pending))
  const pending=state.requests.some(r=>r.kind==='余料归库')
  const stock=alloc.map(a=>(name(a.holder)||'领用人')+' · '+a.sku+' 净领用 '+a.qty+'，归库待审 '+a.pending+'，可退上限 '+(a.qty-a.pending)).join('、')
  add('耗材余料',pending,stock||(pending?'余料归库待审':'可见台账无待退事项'),
    [...new Set(alloc.map(a=>name(a.holder)).filter(Boolean)),'仓管'].join('、'),
    pending?'仓管核实余料归库单':alloc.length?'核实实际余量，有剩余再申请归库':undefined,'查看这个项目的余料',!!alloc.length)
  const exceptional=r=>['维修','自然报废','资产损耗赔偿','坏账减免'].includes(r.kind)
  const affected=a=>/维修|赔偿|报废/.test(a.status)
  const unresolved=state.requests.some(exceptional)||state.assets.some(affected)
  const details=visible.filter(exceptional).map(r=>r.kind+' '+r.id+' · '+r.status)
    .concat(assets.filter(affected).map(a=>a.sn+' · '+a.status))
  add('维修、赔偿与坏账',unresolved,details.join('、')||(unresolved?'有关联事项待处理':'无未结事项'),'仓管、人事财务',
    unresolved?'跟进维修或核销，核实减免审批结果':undefined,'查看这个项目的关联单据')
  diagnosis.summary=p.name+' · 进度 '+p.progress+'% · '+(state.ready?'已满足系统结项条件，待系统结项。':'还不能结项。')
  return result([diagnosis.summary,
    ...diagnosis.alerts.map(x=>'风险提示 · '+x.kind+'，'+x.detail),
    ...checks.map(c=>c.label+'（'+c.state+'）'+c.detail+(c.next?'\n  '+c.owner+' · '+c.next:'')),
    ...(!admin?['只显示权限内明细，结项条件已按整个项目核对。']:[])].join('\n'))
}
