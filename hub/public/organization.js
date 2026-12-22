import {e,ico,btn,cash,fieldHTML} from './forms.js'
const privileged=v=>v.roles.includes('ROLE_BOSS')||v.roles.includes('ROLE_HR_FIN')
const boss=s=>s.me.roles.includes('ROLE_BOSS')
const editable=(s,v)=>!!v&&s.organization.manageDirectory&&v.id!==s.me.id&&!v.disabled&&(boss(s)||!privileged(v))
const job=(s,k)=>({ROLE_PM:'项目经理',ROLE_SALES:'销售',ROLE_IMPL:'实施'})[k]||s.roles[k]
const position=(s,v)=>v.roles.map(k=>job(s,k)).join('、')
const display=(s,id)=>s.users.find(v=>v.id===id)?.name||id
const action=(operation,label,extra={},cl='')=>btn(label,'form','data-name="organization" data-fields="'+
  e(JSON.stringify({operation,...extra}))+'"',cl)
const person=v=>[v.id,v.name+' · '+v.id+' · '+v.dept]
const metric=(name,value)=>'<div><small>'+e(name)+'</small><strong>'+e(value)+'</strong></div>'

export function organizationPage(s,{heading,block,search,table,tag}){
  const {users,uncovered,delegations,manageDirectory}=s.organization
  const active=users.filter(v=>!v.disabled)
  const jobs=delegations.map(a=>'<div class="org-agent"><div>'+ico('calendar-clock',17)+
    '<strong>'+e(display(s,a.principal))+' → '+e(display(s,a.agent))+'</strong>'+tag(a.active?'代理中':'待生效',a.active?'':'amber')+
    '</div><small>'+e(a.from)+' 至 '+e(a.to)+' · '+e(position(s,a))+'</small>'+
    (editable(s,users.find(v=>v.id===a.principal))?action('解除代理','解除代理',{target_user_id:a.principal,delegation_id:a.id},'link'):'')+'</div>')
  const rows=users.map(v=>{
    const principal=delegations.find(a=>a.principal===v.id&&a.active)
    const badge=v.disabled?tag('已停用','grey'):principal?tag('代理中','amber'):tag('在职')
    return ['<div class="org-name"><span class="avatar">'+e(v.name.slice(-2))+'</span><div><b>'+e(v.name)+'</b><small>'+e(v.id)+'</small></div></div>',
      e(v.dept),e(position(s,v)),badge,'<div class="org-links">'+btn('交接清单','orgInspect','data-id="'+e(v.id)+'"','link')+
      (editable(s,v)?action('调岗','变更',{target_user_id:v.id},'link'):'')+'</div>']
  })
  const summary='<section class="org-stats">'+metric('在职员工',active.length)+metric('部门',new Set(active.map(v=>v.dept)).size)+
    metric('生效代理',delegations.filter(a=>a.active).length)+metric('待补责任',uncovered.length)+'</section>'
  const warnings=uncovered.length?block('需要补齐责任人',uncovered.map(v=>'<p class="org-issue">'+ico('circle-alert',16)+e(v.id+' · '+v.label)+'</p>').join('')):''
  const bar=manageDirectory?action('设置代理',ico('calendar-plus',15)+'安排代理')+action('入职',ico('user-plus',15)+'员工入职',{},'primary'):''
  return heading('组织管理',manageDirectory?'变更前核对业务归属，交接后保留原经办记录。':'员工目录由外部账号文件维护，这里可以检查交接事项。',bar)+summary+warnings+
    block('员工目录',table(['员工','部门','岗位权限','状态','操作'],rows),search('搜索姓名、工号、部门或岗位'),'org-table')+
    block('临时代理',jobs.join('')||'<p class="muted">暂无代理安排。代理仅限双方共同岗位，至结束日当天 24 点自动失效。</p>')
}

export function handoverPanel(s,r){
  const w=r.handover,v=w.employee,c=w.counts
  const ready=editable(s,v)
  const info=metric('客户',c.customers)+metric('关联项目',w.items.length)+metric('未结应收',c.bills)+metric('应收余额',cash(w.outstanding))+
    metric('设备 / 耗材',c.assets+' / '+c.alloc)+metric('协作任务',c.work)+metric('可审批',c.reviews)+metric('未结申请',c.applications)
  const list=w.items.map(p=>btn(e(p.name)+ico('chevron-right',15),'project','data-id="'+e(p.id)+'"','link')).join('')
  const tags=w.alloc.map(a=>'<p class="intro">'+e(a.project_id+' · '+a.sku+' × '+a.qty+'，待审 '+a.pending)+'</p>').join('')
  const issues=w.blockers.map(x=>'<div class="warn">'+ico('circle-alert',16)+e(x)+'</div>').join('')
  const forUser={target_user_id:v.id}
  return '<p class="intro">'+e([v.name,v.id,v.dept,v.disabled?'已停用':'在职'].join(' · '))+'</p><div class="org-stats compact">'+info+'</div>'+
    (list?'<div class="org-projects">'+list+'</div>':'')+tags+issues+
    '<p class="muted">接手人只能接收正式业务。原申请保留署名，个人对话、记忆、草稿和密钥不移交。</p>'+
    (ready?'<div class="actions segment">'+action('调岗','调岗',forUser)+action('设置代理','安排代理',forUser)+
      action('工作交接','工作交接',forUser)+action('离职交接','离职交接',forUser)+action('停用','停用账号',forUser,'danger')+'</div>':'')
}
const notes={
  入职:'工号一人一号，不可重复。员工使用自己的账号和密钥。',
  调岗:'仅失去权限的业务需要交接。调岗后原会话失效，该员工需要重新登录。',
  工作交接:'移交在办项目、客户、相关应收与协作责任。员工保留当前岗位。',
  离职交接:'移交全部正式业务并停用账号。设备须提前完成归库或本人转交签收。',
  停用:'确认后所有登录会话和个人凭据立即失效，工号不可复用。',
  设置代理:'按北京时间生效，只能代理双方都有权限的审批和协作任务，不能代签设备。',
  解除代理:'确认后代理权限立即失效，已处理的记录保留双方身份。'
}
export function organizationForm(s,d){
  if(!s.organization.manageDirectory)return ''
  const operation=d.operation||'入职'
  const members=s.users.filter(v=>editable(s,v)),current=members.find(v=>v.id===d.target_user_id)
  const values={...d,operation}
  const field=(k,label,type='text',extra={})=>fieldHTML({k,label,type,...extra},values)
  const sel=(key,label,items,extra={})=>field(key,label,'select',{items,...extra})
  const hiring=operation==='入职',removing=operation==='解除代理',proxy=operation==='设置代理'
  let html=sel('operation','办理事项',Object.keys(notes),{wide:true})
  if(hiring)html+=field('target_user_id','新员工工号')+field('employee_name','员工姓名')
  else html+=sel('target_user_id',proxy||removing?'被代理人':'变更员工',members.map(person),{wide:true})
  if(hiring||operation==='调岗'){
    if(!hiring){values.dept??=current?.dept;values.roles??=current?.roles}
    const items=Object.entries(s.roles).filter(([k])=>boss(s)||!['ROLE_HR_FIN','ROLE_BOSS'].includes(k)).map(([k])=>[k,job(s,k)])
    html+=field('dept','部门','text',{wide:true})+field('roles','岗位权限','checks',{items,wide:true})
  }
  if(removing){
    const jobs=s.organization.delegations.filter(a=>a.principal===current?.id)
    if(jobs.length===1)values.delegation_id=jobs[0].id
    html+=sel('delegation_id','代理安排',jobs.map(a=>[a.id,display(s,a.agent)+' · '+a.from+' 至 '+a.to]),{wide:true})
  }else if(!hiring){
    const next=s.users.filter(v=>!v.disabled&&v.id!==current?.id&&(!proxy||!current||v.roles.some(k=>current.roles.includes(k))))
    html+=sel('successor_id',proxy?'代理人':'业务接手人',next.map(person),{wide:true,optional:!proxy})
    if(proxy)html+=field('from','开始日','date',{initial:s.now.slice(0,10)})+field('to','结束日（含）','date')
  }
  html+=field('reason','变更说明','area',{wide:true,optional:true,rows:2})
  return '<p class="hint">'+e(notes[operation])+'</p><div class="fields org-fields">'+html+'</div>'
}

export function organizationSummary(data){
  const proxy=/代理/.test(data.operation)
  const rows=[['变更员工',data.employee+' · '+data.target_user_id],
    ['原部门与岗位',data.original],['部门',data.dept],[proxy?'共同岗位':'岗位权限',data.job_names],
    [proxy?'代理人':'接手人',data.successor_name&&data.successor_name+' · '+data.successor_id],
    ['代理日期',data.from&&data.from+' 至 '+data.to],['在办责任',data.handover_summary],
    ['移交范围',data.transferred],['移交应收',data.receivables?cash(data.receivables):undefined],
    ['关联项目',data.project_names?.join('、')],['账号状态',data.login_state],['说明',data.reason]]
  return '<div class="details">'+rows.filter(([,v])=>v).map(([k,v])=>'<div class="kv"><span>'+e(k)+'</span><strong>'+e(v)+'</strong></div>').join('')+'</div>'
}
