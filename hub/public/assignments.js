import {e,ico,btn,opt} from './forms.js'

const stamp=at=>new Date(at+28800000).toISOString().slice(0,16).replace('T',' ')
const when=v=>v?.replace('T',' ')||'—'
const field=(title,body)=>'<div class="kv"><span>'+e(title)+'</span><strong>'+e(body)+'</strong></div>'
const flag=(text,tone='')=>'<span class="tag '+tone+'">'+e(text)+'</span>'
const status=t=>flag(t.change?t.change.type+'待审批':t.status,t.finished?'gray':t.status==='阻塞'?'red':t.change||t.status==='待接收'||t.status==='待核验'?'amber':'')
const past=t=>t.finished?'':t.overdue?flag('已逾期','red'):t.due_today?flag('今日到期','amber'):''
const tabs=[['all','全部'],['pending','待我处理'],['received','我负责'],['issued','我交办'],['late','已逾期'],['done','已结束']]
export function taskList(state,selected,query){
  const list=state.assignments,uid=state.me.id
  const groups={all:list,pending:list.filter(t=>t.pending),received:list.filter(t=>t.assignee===uid||t.on_behalf_of),
    issued:list.filter(t=>t.issuer===uid),late:list.filter(t=>t.overdue),done:list.filter(t=>t.finished)}
  const canIssue=state.abilities.includes('taskCreate')
  const controls=tabs.filter(([key])=>key!=='issued'||canIssue||groups.issued.length).map(([key,title])=>
    btn(e(title)+'<span>'+groups[key].length+'</span>','assignmentTab','data-key="'+key+'" aria-pressed="'+(key===selected)+'"','plain')).join('')
  const rows=(groups[selected]||list).map(t=>{
    const receiver=uid===t.assignee
    const subject=[t.project,t.waiting||t.change?.note||t.progress||t.requirement].filter(Boolean).join(' · ')
    const people=t.on_behalf_of?'代理 '+t.assignee_name:(receiver?'来自 '+t.issuer_name:'交给 '+t.assignee_name)
    return btn('<span class="task-main"><span class="task-state">'+status(t)+past(t)+'</span><strong>'+e(t.title)+'</strong>'+
      '<small>'+e([t.id,subject].filter(Boolean).join(' · '))+'</small></span>'+
      '<span class="task-owner">'+ico('user-round',15)+e(people)+'</span>'+
      '<span class="task-date '+(t.overdue?'red':'')+'">'+ico('calendar-clock',15)+e(when(t.due))+'</span>'+
      ico('chevron-right',17),'assignment','data-id="'+e(t.id)+'"','task-list-row')
  }).join('')
  const copy=list.length?'这个分组暂无任务':canIssue?'还没有正式任务。点击「交办任务」，或在对话中说出负责人、事项和期限。':'暂无正式任务。收到交办后，可以在这里接收、反馈和提交结果。'
  return '<section class="panel task-area"><div class="task-tools"><div class="task-tabs">'+controls+'</div>'+
    '<label class="task-search">'+ico('search',16)+'<input type="search" aria-label="搜索协作任务" id="task-search" value="'+e(query)+'" placeholder="任务、项目或姓名"></label></div>'+
    '<div class="task-rows">'+rows+'</div><div class="empty" id="task-empty" '+(rows?'hidden':'')+'>'+ico('list-checks',26)+
    e(rows?'未找到符合条件的任务':copy)+'</div></section>'
}
export function searchTasks(query){
  const list=document.querySelectorAll('.task-list-row')
  const needle=query.trim().toLowerCase()
  for(const el of list)el.hidden=!el.textContent.toLowerCase().includes(needle)
  if(list.length)document.querySelector('#task-empty').hidden=[...list].some(b=>!b.hidden)
}
export function taskDetail(t,uid,askBtn,button){
  const route=t.issuer===uid?'taskVerify':'taskUpdate'
  const actions=t.actions.map((op,i)=>button(route,op,{task_id:t.id,operation:op,revision:t.revision},
    ['取消','退回','拒绝延期','拒绝转交'].includes(op)?'danger':i===0?'primary':'')).join('')
  const trail=t.history.slice().reverse().map(event=>'<li><div><b>'+e(event.name)+(event.on_behalf_of?'（代理 '+e(event.on_behalf_of)+'）':'')+' · '+e(event.operation)+'</b><time>'+e(stamp(event.at))+'</time></div>'+
    (event.note?'<p>'+e(event.note)+'</p>':'')+(event.new_due?'<p>申请至 '+e(when(event.new_due))+'</p>':'')+
    (event.target_name?'<p>接任人 '+e(event.target_name)+'</p>':'')+'</li>').join('')
  return '<div class="task-detail"><div class="line spread"><div class="line">'+status(t)+past(t)+'</div>'+askBtn+'</div>'+
    '<h3>'+e(t.title)+'</h3><p class="sub">'+e(t.id)+(t.project?' · '+e(t.project):'')+'</p>'+
    (t.on_behalf_of?field('代理办理',t.assignee_name+' · '+t.on_behalf_of):'')+field('交办人 → 负责人',t.issuer_name+' → '+t.assignee_name)+field('截止时间',when(t.due))+
    (t.requirement?field('交付要求',t.requirement):'')+(t.depends_on?field('前置任务',t.depends_on+' · '+(t.waiting||'已完成')):'')+
    (t.change?field(t.change.type+'申请',t.change.note+(t.change.due?' · '+when(t.change.due):t.change.target?' · '+t.change.target:'')):'')+
    '<div class="hint"><b>'+e(t.criterion==='结果说明'?'人工核验':t.criterion)+'</b>　'+e(t.proof.text)+(t.asset_sn||t.bill_id?' · '+e(t.asset_sn||t.bill_id):'')+'</div>'+
    (actions?'<div class="actions segment task-actions">'+actions+'</div>':'')+
    '<h3>办理记录</h3><ol class="task-trail">'+trail+'</ol></div>'
}
export function changeSummary(card){
  const d=card.data
  const changed=d.previous_status!==card.status
  const rows=[
    ['任务编号',d.task_id],
    ['代理对象',d.principal_name],
    ['负责人',d.assignee_name+' · '+d.assignee],
    ['办理后状态',changed?d.previous_status+' → '+card.status:card.status],
    ['截止时间',when(d.due)],
    [d.operation==='拒绝延期'?'原申请延期至':'申请延期至',d.new_due&&when(d.new_due)],
    ['拟转交给',d.target_name&&d.target_name+' · '+d.target_user_id],
    ['原申请说明',d.change_note],
    ['前置任务',d.depends_on],
    ['提交的结果',d.progress_note],
    ['核验依据',d.proof],
    [d.operation==='提交核验'?'结果说明':d.operation==='反馈'?'进展情况':'处理说明',d.note]
  ]
  return '<div class="details">'+rows.filter(([,value])=>value).map(([k,v])=>field(k,v)).join('')+'</div>'
}
export function assignmentSummary(list){
  return '<div class="task-previews">'+list.map((r,i)=>'<section><div class="line spread"><b>'+e((i+1)+'　'+r.assignee_name+' · '+r.assignee)+'</b>'+flag('截止 '+when(r.due))+'</div>'+
    '<strong>'+e(r.task_title)+'</strong><p>'+e([r.project_name,r.criterion,r.asset_sn||r.bill_id,r.requirement].filter(Boolean).join(' · '))+'</p>'+
    (r.depends_on?'<p>待 '+e(r.depends_on)+' 核验通过后开始</p>':'')+'<small>'+e(r.task_id)+'</small></section>').join('')+'</div>'
}

const input=(caption,name,html,wide=false)=>'<label class="field'+(wide?' wide':'')+'"><span class="fieldname">'+e(caption)+'</span>'+html.replace('NAME','name="'+name+'" aria-label="'+e(caption)+'"')+'</label>'
const select=(label,k,choices,value,optional=false)=>input(label,k,'<select NAME '+(optional?'':'required')+'>'+opt(choices,value,optional?'不关联':'请选择')+'</select>')
const dateFields=(value,key='due')=>input('截止日期',key,'<input NAME type="date" required value="'+e(value?.slice(0,10))+'">')+
  input('截止时间（选填）','due_time','<input NAME type="time" value="'+e(value?.slice(11))+'">')
const textarea=(label,k,value,required=true)=>input(label,k,'<textarea NAME rows="3" maxlength="600" '+(required?'required':'')+'>'+e(value)+'</textarea>',true)
const staff=(state,skip=[])=>state.users.filter(p=>!p.disabled&&!skip.includes(p.id)).map(p=>[p.id,p.name+' · '+p.dept+' · '+p.id])
export function assignmentForm(state,name,d){
  const uid=state.me.id,boss=state.me.roles.includes('ROLE_BOSS')
  if(name==='taskCreate'){
    const projects=state.projects.filter(p=>boss||p.manager===uid)
    const persons=staff(state,[uid]).filter(([id])=>boss||projects.some(p=>p.members.includes(id)))
    const criteria=['结果说明','设备归库',...boss?['催收跟进','回款到账']:[]]
    const ongoing=state.assignments.filter(t=>t.issuer===uid&&!t.finished).map(t=>[t.id,t.title+' · '+t.assignee_name])
    const assets=state.assets.filter(a=>a.status==='外借').map(a=>[a.sn,a.name+' · '+a.sn])
    const bills=projects.flatMap(p=>(p.plan||[]).filter(b=>b.due&&b.amount-b.received-(b.waived||0)>0).map(b=>[b.id,p.name+' · '+b.name]))
    return '<p class="intro">确认后通知负责人。截止时间留空时按当天结束计算。</p>'+
      (d.assignments||[d]).map((r,i)=>'<fieldset class="task-edit" data-task-edit><legend>任务 '+(i+1)+'</legend><div class="fields">'+
        input('任务内容','title','<input NAME maxlength="150" required value="'+e(r.title)+'">',true)+
        select('负责人','assignee',persons,r.assignee)+select('关联项目','project_id',projects.map(p=>[p.id,p.name]),r.project_id,boss)+
        dateFields(r.due)+select('核验方式','criterion',criteria,r.criterion||'结果说明')+
        select('前置任务（选填）','depends_on',[...i?['上一项']:[],...ongoing],r.depends_on,true)+
        select('归库设备','asset_sn',assets,r.asset_sn)+select('应收期次','bill_id',bills,r.bill_id)+
        textarea('交付要求（选填）','requirement',r.requirement,false)+'</div></fieldset>').join('')
  }
  const t=state.assignments.find(t=>t.id===d.task_id)
  if(!t||!t.actions.includes(d.operation))return
  const op=d.operation
  const needs=['反馈','阻塞','退回','取消','申请延期','申请转交','拒绝延期','拒绝转交','转交','解除前置','提交核验'].includes(op)
  return '<p class="hint">'+e(t.title)+' · '+e(t.assignee_name)+' · 截止 '+e(when(t.due))+'</p>'+
    (t.change?field('申请说明',t.change.note+(t.change.due?' · '+when(t.change.due):t.change.target?' · '+t.change.target:'')):'')+
    (t.progress?field('上次反馈',t.progress):'')+field('核验依据',t.proof.text)+
    '<div class="fields">'+(op==='申请延期'?dateFields(d.new_due,'new_due'):'')+
    (['转交','申请转交'].includes(op)?select('新负责人','target_user_id',staff(state,[t.assignee,t.issuer]),d.target_user_id):'')+
    textarea(op==='提交核验'?'结果说明':op==='反馈'?'进展情况':'处理说明'+(needs?'':'（选填）'),'note',d.note,needs)+'</div>'
}
export function updateTaskFields(form){
  for(const group of form.querySelectorAll('[data-task-edit]')){
    const type=group.querySelector('[name=criterion]').value
    for(const key of ['asset_sn','bill_id']){
      const el=group.querySelector('[name='+key+']')
      const visible=key==='asset_sn'?type==='设备归库':['回款到账','催收跟进'].includes(type)
      el.disabled=el.closest('label').hidden=!visible
    }
  }
}
export function taskValues(form,name,d){
  const read=parent=>{
    const values=Object.fromEntries([...parent.querySelectorAll('[name]:enabled')].filter(el=>el.value.trim()).map(el=>[el.name,el.value.trim()]))
    if(values.due_time)values[values.due?'due':'new_due']+='T'+values.due_time
    delete values.due_time
    return values
  }
  if(name==='taskCreate'){
    const assignments=[...form.querySelectorAll('[data-task-edit]')].map(read)
    return assignments.length>1?{assignments}:assignments[0]
  }
  return {task_id:d.task_id,operation:d.operation,revision:d.revision,...read(form)}
}
