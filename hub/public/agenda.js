import {e,ico,btn,opt} from './forms.js'

const icons={signin:'clock',schedule:'calendar-clock',progress:'chart-no-axes-combined',budget:'chart-pie',
  contact:'contact',receivable:'wallet',asset:'package',payout:'receipt-text',approval:'clipboard-check',task:'list-checks',stock:'boxes'}
const action=(label,d,cl='link')=>btn(label,'form','data-name="subscription" data-fields="'+e(JSON.stringify(d))+'"',cl)
const edit=(label,scope,d)=>action(label,{scope,...d})
const settings=(scope,label)=>btn(ico('sliders-horizontal',15)+label,'alertSettings','data-key="'+scope+'"')
const readTime=v=>v?.replace('T',' ')
const filter={all:['全部',()=>true],active:['需关注',x=>!x.snoozed&&x.ready],later:['稍后提醒',x=>x.snoozed],work:['未完事项',x=>x.thread_id]}
const title=x=>[x.kind,x.project].filter(Boolean).join(' · ')
const open=x=>{
  const [op,id,label]=x.request_id?['request',x.request_id,'查看单据']:x.task_id?['assignment',x.task_id,'查看任务']:
    x.customer_id?['customer',x.customer_id,'查看客户']:x.thread_id?['resumeTask',x.thread_id,x.kind==='跟踪中'?'复查计划':'继续办理']:
    x.asset_sn?['go','warehouse','查看设备']:x.project_id?['project',x.project_id,'查看项目']:['go',x.link,x.link==='attendance'?'查看考勤':'查看台账']
  return btn(label+ico('chevron-right',14),op,'data-'+(op==='go'?'page':'id')+'="'+e(id)+'"','link')
}
export function agendaRows(rows,live){
  return rows.map((item,i)=>{
    const v=live?.find(a=>a.id===item.id)||item
    const later=(!live||live.includes(v))&&v.enabled&&v.ready?action(ico(v.snoozed?'bell-ring':'clock-3',14)+(v.snoozed?'恢复提醒':'稍后提醒'),
      {operation:v.snoozed?'恢复提醒':'稍后提醒',event_id:v.id},'plain'):''
    const note=v.snoozed?'延至 '+readTime(v.until):v.enabled===false?'自动提醒已关闭':''
    return '<article class="agenda-row"><span class="agenda-icon '+(v.priority<=1&&!v.snoozed?'urgent':'')+'">'+ico(icons[v.rule]||'file-pen-line',18)+'</span>'+
      '<div class="agenda-text"><strong>'+(i+1)+'. '+e(title(v))+'</strong><p>'+e(v.detail)+'</p><small>'+e([v.owner,v.advice,note].filter(Boolean).join(' · '))+'</small></div>'+
      '<div class="actions">'+later+open(v)+'</div></article>'
  }).join('')
}
export function agendaPage(state,tab,heading){
  const rows=state.agenda||[],list=rows.filter(filter[tab][1])
  const tabs=Object.entries(filter).map(([key,[name,test]])=>btn(name+' '+rows.filter(test).length,'agendaTab',
    'data-key="'+key+'" aria-pressed="'+(key===tab)+'"',tab===key?'chosen':'plain')).join('')
  const ops=settings('personal','我的提醒')+(state.reminderSettings.company?settings('company','公司规则'):'')
  return heading('工作清单',state.now.replace('T',' ')+' · 仅显示与你相关的事项，完成后自动移出',ops)+
    '<section class="panel agenda-list"><div class="panelhead"><div class="actions agenda-tabs">'+tabs+'</div>'+
    btn(ico('messages-square',15)+'对话处理','ask','data-text="查看我的工作清单"','link')+'</div>'+
    (list.length?agendaRows(list):'<div class="empty">'+ico('circle-check',23)+'当前没有待处理事项</div>')+'</section>'
}
export function agendaStart(state){
  const rows=state.agenda.filter(v=>v.enabled&&!v.snoozed&&v.ready)
  if(!rows.length)return ''
  return '<section class="agenda-start"><div class="line spread"><b>'+ico('list-checks',16)+'今日关注</b>'+
    btn('查看工作清单'+ico('chevron-right',14),'ask','data-text="查看我的工作清单"','link')+'</div>'+
    rows.slice(0,3).map((v,i)=>'<div class="agenda-start-row"><i class="'+(v.priority<=1?'urgent':'')+'"></i><span>'+(i+1)+'. '+e(title(v))+
      '</span><small>'+e(v.detail)+'</small>'+open(v)+'</div>').join('')+'</section>'
}
const quiet=([a,b])=>!a||a===b?'未设置':a+' 至 '+b+(a>b?'（次日）':'')
export function alertSettings(state,scope){
  const config=state.reminderSettings[scope],company=scope==='company'
  if(!config)return ''
  return '<p class="intro">'+(company?'统一设置自动站内预警。调整接收范围仅能在每项业务已有的授权范围内进行。':
    '公司免打扰 '+e(quiet(state.reminderSettings.companyQuiet))+'。个人可减少提醒，审批通知和正式任务仍正常接收。')+'</p>'+
    '<div class="alert-setting"><div><b>免打扰</b><small>'+e(quiet(config.quiet))+'</small></div>'+edit('调整时间',scope,{operation:'免打扰'})+'</div>'+
    config.rules.map(r=>'<div class="alert-setting"><div><b>'+e(r.label)+'</b><small>'+
      e([!r.enabled?'关闭':r.companyEnabled===false?'公司已关闭':r.frequency==='跟随公司'?'跟随公司 · '+r.companyFrequency:r.frequency,r.unit&&r.threshold+' '+r.unit,r.earliest&&r.earliest!=='00:00'&&'最早 '+r.earliest,r.recipients?.join('、')].filter(Boolean).join(' · '))+
      '</small></div>'+edit('调整',scope,{operation:'规则',rule:r.key})+'</div>').join('')
}
export function subscriptionSummary(data){
  return [['生效范围',data.target],['操作',data.operation],['提醒事项',data.topic],['自动提醒',data.delivery],
    ['提醒频率',data.frequency],['当天最早提醒',data.earliest],['触发条件',data.condition],['接收范围',data.audience],['免打扰',data.quiet],['再次核对时间',readTime(data.until)]]
    .filter(([,v])=>v).map(([label,v])=>'<div class="kv"><span>'+label+'</span><strong>'+e(v)+'</strong></div>').join('')
}

export function subscriptionForm(state,d){
  const scope=d.scope||'personal',cfg=state.reminderSettings[scope],operation=d.operation||'规则'
  if(!cfg)return ''
  const company=scope==='company'
  const hidden=(k,v)=>'<input type="hidden" name="'+k+'" value="'+e(v)+'">'
  const label=(name,body)=>'<label class="alert-field"><b>'+e(name)+'</b>'+body+'</label>'
  const input=(k,v,type,extra='')=>'<input required type="'+type+'" name="'+k+'" value="'+e(v)+'" '+extra+'>'
  const select=(k,v,options)=>'<select name="'+k+'">'+opt(options,v,'')+'</select>'
  let body=hidden('scope',scope)+hidden('operation',operation)+hidden('revision',cfg.revision)
  if(operation==='免打扰'){
    const times=cfg.quiet
    body+='<div class="grid2">'+label('开始时间',input('quiet_start',d.quiet_start??times[0]??'20:00','time'))+
      label('结束时间',input('quiet_end',d.quiet_end??times[1]??'09:00','time'))+'</div><p class="muted">使用北京时间，可跨午夜。开始与结束相同表示取消本范围的免打扰。</p>'
  }else if(operation==='规则'){
    const r=cfg.rules.find(v=>v.key===d.rule)||cfg.rules[0]
    body+=label('提醒类别',select('rule',r.key,cfg.rules.map(v=>[v.key,v.label])))+
      label('自动提醒',select('enabled',String(d.enabled??r.enabled),[['true','开启'],['false','关闭']]))+
      label('提醒频率',select('frequency',d.frequency||r.frequency,[...company?[]:['跟随公司'],'每天','每周','仅一次']))
    body+=label('当天最早提醒时间 · 北京时间',input('not_before',d.not_before??r.not_before,'time'))+
      '<p class="muted">00:00 表示不限。只对满足条件的事项提醒，仍遵守公司规则和免打扰设置。</p>'
    if(company&&r.unit)body+=label('阈值 · '+r.unit,input('threshold',d.threshold??r.threshold,'number','min="'+r.min+'" max="'+r.max+'"'))
    if(company)body+='<fieldset class="alert-field"><legend>业务接收范围</legend><div class="checks">'+r.roles.map(k=>'<label><input type="checkbox" name="recipients" value="'+e(k)+'" '+
      ((d.recipients||r.recipients).includes(k)?'checked':'')+'>'+e(k)+'</label>').join('')+'</div></fieldset>'
    else body+='<p class="muted">公司规则'+(r.companyEnabled?'为'+e(r.companyFrequency):'已关闭')+'。个人设置与公司规则同时生效，按较低频率提醒。</p>'
  }else{
    const row=state.attention.find(v=>v.id===d.event_id)
    if(!row)return ''
    body+=hidden('event_id',row.id)+'<p class="intro">'+e(title(row))+'<br>'+e(row.detail)+'</p>'
    if(operation==='稍后提醒'){
      const initial=new Date(Date.parse(state.now+':00Z')+3600000).toISOString().slice(0,16)
      body+=label('再次提醒时间 · 北京时间',input('until',d.until||initial,'datetime-local','min="'+state.now+'"'))
    }
  }
  return '<p class="intro">'+(company?'全公司 · ':'仅本人 · ')+e(operation)+'</p>'+body
}
export function subscriptionValues(form){
  const fd=new FormData(form),d=Object.fromEntries(fd)
  if(fd.has('enabled'))d.enabled=d.enabled==='true'
  if(d.scope==='company'&&d.operation==='规则')d.recipients=fd.getAll('recipients')
  return d
}
