import {tabHeaders,hasTab,storageKey,watchAccount,exitAccount,loginPage,accountDetails,changePassword,openAttachment} from './account.js'
import {mountOperations} from './operations.js'
import {organizationPage,organizationForm,handoverPanel,organizationSummary} from './organization.js'
import {basisCard} from './decision.js'
import {goalCard,planActions,verification,assignmentMessage} from './goals.js'
import {agendaPage,agendaRows,agendaStart,alertSettings,subscriptionForm,subscriptionSummary,subscriptionValues} from './agenda.js'
import {taskList,searchTasks,taskDetail,assignmentSummary,changeSummary,assignmentForm,updateTaskFields,taskValues} from './assignments.js'
import {openMemory,taskRows} from './memory.js'
import {openModelSettings,visitorOptions,visitorTurn} from './model-settings.js'
import {tripCard,authorization} from './travel.js'
import {e,ico,btn,cash,hours,opt,titles,labels,specs,fieldHTML} from './forms.js'
const $=q=>document.querySelector(q),$$=q=>Array.from(document.querySelectorAll(q))
const root=$('#root'),dialog=$('#dialog')
const pages={agenda:['list-todo','工作清单'],assignments:['list-checks','协作任务'],home:['layout-dashboard','工作概览'],chat:['messages-square','办公助手'],approval:['clipboard-check','审批中心'],messages:['bell','消息中心'],
  attendance:['calendar-clock','考勤请假'],crm:['contact','客户管理'],projects:['layers-3','项目管理'],finance:['wallet','财务管理'],warehouse:['boxes','仓库管理'],
  operations:['activity','运行中心'],organization:['users-round','组织管理'],knowledge:['book-open','知识库'],audit:['shield-check','操作日志']}
const opsView={tab:'overview',review:'pending',page:1,days:7}
let taskTab='all',agendaTab='all'
let loginMode
let state,page=location.hash.slice(1)||'chat',month='',filter='',dialogName='',formFields=[],timer,formData={},speech,scanner,chat=[],chartDays=60,busy=false,provider=''
let temporary=false,conversation='',draftText='',invoiceFiles=[],chatFile=null
let pageRef,detached=false,resumeDraft,stepPlan
const icons=()=>window.lucide?.createIcons({attrs:{'stroke-width':1.8}})
const has=(...roles)=>roles.some(k=>state.me.roles.includes('ROLE_'+k))
const manager=()=>has('BOSS','HR_FIN')
const ability=name=>state.abilities.includes(name)
const canWarehouse=()=>has('WAREHOUSE','HR_FIN','PM','IMPL')
const mine=p=>p.project_type==='内部项目'&&p.initiator===state.me.id||p.manager===state.me.id||p.owner===state.me.id||p.members.includes(state.me.id)
const who=id=>state.users.find(a=>a.id===id)?.name||id||'—'
const proj=id=>state.projects.find(p=>p.id===id)
const pname=id=>proj(id)?.name||id||'公共费用'
const myRole=u=>u.roles.map(k=>state.roles[k]).join(' / ')
const dateText=at=>new Date(at+28800000).toISOString().slice(0,16).replace('T',' ')
const pending=()=>state.requests.filter(r=>r.canReview).sort((a,b)=>b.at-a.at)
const today=()=>state.now.slice(0,10)
const tag=(label,cl='')=>'<span class="tag '+cl+'">'+e(label)+'</span>'
const empty=s=>'<div class="empty">'+ico('inbox',27)+e(s||'暂无记录')+'</div>'
function askContext(type='',id='',label=pages[page][1]){
  const section={assignment:'assignments',project:'projects',customer:'crm',request:'approval',bill:'finance',asset:'warehouse',stock:'warehouse'}[type]||page
  return btn(ico('messages-square',15)+'询问助手','askContext','data-page="'+section+'" data-kind="'+type+'" data-id="'+e(id)+'" data-label="'+e(label)+'" title="询问助手 · '+e(label)+'"',type?'link context-ask':'context-ask')
}
const heading=(title,sub='',actions='')=>'<div class="heading"><div><h1>'+e(title)+'</h1><p>'+e(sub)+'</p></div><div class="actions">'+askContext()+actions+'</div></div>'
const block=(title,body,action='',cl='')=>'<section class="panel '+cl+'"><div class="panelhead"><h3>'+e(title)+'</h3>'+action+'</div>'+body+'</section>'
const go=(text,link,cl='plain')=>btn(text+ico('chevron-right',15),'go','data-page="'+link+'"',cl)
const action=(name,label='',data={},cl='')=>btn(label||e(titles[name]),'form','data-name="'+name+'" data-fields="'+e(JSON.stringify(data))+'"',cl)
const exp=(kind,label='导出 Excel')=>btn(ico('download',15)+label,'export','data-kind="'+kind+'"')
const viewFile=m=>m?'<a class="link" href="/api/file?id='+encodeURIComponent(m.id)+'" target="_blank" rel="noopener">'+ico('paperclip',14)+e(m.name)+'</a>'+(m.description?'<small class="sub">'+e(m.description)+'</small>':''):''
const table=(cols,rows)=>rows.length?'<div class="tablebox"><table><thead><tr>'+cols.map(c=>'<th>'+e(c)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(cell=>'<td>'+cell+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>':empty()
const line=(a,b)=>'<div class="kv"><span>'+e(a)+'</span><strong>'+b+'</strong></div>'
const secondary=(a,b)=>'<strong>'+e(a)+'</strong><small class="sub">'+e(b)+'</small>'
const error=msg=>'<div class="warn">'+ico('triangle-alert')+'<span>'+e(msg)+'</span></div>'
const userBy=id=>state.users.find(u=>u.id===id)
const initials=name=>'<span class="avatar">'+e(name.slice(-2))+'</span>'
const projectBtn=p=>btn(e(p.name),'project','data-id="'+e(p.id)+'"','link')
const progress=v=>'<div class="progress"><span><b style="width:'+Math.min(100,Math.max(v,0))+'%"></b></span>'+e(v)+'%</div>'
const sum=(rows,fn)=>rows.reduce((n,x)=>n+(fn(x)||0),0)
const metric=(label,value,sub,icon,color='')=>'<div class="metric '+color+'"><div class="line"><span class="mini">'+ico(icon,17)+'</span>'+e(label)+'</div><b>'+e(value)+'</b><small>'+e(sub)+'</small></div>'
const metrics=(...xs)=>'<section class="metrics">'+xs.join('')+'</section>'
function toast(s){
  clearTimeout(timer);$('#toast').textContent=s;$('#toast').hidden=false
  timer=setTimeout(()=>$('#toast').hidden=true,3300)
}
async function api(path,body){
  const raw=body instanceof File
  if(raw&&state?.hostedPreview&&body.size>1048576)throw Error('线上预览仅支持 1 MB 以内的演示文件。')
  if(state?.hostedPreview&&path==='/api/agent')body=visitorTurn(body,state.visitorProviders)
  const res=await fetch(path,{redirect:'error',method:body===undefined?'GET':'POST',headers:{...tabHeaders(),'X-LZX-Hub':'1','X-LZX-Actor':state?.me.id||'',...(!raw?{'Content-Type':'application/json'}:{})},
    body:body===undefined?undefined:raw?body:JSON.stringify(body)})
  if(res.ok&&(path.startsWith('/api/export')||path.startsWith('/api/report')))return res.blob()
  if(res.ok&&(path.startsWith('/api/file?')||path.startsWith('/api/travel/file?')))return res
  const data=await res.json()
  if(!res.ok){if(res.status===401)expired();throw Object.assign(Error(data.error||'服务未响应'),{status:res.status})}
  if(data.hostedPreview&&data.me)Object.assign(data,visitorOptions(data.visitorProviders))
  return data
}
function expired(){
  dialog.close()
  speech?.abort()
  if(loginMode||!state?.isDemo)return exitAccount('登录已过期，请重新登录。未确认的操作不会提交。')
  const previous=state.me
  root.innerHTML='<form id="login" class="panel login"><h2>LZX Work · 演示身份</h2><p>登录已过期，请重新进入并核对记录。未完成的操作不会自动提交。</p>'+
    '<button class="primary">以 '+e(previous.name)+' 的演示身份重新进入</button></form>'
  $('#login').onsubmit=async ev=>{
    ev.preventDefault()
    try{await api('/api/demo',{user_id:previous.id});location.reload()}catch(err){toast(err.message)}
  }
}
function navigate(k,refreshing=false){
  if(k!==page){if(page==='chat')draftText=$('#chat textarea')?.value||'';filter='';page=k;history.pushState(null,'','#'+k)}
  if(dialog.open)dialog.close()
  // A table rendered from stale data would be replaced mid-keystroke when
  // the authenticated refresh completes. Expose its controls only once.
  if(refreshing)$('#surface').innerHTML='<div class="empty" role="status">正在读取最新记录…</div>'
  else render()
  window.scrollTo(0,0)
}
function render(){
  if(!state)return
  const visible=new Set(['chat',...state.capabilities.map(g=>g.page)])
  if(state.operationsEnabled)visible.add('operations')
  const groups=[['工作台',['chat','home','agenda','assignments','approval','messages','operations']],['业务管理',['attendance','crm','projects','finance','warehouse']],['组织',['organization','knowledge','audit']]]
    .map(([label,items])=>[label,items.filter(k=>visible.has(k))])
  if(!groups.some(g=>g[1].includes(page)))page='home'
  const u=state.me,count=pending().length,taskCount=state.assignments.filter(t=>t.pending).length
  const groupsHTML=groups.map(([title,ids])=>'<div class="navtitle">'+title+'</div>'+ids.map(id=>btn(ico(pages[id][0],18)+pages[id][1]+(id==='operations'&&state.operationsAlerts?'<span class="bubble ops-count" title="今日服务提醒">'+state.operationsAlerts+'</span>':id==='approval'&&count?'<span class="bubble">'+count+'</span>':id==='assignments'&&taskCount?'<span class="bubble">'+taskCount+'</span>':''),'go','data-page="'+id+'"',page===id?'selected':'')).join('')).join('')
  if(!state.isDemo)document.title=u.name+' · '+pages[page][1]+' · LZX Work'
  const profile=initials(u.name)+'<div><strong>'+e(u.name)+'</strong><small>'+e(myRole(u))+'</small></div>'+ico(state.isDemo?'chevrons-up-down':'settings',15)
  const fresh=btn(ico('plus',17)+'新对话','newChat','','new-task')
  const recent=state.chats?.length?'<div class="recent"><div class="navtitle">最近对话</div>'+state.chats.map(c=>btn('<span>'+e(c.title)+'</span>'+(c.pending?'<i title="待确认"></i>':''),'resume','data-id="'+e(c.id)+'" title="'+e(c.title)+'"',conversation===c.id&&page==='chat'?'current':'' )).join('')+'</div>':''
  const nav=fresh+btn(ico('history',17)+'任务与记忆','memory','','memory-launch')+recent+groupsHTML
  root.classList.toggle('agent-page',page==='chat')
  root.innerHTML='<aside><div class="brand"><svg width="32" height="32" viewBox="0 0 32 32" fill="none"><path d="M14 2 2 23h12zm3 6v15h12z" fill="#7de2c6"/><path d="M2 26h27l-5 4H7z" fill="white"/></svg>LZX <em>Work</em></div><nav>'+nav+'</nav>'+btn(profile,'profile','','profile')+'</aside><div class="veil" data-do="menu"></div>'+
   '<main><header><div class="line">'+btn(ico('menu'),'menu','','plain mobile')+'<b>'+pages[page][1]+'</b>'+(page==='chat'?'<span class="mode-badge">Agent</span>'+btn(ico('square-pen',16),'newChat','title="新对话"','plain mobile'):'<span class="crumb">企业业务中台</span>')+'</div><div class="line">'+(state.isDemo?btn(ico('repeat-2',14)+'演示身份 · '+e(myRole(u)),'profile','','demo'):btn(ico('user-round',14)+e(u.name)+'<small>'+e(u.id)+'</small>','profile','title="我的账号"','account-chip'))+btn(ico('refresh-cw',16),'refresh','title="刷新数据"','plain')+btn(ico('bell',18),'go','data-page="messages" title="消息中心"','plain')+'</div></header><div id="surface"></div></main>'
  $('#surface').innerHTML=({home,chat:assistant,agenda:()=>agendaPage(state,agendaTab,heading),assignments,approval,messages,attendance,crm,projects,finance,warehouse,organization:()=>organizationPage(state,{heading,block,search,table,tag}),knowledge,audit,
    operations:()=>heading('运行中心','查看办公助手的使用情况，审核问题案例并管理本机备份。')+'<div id="operations"><div class="empty" role="status">正在汇总运行记录…</div></div>'})[page]()
  if(page==='operations')mountOperations($('#operations'),{view:opsView,table,state,api,icons,popup,dialog,toast})
  if(filter&&$('#filter'))applyFilter()
  if(page==='assignments'&&filter)searchTasks(filter)
  icons()
  if(page==='chat'&&chat.length){const thread=$('.thread'),last=thread.lastElementChild
    thread.scrollTop=last.offsetHeight>thread.clientHeight-50?thread.scrollHeight-last.offsetHeight-48:thread.scrollHeight}
}
async function refresh(){
  const prior=state?.me.id
  state=await api('/api/state'+(month?'?month='+month:''))
  if(prior&&prior!==state.me.id){taskTab='all';agendaTab='all';resetThread();filter='';page='chat';clearProvider();dialog.close()}
  if(!prior)provider=sessionStorage.getItem(storageKey('yf-chat-provider'))||''
  if(!state.modelOptions.some(([id])=>id===provider))provider=state.defaultProvider
  if(!prior)conversation=sessionStorage.getItem(storageKey('yf-current-chat'))||''
  if(conversation&&(temporary||state.chats?.some(x=>x.id===conversation)))await syncThread(conversation)
  else if(conversation)resetThread()
  render()
}
function profile(){
  if(!state.isDemo)return popup('我的账号',accountDetails(state.me,myRole(state.me),loginMode==='password'),'account-dialog')
  popup('当前身份','<p class="intro">'+(state.hostedPreview?'线上预览 · 数据临时保存，请勿填写真实资料。':'本机演示账本')+' 各身份共享演示单据，切换后按新角色重新加载权限。</p><div class="profiles">'+state.users.filter(u=>!u.disabled).map(u=>
    btn(initials(u.name)+'<span>'+e(u.name)+'<small class="sub">'+e(myRole(u))+' · '+e(u.id)+'</small></span>'+(u.id===state.me.id?ico('check'):''),'switch','data-id="'+e(u.id)+'"')).join('')+'</div>')
}
function chart(entries,days=chartDays){
  const lines=[['累计回款','#0b8974'],['累计成本','#efa654']]
  const width=626,height=220,base=185
  const start=new Date(today()).getTime()-(days-1)*86400000
  const points=Array.from({length:days},(_,i)=>{
    const date=new Date(start+i*86400000).toISOString().slice(0,10)
    const group=entries.filter(x=>dateText(x.at).slice(0,10)<=date)
    return {date,values:[sum(group.filter(x=>x.type==='回款'),x=>x.amount),sum(group.filter(x=>['报销','耗材','维修'].includes(x.type)),x=>x.amount)]}
  })
  const max=Math.max(100,...points.flatMap(x=>x.values))
  const step=10**Math.floor(Math.log10(max/4))
  const top=Math.ceil(max/(step*4))*step*4
  const X=i=>58+i*(width-70)/(days-1),Y=v=>base-(base-15)*v/top
  const grid=Array.from({length:5},(_,i)=>{
    const val=top*i/4,y=Y(val)
    return '<line x1="58" y1="'+y+'" x2="614" y2="'+y+'" stroke="#e6eceb" stroke-dasharray="4 4"/><text x="45" y="'+(y+4)+'" text-anchor="end">'+(val>=1000000?+(val/1000000).toFixed(1)+'万':val/100)+'</text>'
  }).join('')
  const series=lines.map(([,color],j)=>{
    const path=points.map(({values:v},i)=>[X(i),Y(v[j])].join(',')).join(' ')
    return (j===0?'<polygon fill="url(#fade)" points="58,185 '+path+' 614,185"/>':'')+'<polyline fill="none" points="'+path+'" stroke="'+color+'" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.6"/><circle cx="614" cy="'+Y(points.at(-1).values[j])+'" r="4.2" fill="'+color+'" stroke="white" stroke-width="2"/>'
  }).join('')
  const labels=Array.from({length:6},(_,i)=>Math.round((days-1)*i/5)).map(i=>'<text x="'+X(i)+'" y="209" text-anchor="middle">'+points[i].date.slice(5).replace('-','/')+'</text>').join('')
  const hover=points.map(({date,values:v},i)=>'<rect class="hover" x="'+(X(i)-275/days)+'" width="'+558/days+'" y="10" height="176"><title>'+date+'  回款 '+cash(v[0])+'  成本 '+cash(v[1])+'</title></rect>').join('')
  return '<div class="legend">'+lines.map(([t,c])=>'<span><b style="background:'+c+'"></b>'+t+'</span>').join('')+'<small>单位 · 元</small></div><svg class="chart" role="img" aria-label="项目累计收支走势" viewBox="0 0 '+width+' '+height+'"><defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#14a98d" stop-opacity=".15"/><stop offset="100%" stop-color="#14a98d" stop-opacity=".01"/></linearGradient></defs>'+grid+series+labels+hover+'</svg>'
}
function requestList(list,limit=200){
  if(!list.length)return empty('暂时没有待处理的单据')
  return list.slice(0,limit).map(r=>btn('<span class="mini '+(r.warning?'orange':'')+'">'+ico(({立项:'layers-3',加班:'clock',报销:'receipt',请假:'calendar-days'})[r.kind]||'clipboard-list',18)+'</span><span class="grow">'+secondary(r.kind+' · '+who(r.by),r.data.name||r.data.reason||r.data.asset_sn||dateText(r.at))+'</span>'+tag(r.paid?'已核销':r.canReview?'待处理':r.status,r.status==='已驳回'?'red':r.canReview?'amber':'')+ico('chevron-right',15),'request','data-id="'+e(r.id)+'"','job')).join('')
}
function quick(){
  const links=[['checkin','定位打卡','map-pin'],['leave','请假','calendar-plus'],['expense','拍票报销','receipt'],['warehouse',has('IMPL','PM')?'设备领用':'物资流转','package'],['init','项目立项','folder-plus'],['progress','现场汇报','flag']]
  return '<div class="quick">'+links.filter(x=>ability(x[0])).map(([key,title,icon])=>action(key,ico(icon,16)+title)).join('')+'</div>'
}
function home(){
  const admin=manager(),ps=state.projects,open=ps.filter(p=>p.stage>0&&p.stage<6)
  const bills=ps.flatMap(p=>(p.plan||[]).map(b=>({...b,project:p,left:b.amount-b.received-b.waived}))).filter(b=>b.left&&b.due).sort((a,b)=>a.due.localeCompare(b.due))
  const overdue=bills.filter(b=>b.due<today())
  const count=pending().length
  const money=admin&&metrics(
    metric('项目回款',cash(sum(ps,p=>p.flow.received_amt)),open.length+' 个进行中项目','arrow-down-left'),
    metric('待收金额',cash(sum(ps,p=>p.flow.outstanding)),overdue.length+' 期逾期 · '+cash(sum(overdue,b=>b.left)),'clock-3','orange'),
    metric('项目成本',cash(sum(ps,p=>p.flow.cost)),'已付报销、净耗材与维修','arrow-up-right','blue'),
    metric('项目净现金流',cash(sum(ps,p=>p.flow.net_cashflow)),'实收扣除已付项目报销','activity','green'))
  const personal=metrics(metric('可用调休',hours(state.balance.comp),'已冻结 '+hours(state.balance.frozen),'clock'),
    metric('剩余年假',hours(state.balance.annual),'年度额度 5 个工作日','sun','orange'),
    metric('参与项目',ps.filter(mine).length+' 个','仅本人参与的项目','layers-3','blue'),
    metric('名下设备',state.assets.filter(a=>a.holder===state.me.id).length+' 件','含转交中、维修中','package','green'))
  const main=admin?block('项目回款与成本走势',chart(state.events.filter(v=>v.project_id)),'<select aria-label="统计周期" id="period">'+opt([['30','近 30 天'],['60','近 60 天'],['90','近 90 天']],String(chartDays),'')+'</select>','widechart'):
    block('快捷办理',quick()+'<div class="space"></div>'+dailyInfo(),go('考勤记录','attendance'))
  const priorities=state.priorities?.length?block('今日优先',state.priorities.map((x,i)=>
    '<div class="prio-row"><b>'+(i+1)+'</b>'+secondary(x.kind+(x.project?' · '+x.project:''),x.detail)+
      (x.task_id?btn('查看','assignment','data-id="'+e(x.task_id)+'"','link'):x.customer_id?btn('跟进','customer','data-id="'+e(x.customer_id)+'"','link'):'')+'</div>').join(''),
    btn('问助手','ask','data-text="今天最应该处理哪三件事？"','link')):''
  const jobs=block('待我审批 · '+count,requestList(pending(),3),go('全部','approval'))
  const alerts=bills.length?block('应收提醒',bills.slice(0,4).map(b=>btn('<span class="grow">'+secondary(b.project.name,b.due+' · '+b.name)+'</span><strong>'+cash(b.left)+'</strong>'+tag(b.due<today()?'逾期':'待收',b.due<today()?'red':'amber'),'project','data-id="'+e(b.project.id)+'"','job')).join(''),go('全部','finance')):
    block('最近消息',notes(state.messages.slice(0,3)),go('全部','messages'))
  return heading(admin?'经营概览':'你好，'+state.me.name,today()+'　星期'+'日一二三四五六'[new Date(today()).getUTCDay()]+'　·　'+(state.hostedPreview?'线上预览 · 临时账本':state.isDemo?'本机演示账本':'企业账本'),btn(ico('sparkles')+'询问办公助手','go','data-page="chat"','primary'))+
    (admin?money:personal)+'<div class="twocol"><div class="stack">'+main+block('项目进展',projectTable(open.slice(0,5),true),go('全部项目','projects'))+'</div><div class="stack">'+priorities+jobs+alerts+(admin?block('快捷办理',quick()):'')+'</div></div>'
}
function projectTable(list,small=false){
  const cols=['项目名称','阶段','进度',...(small?[]:['负责人','计划周期']),'']
  return table(cols,list.map(p=>[projectBtn(p)+(small?'':'<small class="sub">'+e(p.project_type)+' · '+e(who(p.initiator))+' 发起</small>'),tag(p.status,p.stage===5||!p.stage?'amber':p.stage>=6?'gray':''),progress(p.progress),
    ...(small?[]:[e(who(p.manager)),p.start?e(p.start)+' 至 '+e(p.end):'—']),btn(ico('chevron-right'),'project','aria-label="项目详情" data-id="'+e(p.id)+'"','plain')]))
}
function notes(list){
  return list.length?list.map(m=>btn('<span class="mini">'+ico('bell-ring')+'</span><span class="grow">'+secondary(m.title,m.body)+'</span>'+ico('chevron-right',15),'note','data-id="'+e(m.id)+'"','job')).join(''):empty('暂无消息')
}
function assignments(){
  const actions=ability('taskCreate')?action('taskCreate',ico('plus')+'交办任务',{},'primary'):''
  return heading('协作任务','查看已确认的交办、跟进结果和待核验事项。',actions)+taskList(state,taskTab,filter)
}
async function showAssignment(id){
  const latest=await api('/api/state?month='+state.month)
  if(state.me.id!==latest.me.id)return
  state=latest
  const t=state.assignments.find(t=>t.id===id)
  if(!t)return toast('任务已更新或已转交，请刷新后重试。')
  popup('任务详情',taskDetail(t,state.me.id,askContext('assignment',id,t.title),action))
}
function messages(){
  return heading('消息中心','查看审批动态、日报、项目周报及到期提醒。')+block('最近通知',notes(state.messages))
}
function approval(){
  const mine=state.requests.filter(r=>r.by===state.me.id).reverse(),done=state.requests.filter(r=>!r.canReview&&r.by!==state.me.id).reverse()
  return heading('审批中心','确认前请核对原件、金额与项目归属。',state.travelUser?btn(ico('plane',16)+'我的出差单','tripList')+btn(ico('receipt-text',16)+'差旅报销单','claimList'):'')+block('待我审批 · '+pending().length,requestList(pending()))+'<div class="grid2">'+block('我发起的',requestList(mine))+block('流程记录',requestList(done))+'</div>'
}
function dailyInfo(){
  if(!state.punches)return action('checkin','打开定位打卡')
  return '<div class="day">'+state.punches.map(({kind,date,expected,stamp,status,pending})=>{
    const caption=(date===today()?'':'昨日班次 · ')+kind+' · '+(expected||'无需常规打卡')
    const time=stamp?(stamp.startsWith(date)?'':'次日 ')+stamp.slice(-5):'--:--'
    const control=stamp?tag(status):pending?tag('补签待批','amber'):action('checkin',ico('map-pin',15)+kind,{kind},'link')
    return '<div><span>'+e(caption)+'</span><b>'+e(time)+'</b>'+control+'</div>'
  }).join('')+'</div>'
}
function attendanceTable(rows){
  return table(['员工','签到','签退','迟到 / 早退','缺签','外勤班次','外勤时长','加班次数','加班时长','事假待核薪','请假明细'],rows.map(r=>[
    e(r.name),r.signins,r.signouts,r.late+' / '+r.early,r.missing,r.outside,hours(r.externalMinutes),r.extra,hours(r.minutes),hours(r.unpaid),e(r.leave.join('，')||'—')]))
}
function staffList(staff){
  const {period,at,perDay,rows,filter,single}=staff
  const header='<span>'+ico('clock-3',14)+' 截至 '+e(at.replace('T',' '))+'</span>'
  const search=rows.length>1?'<label>'+ico('search',14)+'<input data-staff-search placeholder="姓名、工号或部门" aria-label="搜索员工"></label>':''
  const body=rows.map(r=>{
    const person=manager()?btn(e(r.name),'staffProfile','data-id="'+e(r.uid)+'" title="查看员工概况"','link'):e(r.name)
    const stamp=(txt,n)=>'<span class="'+(n?'warn-clock':'')+'">'+e(txt)+'</span>'
    const extra=perDay?(r.leave.length?'已批请假':''):('迟到 '+r.late+' 次 · 早退 '+r.early+' 次 · 缺签 '+r.missing+' 次')
    return '<div class="staff-row" data-searchable="'+e([r.name,r.uid,r.dept].join(' ').toLowerCase())+'"><div>'+person+'<small>'+e(r.dept)+' · '+e(r.uid)+'</small></div>'+
      stamp(r.inText,r.late)+stamp(r.outText,r.early)+(extra?'<small>'+e(extra)+'</small>':'')+'</div>'
  }).join('')
  const shortcuts=manager()&&single?
    btn('员工概况','staffProfile','data-id="'+e(rows[0].uid)+'"','link')+
    btn('本月考勤','ask','data-text="'+e('工号'+rows[0].uid+'本月考勤')+'"','link'):''
  const summary=single?'':'<div class="staff-cols"><span>员工'+(filter?' · '+e(filter):'')+'</span><span>签到</span><span>签退</span></div>'+
    '<div class="staff-results">'+body+'</div><p class="staff-none" '+(rows.length?'hidden':'')+'>没有符合条件的员工</p>'
  return '<div class="staff-card '+(single?'individual':'')+'" aria-label="'+e(period)+' 考勤">'+
    '<div class="staff-controls">'+header+search+shortcuts+'</div>'+summary+'</div>'
}
function attendance(){
  const b=state.balance
  return heading('考勤请假','工作日 08:30 至 17:30　·　午休 '+state.config.lunch.join(' 至 '),(has('HR_FIN')?action('calendar')+action('departure'):'')+action('attendance','申请补签',{apply_type:'补签'})+action('attendance','申请加班',{apply_type:'加班'})+action('leave','请假申请',{},'primary'))+
    (manager()&&state.teamToday?block('今日全员考勤',staffList(state.teamToday),
      '<div class="line">'+tag('已签到 '+state.teamToday.totals.signed+' / '+state.teamToday.totals.count)+btn(ico('refresh-cw',14)+'刷新','refresh','','plain')+'</div>'):'')+
    '<div class="grid2">'+block('我的考勤',dailyInfo())+block('我的假期',line('可用调休',hours(b.comp)+' · 冻结 '+hours(b.frozen))+line('可用年假',hours(b.annual))+line('本月可补签',b.quota+' 次'))+'</div>'+
    block((manager()?'全员':'个人')+'月报',attendanceTable(state.report),'<div class="line"><input type="month" id="month" aria-label="月份" value="'+e(state.month)+'">'+exp('attendance')+'</div>')+
    block('打卡记录',table(['班次','员工','类型','时间','地点','项目','状态','凭证'],state.clock.filter(r=>r.date.startsWith(state.month)).reverse().map(c=>[e(c.date),e(who(c.uid)),e(c.kind),e(c.stamp.replace('T',' ')),e(c.address||'补签'),c.project_id?e(pname(c.project_id)):'内勤',tag(c.status),viewFile(c.attachment)])))
}
function search(hint){return '<div class="search">'+ico('search',16)+'<input id="filter" placeholder="'+hint+'" value="'+e(filter)+'"></div>'}
function crm(){
  return heading('客户管理','客户档案实时同步至客户知识库，同名客户按公司或手机号区分。',ability('customer')?action('init')+action('customer',ico('plus')+'新建客户',{},'primary'):'')+
    block('客户档案',table(['姓名 / 公司','电话','地址','归属销售','跟进纪要','信用记录',''],state.customers.map(c=>[
      secondary(c.name,c.company),e(c.phone),e(c.address),e(who(c.owner)),btn(e(c.notes.at(-1)?.slice(0,20)||'查看档案'),'customer','data-id="'+e(c.id)+'"','link'),tag(c.credit,c.credit.includes('逾期')?'red':'gray'),
      ability('init')?action('init','立项',{customer_name:c.name,customer_id:c.id},'link'):''])),search('姓名、手机或公司'))
}
function projects(){
  return heading('项目管理','点击项目查看进度、资金节点与在途资产。',ability('init')?action('init',ico('plus')+'新建立项',{},'primary'):'')+
    block('项目台账 · '+state.projects.length,projectTable(state.projects),search('查找项目或负责人'))+
    block('现场汇报',table(['日期','项目','提交人','完成进度','汇报内容','附件'],state.progress.slice().reverse().map(r=>[dateText(r.at),e(pname(r.project_id)),e(who(r.by)),progress(r.percent),e(r.note),viewFile(r.attachment)])),ability('progress')?action('progress'):'')
}

function bills(ps){
  return table(['项目','期次','到期时间','应收','实收','减免','待收','开票','办理'],ps.flatMap(p=>(p.plan||[]).map(b=>{
    const left=b.amount-b.received-b.waived,a={project_id:p.id,bill_id:b.id}
    return [projectBtn(p),e(b.name)+askContext('bill',b.id,p.name+' · '+b.name),b.due?(left&&b.due<today()?tag(b.due+' 逾期','red'):b.due):'待验收',cash(b.amount),cash(b.received),cash(b.waived),cash(left),e(b.invoice||'待开票'),
      b.due&&p.stage!==7?((left&&p.owner===state.me.id?action('finance','催收',{...a,action:'催收'},'link'):'')+
        (has('HR_FIN')&&(!b.invoice||left)?action('finance',left?'核销 / 开票':'开票',{...a,action:left?'核销':'开票'},'link'):'')):'—']
  })))
}
function finance(){
  const admin=manager(),ps=state.projects
  return heading('财务管理',admin?'净现金流按实收扣除已付报销。耗材领退和维修审批计入项目成本，影响预计毛利。':'查看权限范围内的报销与应收记录。',(ability('init')?action('init'):'')+exp('expenses','导出报销')+action('expense',ico('plus')+'费用报销',{},'primary'))+
    (admin?block('项目资金流向',table(['项目','合同额','实际回款','待收款','已付报销','耗材净额','维修','净现金流','预计毛利'],ps.filter(p=>p.contract||p.project_type==='内部项目'&&p.stage>=2&&p.stage!==7).map(p=>{
      const f=p.flow,b=f.expense_breakdown
      return [projectBtn(p),...[f.contract_amt,f.received_amt,f.outstanding,b.expense,b.materials,b.repair,f.net_cashflow,f.gross].map((v,i)=>v==null||i<3&&p.project_type==='内部项目'?'—':cash(v))]
    })),exp('finance')):'')+
    (admin||has('SALES')?block('收款计划',bills(ps)):'')+
    block('报销明细',table(['申请人','项目','日期','金额','审批状态','打款凭证','考勤核验','办理'],state.requests.filter(r=>r.kind==='报销').reverse().map(r=>[
      e(who(r.by)),e(pname(r.data.project_id)),r.data.date,cash(r.data.amount),tag(r.paid?'已打款':r.status),e(r.voucher||'—'),r.warning?tag('无匹配打卡','red'):'—',
      btn('查看','request','data-id="'+e(r.id)+'"','link')+(has('HR_FIN')&&r.status==='已通过'&&!r.paid?action('payout','登记打款',{apply_id:r.id}):'')])))
}
function warehouse(){
  const op=(k,x,label=k)=>action('warehouse',label,{...x,action_type:k},'link')
  return heading('仓库管理','设备按 SN 追踪责任人，耗材按 SKU 和项目核算。',(has('BOSS','HR_FIN','WAREHOUSE')?exp('stock','导出盘点'):'')+(canWarehouse()?action('warehouse',ico('arrow-right-left')+'物资流转',{},'primary'):''))+
    block('设备台账',table(['SN 编码','设备名称','状态','责任人','所属项目','可执行操作'],state.assets.map(a=>{
      const x={asset_sn:a.sn}
      const hands=a.holder===state.me.id&&a.status==='外借'
      return [e(a.sn),e(a.name)+askContext('asset',a.sn,a.name+' · '+a.sn),tag(a.status,a.status==='在库'?'':a.status==='报废'?'gray':'amber'),e(who(a.holder)),a.project_id?e(pname(a.project_id)):'—',
        hands?op('转交',x)+op('维修',x,'报修')+op('归库',x)+op('遗失',x):a.status==='在库'&&has('IMPL','PM')?op('拿取',x,'领用'):a.status==='待修复'&&has('WAREHOUSE')?op('修复',x):
        a.status==='待赔偿核销'&&has('HR_FIN')?op('核销赔偿',x):'—']
    })),search('SN、名称或责任人'))+
    block('耗材库存',table(['SKU 编码','耗材名称','在库量','预占','可用量','单价',''],state.stock.map(m=>[e(m.id),e(m.name)+askContext('stock',m.id,m.name+' · '+m.id),m.qty,m.reserved,m.qty-m.reserved,m.cost==null?'—':cash(m.cost),has('IMPL','PM')?op('拿取',{sku:m.id},'领用'):''])))+
    block('领用与余料',table(['耗材','项目','责任人','累计净领用','待归库',''],state.alloc.filter(a=>a.qty).map(x=>[e(x.sku),e(pname(x.project_id)),e(who(x.holder)),x.qty,x.pending,x.holder===state.me.id?op('归库',{sku:x.sku,project_id:x.project_id},'退余料'):'—'])))
}
function knowledge(){
  return heading('知识库','制度查询只引用生效版本。'+(state.vectorReady?'已配置向量检索。':'当前使用本地条款匹配。'),has('HR_FIN')?action('policy',ico('upload')+'上传制度',{},'primary'):'')+
    block('制度问答','<form class="line" id="askKB"><input name="query" placeholder="例如，每个月能补签几次？" required><button class="primary">检索条款</button></form><div id="answers"></div>')+
    block('制度版本',table(['文档名','分类','版本','生效日期','维护人','分块数','状态','原件'],state.policies.map(p=>[e(p.title),e(p.category),e(p.version),e(p.effective),e(who(p.owner)),p.count,tag(p.active?'生效中':'已归档',p.active?'':'gray'),viewFile(p.attachment)])))+
    (has('BOSS','SALES')?block('客户知识库','<p class="muted">共 '+state.customers.length+' 份独立客户档案，建档后可直接搜索。</p>',go('查看档案','crm')):'')
}
function audit(){
  return heading('操作日志','最近 150 次已提交操作及自动巡检。')+block('审计记录',table(['时间','经办人','操作','请求编号','变更对象'],state.audit.map(r=>[dateText(r.at),e(who(r.uid)),e(r.description||r.action),e(r.request_id||'自动'),e(r.changes.map(v=>v.key).join('，'))])),search('查找请求或经办人'))
}
function popup(title,html,cl=''){
  dialog.className=cl;dialog.innerHTML='<div class="modalhead"><h2>'+e(title)+'</h2>'+btn(ico('x',20),'close','aria-label="关闭"','plain')+'</div><div class="modalbody">'+html+'</div>'
  if(!dialog.open)dialog.showModal()
  dialog.scrollTop=0;icons()
}
async function refreshedRecord(get){
  let record=get()
  if(!record){await refresh();record=get()}
  if(!record)toast('记录已更新，请刷新后重试')
  return record
}
async function showProject(id){
  const p=await refreshedRecord(()=>proj(id))
  if(!p)return
  const primary=(k,t,data={})=>action(k,t,{project_id:id,...data},'primary')
  let ops=askContext('project',id,p.name)
  if(p.stage===1&&p.owner===state.me.id)ops+=primary('contract','上传合同')
  if(p.manager===state.me.id&&[2,3].includes(p.stage))ops+=primary('schedule','排期与分工',{start:p.start,end:p.end,members:p.members})
  if(p.stage===3&&ability('progress')&&mine(p))ops+=primary('progress','汇报进度')
  if(p.stage===3&&p.manager===state.me.id)ops+=primary('accept','发起验收')
  if(has('BOSS')&&[1,2,3,4].includes(p.stage))ops+=action('terminate','终止项目',{project_id:id},'danger')
  const inside=p.project_type==='内部项目'
  const phases=inside?['待立项',null,'待排期','实施中','待验收','待结项','已结项']:['待立项','跟进中','已签约','实施中','待验收','待结款','已结项']
  const f=p.flow,b=f?.expense_breakdown||p.costs
  const inventory=state.assets.filter(a=>a.project_id===p.id)
  const entries=f?.entries||[]
  const grossChart=!inside&&entries.length?'<div class="curve">'+entries.map(x=>{
    const value=entries.filter(v=>v.at<=x.at&&v.type!=='回款').reduce((n,v)=>n-v.amount,p.contract)
    return {value,at:x.at}
  }).map((x,i,a)=>'<span title="'+dateText(x.at)+' 预计毛利 '+cash(x.value)+'" style="height:'+Math.max(2,85*x.value/(p.contract||1))+'%"></span>').join('')+'</div>':''
  popup(p.name,'<div class="line spread">'+tag(p.status)+e(p.id)+'</div>'+
    (p.stage!==7?'<div class="road">'+phases.map((label,i)=>!label?'':'<span class="'+(i<=p.stage?'hit':'')+'">'+label+'</span>').join('')+'</div>':'')+
    line('项目类型',e(p.project_type))+line('发起人',e(who(p.initiator)))+
    (inside?'':line('销售负责人',e(who(p.owner))))+line('项目经理',e(who(p.manager)))+
    (p.budget?line('项目预算',cash(p.budget)):'')+(p.estimated_amount&&!p.contract?line('拟合同金额',cash(p.estimated_amount)):'')+line('实施成员',e(p.members.map(who).join('、')||'待排期'))+line('项目进度',progress(p.progress))+
    (p.customer?line('关联客户',e(p.customer.company+' · '+p.customer.name)):'')+
    (p.credit?line('客户履约',e(p.credit)):'')+viewFile(p.contractFile)+viewFile(p.acceptFile)+
    (ops?'<div class="actions segment">'+ops+'</div>':'')+
    (b?'<h3>项目成本</h3>'+line('报销 / 耗材 / 维修',[b.expense,b.materials,b.repair].map(cash).join(' / ')):'')+
    (f?line('净现金流',cash(f.net_cashflow))+(inside?'':line('预计毛利',cash(f.gross)))+grossChart+chart(entries)+table(['记账日','类型','金额','摘要'],entries.map(v=>[dateText(v.at).slice(0,10),e(v.type),cash(v.amount),e(v.detail)])):'')+
    (p.plan?.length?'<h3 class="segment">应收节点</h3>'+bills([p])+p.plan.flatMap(x=>(x.followups||[]).map(y=>line(dateText(y.at),e(y.note)))).join(''):'')+
    '<h3 class="segment">在途设备 · '+inventory.length+'</h3>'+inventory.map(a=>line(a.name,e(a.status+' · '+who(a.holder)))).join('')+
    state.progress.filter(v=>v.project_id===id).map(v=>line(dateText(v.at),e(v.note))).join(''),'large')
}
function fmt(k,v){
  if(k==='assignments')return assignmentSummary(v)
  if(['due','new_due'].includes(k)&&typeof v==='string')return e(v.replace('T',' '))
  if(k==='attachment')return viewFile(v)
  if(k==='segments')return v.map(x=>'<div class="split"><b>'+x.date+'</b> '+x.ranges.map(t=>t.from+'–'+t.to).join(' / ')+' · '+hours(x.minutes)+'</div>').join('')
  if(k==='preview')return v.map((x,i)=>'<p class="chunk">'+(i+1)+'　'+e(x)+'</p>').join('')
  if(['minutes','workMinutes'].includes(k))return hours(v)
  if(['receivables','amount','remaining','share','cost','tail','previous','estimated_amount','budget'].includes(k))return cash(v)
  if(k==='percent')return v+'%'
  if(k==='days')return v+' 天'
  if(['owner','uid','holder','target_user_id'].includes(k))return e(who(v))
  if(['project_id','from_project'].includes(k))return e(pname(v))+' · '+e(v)
  if(k==='at')return dateText(v)
  if(Array.isArray(v))return e(v.join('、')||'无')
  if(typeof v==='boolean')return v?'是':'否'
  if(typeof v==='object')return details(v)
  return e(v)
}
function details(data){
  return '<div class="details">'+Object.entries(data).filter(([k,v])=>v!==null&&v!==''&&v!==undefined&&!['id','key','step','at','manifest','delegation_id','on_behalf_of'].includes(k)).map(([k,v])=>line(labels[k]||k,fmt(k,v))).join('')+'</div>'
}
function brief(r){
  return '<div class="line spread">'+secondary(who(r.by)+' · '+r.kind,dateText(r.at))+tag(r.paid?'已核销':r.status)+askContext('request',r.id,r.kind+' · '+r.id)+'</div>'+
    (r.warning?error(r.warning):'')+details(r.data)+line('审批流程',e(r.route.join(' → ')))+
    (r.waiting?line('当前待办',e(r.waiting)+(r.on_behalf_of?' · 代理 '+e(who(r.on_behalf_of)):'')):'')+r.history.map(x=>line(who(x.by)+(x.on_behalf_of?'（代理'+who(x.on_behalf_of)+'）':'')+' · '+dateText(x.at),e(x.result+' '+(x.note||'')))).join('')
}
async function request(id){
  const r=await refreshedRecord(()=>state.requests.find(r=>r.id===id))
  if(!r)return
  if(r.canReview)return form('review',{apply_id:id,decision:'同意'})
  popup('单据详情',brief(r)+(r.by===state.me.id&&r.status==='审批中'&&['请假','加班','补签','报销'].includes(r.kind)?action('withdraw','撤回申请',{apply_id:id},'danger'):'')+(r.kind==='报销'&&r.status==='已通过'&&!r.paid&&has('HR_FIN')?action('payout','登记打款',{apply_id:id},'primary'):''))
}
function reviewHTML(card,isChat=false){
  return '<div class="confirm"><div class="line spread"><h3>'+e(card.title)+'</h3>'+tag('待本人确认','amber')+'</div>'+
    (card.warning?error(card.warning):'')+(card.action==='organization'?organizationSummary(card.data):card.action==='subscription'?subscriptionSummary(card.data):card.action==='taskCreate'?assignmentSummary(card.data.assignments):['taskUpdate','taskVerify'].includes(card.action)?changeSummary(card):details(card.data))+(card.project?line('项目状态',e(card.project)):'')+
    (card.route?line('审批流程',e(card.route.join(' → '))):'')+
    (card.balance?line('办理后可用调休',hours(card.balance.comp)+' · 冻结 '+hours(card.balance.frozen)):'')+
    (card.remaining_quota!=null?line('该月剩余补签',card.remaining_quota+' 次'):'')+
    (card.total_hours?line('合计',hours(card.data.minutes)):'')+(card.new_asset_status?line('设备状态',e(card.new_asset_status)):'')+
    '<div class="muted">'+e(card.operator)+' · '+(state.isDemo?'仅写入演示账本':'提交至企业账本')+' · 尚未提交</div>'+
    '<div class="warning" role="alert"></div><div class="actions segment">'+(isChat?btn('取消','cancelCard','data-token="'+e(card.confirm_card_id)+'"','plain'):'')+(card.action==='reminder'?btn('取消','discardReminder','data-token="'+e(card.confirm_card_id)+'"'):btn('返回修改',isChat?'editChat':'edit','data-token="'+e(card.confirm_card_id)+'"'))+btn(ico('check',16)+'确认办理','confirm','data-token="'+e(card.confirm_card_id)+'"','primary')+'</div></div>'
}
let cardMap=new Map()
function alertInline(err,where=dialog){
  const area=where.querySelector('.warning')
  if(area){area.innerHTML=error(err.message||err);icons();area.scrollIntoView({block:'nearest'})}
  else toast(err.message||err)
}
function form(name,d={},editChat=false){
  const r=state.requests.find(r=>r.id===d.apply_id)
  if(['review','withdraw','payout','correct'].includes(name)&&!r)return toast('记录已更新，请刷新后重试')
  if(name==='correct')d={...r.data,amount:r.data.amount/100,...d}
  if(name==='calendar'&&d.clear_fence)d={...d,lat:'',lng:'',radius:''}
  formData={...d};dialogName=name
  if(name.startsWith('task')||name==='subscription'||name==='organization'){
    formFields=[]
    const isAlert=name==='subscription'
    const org=name==='organization'
    const body=org?organizationForm(state,d):isAlert?subscriptionForm(state,d):assignmentForm(state,name,d)
    if(!body)return toast(org?'当前目录由外部维护，请联系管理员。':isAlert?'该事项已变化，请刷新工作清单。':'请从协作任务中选择一项可处理的任务。')
    popup(org||isAlert?titles[name]:d.operation?'任务 · '+d.operation:titles[name],'<form id="entry" data-edit-chat="'+(editChat?'1':'0')+'">'+body+
      '<div class="warning" role="alert"></div><div class="footer">'+btn('返回','close')+'<button class="primary" type="submit">核对信息'+ico('arrow-right',15)+'</button></div></form>')
    if(!isAlert&&!org)updateTaskFields($('#entry'))
    return
  }
  formFields=specs(state,name,d)
  let intro=name==='review'||name==='withdraw'||name==='payout'?brief(r):name==='correct'?viewFile(r.data.attachment):''
  if(name==='review'&&r.kind==='报销'&&r.next==='ROLE_HR_FIN')intro+=action('correct','校正识别字段',{...r.data,amount:r.data.amount/100,apply_id:r.id},'link')
  if(name==='finance'){
    const p=proj(d.project_id),bill=p?.plan?.find(b=>b.id===d.bill_id)
    if(!bill){navigate('finance');toast('请在收款计划中选择对应期次。');return}
    intro=line(p.name+' · '+bill.name,'待收 '+cash(bill.amount-bill.received-bill.waived))
  }
  if(name==='leave')intro='<div class="hint">可用调休 '+hours(state.balance.comp)+'　·　冻结 '+hours(state.balance.frozen)+'　·　年假 '+hours(state.balance.annual)+'</div>'
  if(name==='attendance')intro='<div class="hint">本月可补签 '+state.balance.quota+' 次。加班时长由 17:30 至实际签退时间计算。</div>'
  if(name==='checkin')intro='<div class="hint">以服务器确认时刻为准。'+(state.mapReady?'位置将由高德解析。':'使用浏览器位置，支持手动补充地址。')+'</div>'
  if(name==='init')intro='<p class="hint">立项确认后交给老板审批。客户项目由归属销售跟进签约，内部项目通过后直接排期。</p>'
  if(name==='policy')intro='<p class="intro">先预览前 10 个分块。确认发布时归档同名旧版。</p>'
  if(name==='warehouse')intro='<p class="intro">领用须经仓管确认，设备转交由接收人确认。</p>'
  popup(titles[name],intro+'<form id="entry"><div class="fields">'+formFields.map(f=>fieldHTML(f,d)).join('')+'</div><div id="scanner"></div><div class="warning" role="alert"></div><div class="footer">'+btn('取消','close')+'<button class="primary" type="submit">'+(name==='policy'?'预览分块':'核对信息')+ico('arrow-right',15)+'</button></div></form>')
  if(editChat)$('#entry').dataset.editChat='1'
  conditional()
  if(name==='init'&&d.customer_name)matchCustomer(d.customer_id)
}
function conditional(){
  const f=$('#entry');if(!f)return
  for(const v of formFields.filter(v=>v.cond)){
    const field=f.elements[v.cond]
    const selected=v.k==='project_id'&&dialogName==='warehouse'&&field.value==='归库'&&f.elements.track.value==='耗材'?'余料归库':field.value
    const show=!field.disabled&&v.match.includes(selected)
    const area=$('[data-k="'+v.k+'"]')
    area.hidden=!show
    for(const child of area.querySelectorAll('input,select,textarea,button'))child.disabled=!show
  }
}
let customerLookup=0
async function matchCustomer(id){
  const f=$('#entry'),needle=f.elements.customer_name.value.trim(),list=$('#matches')
  const token=++customerLookup
  const current=()=>token===customerLookup&&$('#entry')===f&&list===$('#matches')
  if(id&&list.querySelector('[data-do=choose]')){
    f.elements.customer_id.value=id
    for(const b of list.querySelectorAll('[data-do=choose]')){
      b.classList.toggle('chosen',b.dataset.id===id)
      b.setAttribute('aria-pressed',String(b.dataset.id===id))
    }
    return
  }
  f.elements.customer_id.value=''
  list.textContent=needle?'正在匹配客户…':'请输入客户姓名、公司或编号'
  if(!needle)return
  try{
    const {matches}=await api('/api/project/customers?query='+encodeURIComponent(needle))
    if(!current())return
    if(!matches.length){
      list.innerHTML='没有匹配的客户。'+(ability('customer')?action('customer','先建档',{name:needle},'link'):'请核对名称或联系销售建档。')
      return
    }
    const selected=matches.find(c=>c.id===id)?.id||(matches.length===1?matches[0].id:'')
    f.elements.customer_id.value=selected
    list.innerHTML=matches.map(c=>btn(secondary(c.name+' · '+c.company,[c.id,c.phone,'销售 '+c.owner].filter(Boolean).join(' · ')),
      'choose','aria-pressed="'+(c.id===selected)+'" data-id="'+e(c.id)+'"','pick '+(c.id===selected?'chosen':''))).join('')
    icons()
  }catch(err){if(current())list.textContent=err.message}
}
function formValues(){
  if(dialogName==='subscription')return subscriptionValues($('#entry'))
  if(dialogName.startsWith('task'))return taskValues($('#entry'),dialogName,formData)
  const f=$('#entry'),fd=new FormData(f),d=Object.fromEntries([...fd].filter(([,v])=>v!==''))
  if(fd.has('members'))d.members=fd.getAll('members')
  if(dialogName==='organization'&&['入职','调岗'].includes(d.operation)){
    d.roles=fd.getAll('roles')
    if(!d.roles.length)throw Error('请至少选择一个岗位。')
  }
  delete d.track
  return d
}
async function preview(ev){
  ev.preventDefault()
  if(busy)return
  busy=true
  const f=ev.target
  try{
    formData=formValues()
    if(dialogName==='init'&&formData.project_type==='客户项目'&&!formData.customer_id)throw Error('请先按公司和归属销售选择客户。')
    if(dialogName==='checkin'&&!formData.lat)throw Error('请先获取定位。')
    const fromChat=page==='chat'&&(f.dataset.editChat==='1'||!['review','payout','correct','taskUpdate','taskVerify','subscription'].includes(dialogName))
    const card=await api(state.routes[dialogName],fromChat?{...formData,conversation_id:conversation||undefined,new_turn:!conversation}:formData)
    if(fromChat&&card.conversation_id){
      dialog.close();await syncThread(card.conversation_id);render();return
    }
    if(!dialog.open||f!==$('#entry'))return
    if(!card.confirm_card_id)throw Error(card.reply_to_user)
    cardMap.set(card.confirm_card_id,{id:card.request_id,name:dialogName,data:formData})
    popup('确认办理',reviewHTML(card))
  }catch(err){alertInline(err)}
  finally{busy=false}
}
async function submitCard(button,token){
  const c=cardMap.get(token)
  if(!c||busy)return
  busy=true;button.disabled=true
  const where=button.closest('.confirm')
  try{
    const r=await api('/api/confirm',{request_id:c.id,confirm_card_id:token})
    cardMap.delete(token)
    if(dialog.open)dialog.close()
    const msg=r.title+' · '+(r.status||'已登记')
    if(c.chat)draftText=$('#chat textarea')?.value||''
    await refresh()
    if(r.activation)popup('入职登记结果','<p class="intro">'+e(msg)+'</p><div class="hint">'+e(r.activation)+'</div>')
    else toast(msg)
  }catch(err){alertInline(err,where);button.disabled=false}
  finally{busy=false}
}

async function position(){
  if(!navigator.geolocation)throw Error('当前页面无法定位。请使用支持定位的浏览器，并通过本机地址或 HTTPS 打开。')
  let gps
  for(let n=0;n<2&&!gps;n++)try{
    gps=await new Promise((ok,fail)=>navigator.geolocation.getCurrentPosition(ok,fail,{enableHighAccuracy:true,maximumAge:0,timeout:6000}))
  }catch(err){
    if(err.code===1)throw Error('定位权限未开启。请在地址栏的网站设置中允许访问位置，并在系统定位服务里允许此浏览器，然后重新定位。')
  }
  if(!gps)throw Error('未取得当前位置，请检查网络和系统定位服务后重新定位。')
  return {lat:gps.coords.latitude,lng:gps.coords.longitude}
}
async function locate(button){
  const f=$('#entry')
  f.elements.lat.value=f.elements.lng.value=f.elements.address.value=''
  button.disabled=true;button.textContent='定位中…'
  try{
    const {lat,lng}=await position()
    f.elements.lat.value=lat;f.elements.lng.value=lng
    f.elements.address.value=lat.toFixed(5)+', '+lng.toFixed(5)
    const r=await api('/api/location',{lat,lng})
    f.elements.address.value=r.address;button.textContent='已定位 · 重新获取'
    f.querySelector('.warning').innerHTML=''
  }catch(err){button.textContent='重新定位';alertInline(err)}
  finally{button.disabled=false}
}
async function chatLocate(button,index){
  const x=chat[index]?.data,id=conversation,uid=state.me.id
  if(busy||index!==chat.length-1||x?.form!=='checkin'||!x.fields?.kind||x.card)return
  const panel=button.closest('.punch-prompt')
  const active=()=>page==='chat'&&conversation===id&&state.me.id===uid&&chat.at(-1)?.data===x&&button.isConnected
  const manual=panel.querySelector('[data-name=checkin]')
  panel.querySelector('.warning').replaceChildren()
  manual.disabled=true
  busy=true;button.disabled=true;button.textContent='定位中…'
  try{
    const {lat,lng}=await position()
    if(!active())return
    button.textContent='正在获取地址…'
    const {address}=await api('/api/location',{lat,lng})
    if(!active())return
    button.textContent='正在核对班次…'
    const result=await api('/api/attendance/checkin',{...x.fields,lat,lng,address,conversation_id:id||undefined,new_turn:!id})
    if(!active())return
    draftText=$('#chat textarea')?.value||''
    await syncThread(result.conversation_id)
    render()
  }catch(err){
    if(active())alertInline(err,panel)
  }finally{
    busy=false;button.disabled=false;manual.disabled=false
    button.textContent='重新定位并核对'+x.fields.kind
  }
}
async function upload(input){
  const file=input.files[0],f=$('#entry'),info=$('#extracted')
  if(!file||!f)return
  const kind=input.dataset.kind
  // Never carry an old invoice number or an earlier contract amount onto a different original.
  if(f.elements.attachment.value){
    const reset={invoice:['invoice_no','invoice_code','invoice_title','tax_id','amount','date','type'],contract:['amount','days','tail_percent','first_due'],accept:['date'],photo:['description'],policy:['title','version','effective','content'],customer:['name','phone','company_name','address']}
    for(const k of reset[kind]||[])if(f.elements[k])f.elements[k].value=''
  }
  f.elements.attachment.value=''
  input.disabled=true
  f.querySelector('[type=submit]').disabled=true
  const cloud=f.querySelector('#cloud')?.checked
  if(cloud)f.querySelector('#cloud').checked=false
  info.textContent=state.hostedPreview?'正在处理演示文件…':cloud?'正在核对本机和云端结果…':'本机正在识别，请稍候…'
  try{
    const r=await api('/api/upload?kind='+kind+'&name='+encodeURIComponent(file.name)+(cloud?'&cloud=1':''),file)
    if(!input.isConnected)return
    f.elements.attachment.value=r.attachment.id
    for(const [k,v] of Object.entries(r.fields||{})){
      const el=f.elements[k]
      if(el&&v!=null)el.value=v
    }
    if(kind==='policy'&&!f.elements.title.value)f.elements.title.value=file.name.replace(/\.[^.]+$/,'')
    info.innerHTML=viewFile(r.attachment)+'<p>'+e(r.source)+' · 请逐项核对并修正下方字段</p>'+r.warnings.map(error).join('')+(r.raw?'<details><summary>查看文字</summary><pre>'+e(r.raw)+'</pre></details>':'')
    conditional();icons()
  }catch(err){info.innerHTML=error(err.message);input.value=''}
  finally{input.disabled=false;f.querySelector('[type=submit]').disabled=false}
}
async function scan(k){
  const target=$('#entry').elements[k]
  scanner?.stop()
  $('#scanner').innerHTML='<video autoplay muted playsinline></video>'
  if(!window.ZXingBrowser)await new Promise((resolve,reject)=>{
    const s=document.createElement('script');s.src='/scan.js';s.onload=resolve;s.onerror=reject;document.head.append(s)
  })
  const decoder=new ZXingBrowser.BrowserMultiFormatReader()
  try{
    scanner=await decoder.decodeFromVideoDevice(undefined,$('#scanner video'),(code,err,controls)=>{
      if(code){target.value=code.getText();controls.stop();if($('#scanner'))$('#scanner').innerHTML=''}
    })
    if(!dialog.open)scanner.stop()
  }catch{alertInline('无法启动相机，请授权相机或手动填写编码。')}
}
function inlineUpdates(data){
  const notes=(data?.bulletins||[]).map(m=>'<div class="confirm"><h3>'+e(m.title)+'</h3><p>'+e(m.body)+'</p>'+(m.rows?attendanceTable(m.rows):m.moneyRows?table(['类型','项目','金额'],m.moneyRows.map(v=>[e(v.type),e(pname(v.project_id)),cash(v.amount)])):'')+'</div>')
  const jobs=(data?.jobs||[]).map(id=>state.requests.find(r=>r.id===id)).filter(Boolean).map(r=>
    '<div class="confirm">'+brief(r)+(r.canReview?'<div class="actions segment">'+action('review',r.kind==='设备转交'?'确认接收':'同意',{apply_id:r.id,decision:'同意'},'primary')+action('review','驳回',{apply_id:r.id,decision:'驳回'})+'</div>':'')+'</div>')
  return notes.concat(jobs).join('')
}
async function leaveTemporary(){
  if(temporary&&conversation)await api('/api/temporary/end',{id:conversation})
  if(temporary)resetThread()
}
function resetThread(){
  temporary=false;conversation='';draftText='';invoiceFiles=[];chatFile=null;chat=[];cardMap.clear()
  pageRef=resumeDraft=stepPlan=undefined;detached=false
  sessionStorage.removeItem(storageKey('yf-current-chat'))
}
async function syncThread(id){
  const [{rows,resume,plan,temporary:transient},{chats}]=await Promise.all([api('/api/conversation?id='+encodeURIComponent(id)),api('/api/conversations')])
  if(conversation&&id!==conversation){pageRef=undefined;detached=false}
  resumeDraft=resume;stepPlan=plan
  if(id!==conversation){invoiceFiles=[];chatFile=null}
  conversation=id;temporary=!!transient
  if(temporary)sessionStorage.removeItem(storageKey('yf-current-chat'))
  else sessionStorage.setItem(storageKey('yf-current-chat'),id)
  state.chats=chats;chat=rows;cardMap.clear()
  for(const {data:x} of chat){
    if(x?.card)cardMap.set(x.card.confirm_card_id,{id:x.card.request_id,chat:true,name:x.form,data:x.fields})
  }
}
function handoff(oa){
  if(!(state.isDemo||state.travelUser)||!oa?.command)return
  popup('差旅草稿','<p class="intro">核对行程后，可在本工作台绑定的个人身份下继续。提交或撤回仍需单次授权。</p>'+
    '<textarea id="oa-command" rows="5" readonly>'+e(oa.command)+'</textarea><div class="actions segment">'+
    btn(ico('copy')+'复制内容','copyOA')+(state.travelUser===state.me.id?btn('在本对话继续','fill','data-text="'+e(oa.command)+'"','primary'):'')+'</div>')
}
async function invoiceFolder(){
  const {files}=await api('/api/travel/archive')
  popup('个人发票夹','<p class="intro">可选取本次登录已识别的票据和个人票夹中的原件。新票据仅在当前登录中暂存。</p>'+
    files.map(f=>'<label class="line"><input type="checkbox" class="stored-invoice" value="'+e(f.id)+'" data-staged="'+!!f.staged+'">'+e(f.name)+(f.staged?' · 已识别':'')+'</label>').join('')+
    '<div class="actions segment">'+btn('上传差旅票据','claimFiles')+(files.length?btn('用选中票据核对报销','useInvoices','','primary'):'')+'</div>')
}
function toolMenu(){
  const groups=state.capabilities.map(group=>{
    const items=group.items.map(({name,label,write,form,example,defaults})=>{
      return '<div class="tool-row" data-tool="'+e(name)+'">'+
        btn('<span><strong>'+e(label)+'</strong><small>'+e(example)+'</small></span>','fill','data-text="'+e(example)+'"','tool-example')+
        (form?action(name,'填表',defaults,'link'):'<small>'+(write?'办理':'查询')+'</small>')+'</div>'
    }).join('')
    return '<section class="tool-group"><div class="line spread"><h3>'+ico(pages[group.page][0],17)+e(group.title)+'</h3>'+
      go('打开栏目',group.page,'link')+'</div><div class="tool-grid">'+items+'</div></section>'
  })
  if(state.isDemo||state.travelUser){
    const oa=['我要申请出差',...(state.travelUser?['我的出差单','核实上次出差申请','我要办理差旅报销','我的差旅报销单']:[]),
      ...(state.travelUser===state.me.id?['打开差旅发票夹','上季度差旅费用分析并生成 PPT']:[])]
    groups.push('<section class="tool-group"><h3>个人差旅 OA · 单独授权</h3><div class="actions segment">'+
      oa.map(t=>btn(e(t),'fill','data-text="'+e(t)+'"','tool-row')).join('')+'</div></section>')
  }
  popup('办公工具','<div class="tool-search"><input id="tool-search" type="search" aria-label="搜索办公工具" placeholder="搜索栏目或事项，如立项、打卡、报销">'+
    '<small>按当前身份显示。点击示例可修改后发送，办理前需核对确认卡。</small></div>'+groups.join('')+
    '<p id="tool-empty" class="empty" hidden>没有匹配的可用工具，试试其他关键词。</p>','large')
  const input=$('#tool-search')
  input.oninput=()=>{
    const term=input.value.trim().toLowerCase()
    for(const section of $$('.tool-group')){
      const all=section.querySelector('h3').textContent.toLowerCase().includes(term)
      for(const row of section.querySelectorAll('.tool-row'))row.hidden=!all&&!row.textContent.toLowerCase().includes(term)
      section.hidden=!section.querySelector('.tool-row:not([hidden])')
    }
    $('#tool-empty').hidden=!!dialog.querySelector('.tool-group:not([hidden])')
  }
  if(!matchMedia('(pointer: coarse)').matches)input.focus()
}
function greeting(){
  const h=Number(state.now.slice(11,13)),salute=h<6?'你好':h<12?'上午好':h<14?'中午好':h<18?'下午好':'晚上好'
  const sail='<svg class="sail" viewBox="0 0 188 81" fill="none" aria-hidden="true">'+
    '<circle cx="114" cy="38" r="25" fill="#ffdd99"/><path d="M24 59q13-21 32-8t30 8m12 0q18-29 40-12l21 12" fill="#d9eee7"/>'+
    '<path d="M91 5 60 55h31z" fill="#13937b"/><path d="M91 5Q72 43 91 55H76Z" fill="#086751"/><path d="M96 17v38h27z" fill="#59c2a5"/>'+
    '<path d="M54 59h77l-10 9H66z" fill="#134847"/><path d="M10 61h36m95 0h36M39 68h15m79 0h11m-72 6h38m5 0h8" stroke="#88cabb" stroke-width="2" stroke-linecap="round"/>'+
    '<path d="M48 22q5-1 8 4 1-4 7-5m-31 9q4 0 6 3 3-4 6-3" stroke="#509b8d" stroke-width="1.7" stroke-linecap="round"/></svg>'
  return '<div class="greeting">'+sail+'<h1>'+salute+'，'+e(state.me.name)+'</h1><p>我是 LZX，今天想先处理哪件事？</p></div>'
}
function startTasks(){
  if(pageRef){
    const examples={
      project:['这个项目谁负责？','这个项目能结项吗？',...(manager()||has('SALES')?['这个项目还有多少钱没收回来？']:['这个项目有哪些在途设备？'])],
      customer:['这个客户的跟进记录','这个客户有哪些项目？','给这个客户新建一个项目'],
      request:['这张单谁审批？','这张单的审批历史'],
      asset:['这台设备在谁手里？'],stock:['这个耗材库存有多少？'],
      bill:['这笔款还差多少？','查看这笔款的开票状态']
    }
    const group=state.capabilities.find(x=>x.page===pageRef.page)
    const queries=examples[pageRef.type]||['这里能做什么？',...group.items.slice(0,3).map(x=>x.example)]
    return '<div class="context-examples">'+queries.map(t=>btn(e(t),'fill','data-text="'+e(t)+'"')).join('')+'</div>'
  }
  const project=state.projects.find(x=>x.id==='P002')||state.projects[0]
  const name=project?.name.split(' · ')[0]
  const tasks=[
    ['sun','今日简报','查看待办和考勤','帮我整理今日简报'],
    ...(project&&has('BOSS','HR_FIN','PM','SALES')?[['chart-no-axes-combined','项目诊断','检查结项条件',name+'为什么还没结项？']]:[['package-search','设备查询','查看我名下的设备','我的设备']]),
    manager()?['users','员工考勤','查看全员签到情况','查一下员工的签到情况']:['calendar-days','假期余额','查年假、调休和补签','我还剩多少调休和年假？'],
    ...((state.isDemo&&!state.hostedPreview||state.travelUser)?[['plane','出差申请','说行程，自动核预算','我要申请出差']]:[['receipt-text','费用报销','准备票据和明细','我要申请报销']])]
  if(state.travelUser)tasks.push(['receipt-text','差旅报销','发票据，自动列明细','我要办理差旅报销'],['files','差旅单据','查原单和审批进度','我的差旅单据'])
  return '<div class="start-grid'+(state.travelUser?' with-travel':'')+'">'+tasks.map(([icon,title,sub,q])=>btn('<span class="mini">'+ico(icon,19)+'</span><span>'+secondary(title,sub)+'</span>',['plane','receipt-text','files'].includes(icon)&&state.travelUser?'fill':'ask','data-text="'+e(q)+'" title="'+e(q)+'"','starter')).join('')+'</div>'
}
function clearProvider(){
  if(state?.hostedPreview)return
  provider=''
  sessionStorage.removeItem(storageKey('yf-chat-provider'))
}
function applyModelSettings({aiReady,defaultProvider,modelOptions},action,id){
  Object.assign(state,{aiReady,defaultProvider,modelOptions})
  if(action==='save')provider=id
  else if(provider===id)provider='local'
  sessionStorage.setItem(storageKey('yf-chat-provider'),provider)
  render()
  toast(action==='save'?'密钥已保存，已切换到 '+modelOptions.find(([key])=>key===id)[1]+'。':state.hostedPreview?'已移除当前标签页的密钥。':'已移除本机保存的密钥。')
}
function modelHint(){
  if(state.hostedPreview)return (provider==='local'?'本地模式 · 点击「API 设置」可使用自己的密钥':'使用你的 '+(provider==='deepseek'?'DeepSeek':'AIHubMix')+' 密钥 · 仅当前标签页保存')+' · 演示数据临时保存，请勿填写真实业务资料。'
  if(state.personalModels&&!state.aiReady)return '当前使用本地模式。可在「API 设置」配置自己的模型，密钥仅供本账号使用。'
  if(state.canManageModels&&!state.aiReady)return '当前使用本地模式。点击「API 设置」可连接 DeepSeek 或 AIHubMix。'
  if(state.isDemo&&!state.aiReady&&!has('BOSS'))return '当前使用本地模式。可用老板演示身份在聊天框的「API 设置」中配置模型。'
  const source=provider==='deepseek'?'DeepSeek 官方直连':provider==='aihubmix'?'通过 AIHubMix 调用 DeepSeek':'本地处理'
  return source+(provider!=='local'?' · 使用脱敏历史和授权工具摘要':'')+' · '+(state.isDemo?'演示账本仅写入本机，真实差旅另行授权':'按账号权限办理，提交前请核对确认卡')
}
const fileKinds={
  invoice:['费用发票','提交费用报销','expense'],photo:['现场照片','添加现场照片','checkin'],
  contract:['合同原件','提交项目合同','contract'],accept:['验收单','提交验收单','accept'],
  policy:['制度文档','发布制度','policy'],customer:['客户资料','新增客户','customer']
}
const uploads=()=>Object.keys(fileKinds).filter(k=>ability(fileKinds[k][2]))
function inClaim(){
  const trip=chat.at(-1)?.data?.trip
  return state.me.id===state.travelUser&&(invoiceFiles.length||trip?.kind==='claim'&&!trip.archived)
}
function defaultKind(file){
  const current=resumeDraft?.action||chat.at(-1)?.data?.form
  const kind={expense:'invoice',leave:'photo',progress:'photo',warehouse:'photo',checkin:'photo'}[current]||current
  if(uploads().includes(kind))return kind
  const hint=draftText+' '+file.name
  for(const [k,re] of Object.entries({invoice:/发票|报销/,contract:/合同|签约/,accept:/验收/,customer:/客户资料|建档/,policy:/制度|政策/,photo:/现场|照片|打卡|故障|报修/})){
    if(re.test(hint)&&uploads().includes(k))return k
  }
  if(/\.(docx|md|txt|xlsx|csv)$/i.test(file.name)){
    if(ability('policy'))return 'policy'
    if(ability('accept'))return 'accept'
    if(ability('contract'))return /\.docx$/i.test(file.name)?'contract':'customer'
  }
  return 'invoice'
}
function contextStrip(){
  const current=chat.at(-1)?.data
  const chips=[]
  if(pageRef)chips.push(btn(ico('link-2',15)+'<span>'+e(pageRef.label)+'</span>'+ico('x',14),'detachContext','title="取消关联" aria-label="取消关联 '+e(pageRef.label)+'"','bound'))
  if(stepPlan){
    const {step,ready}=stepPlan
    const labels=stepPlan.actions.map((a,i)=>titles[a]||stepPlan.labels[i])
    const text='第 '+step+'/'+labels.length+' 步 · '+labels[step-1]
    chips.push(ready?btn(ico('arrow-right',14)+'继续下一步 · '+e(text),'nextStep','','next-step'):
      '<small title="'+e(labels.join(' → '))+'">'+e(text)+(step<labels.length?' → '+e(labels.slice(step).join(' → ')):'')+' · 逐项确认</small>')
  }
  if(resumeDraft&&!current?.form&&!chat.at(-1)?.thinking){
    const label=(resumeDraft.hasCard?'返回核对':'继续办理')+' · '+(titles[resumeDraft.action]||resumeDraft.label)
    chips.push(btn(ico('corner-up-left',15)+e(label),'resumeDraft'))
  }
  return chips.length?'<div class="context-strip">'+chips.join('')+'</div>':''
}
function composer(){
  const thinking=chat.at(-1)?.thinking
  const placeholder=pageRef?'围绕'+e(pageRef.label)+'提问或办理业务':!chat.length?'说说你想做什么，比如“查一下我的待办”':chat.at(-1)?.data?.card?'说出要修改的内容，或输入“取消”':'继续追问，或交代一件新任务'
  const settings=state.canManageModels?btn(ico('key-round',16)+'<span>API 设置</span>','modelSettings','title="API 设置" aria-label="API 设置" '+(thinking?'disabled':''),'api-settings'):''
  const modes=state.aiReady?'<select aria-label="选择处理方式" id="ai" title="选择模型提供商或本地模式">'+opt(state.modelOptions,provider,'')+'</select>':'<small>本地模式</small>'
  const chips=invoiceFiles.length?'<div class="claim-chips">'+invoiceFiles.map((f,i)=>btn(ico('file-text',14)+'<span>'+e(f.name)+'</span>'+ico('x',13),'unattach','data-index="'+i+'" title="移除 '+e(f.name)+'"')).join('')+'</div>':''
  const fileChip=chatFile?'<div class="claim-chips choices"><select aria-label="附件用途" id="chat-kind">'+
    opt(uploads().map(k=>[k,fileKinds[k][0]]),chatFile.kind,'')+'</select>'+
    btn(ico('paperclip',14)+'<span>'+e(chatFile.file.name)+'</span>'+ico('x',13),'removeFile','title="移除附件"')+'</div>':''
  return '<form id="chat">'+(temporary?'<div class="temporary-chat">'+ico('message-circle-dashed',15)+'临时对话 · 不使用个人偏好，不保存至最近对话'+btn('退出','newChat','','link')+'</div>':'')+contextStrip()+chips+fileChip+'<input type="file" id="chat-file" aria-label="中台附件" accept=".pdf,.png,.jpg,.jpeg,.docx,.txt,.md,.xlsx,.csv" hidden>'+
    (state.travelUser?'<input type="file" id="claim-files" aria-label="选择差旅票据" multiple accept=".pdf,.png,.jpg,.jpeg,.csv,.xlsx" hidden>':'')+'<textarea name="message" aria-label="发送需求" maxlength="4000" rows="2" placeholder="'+placeholder+'">'+e(draftText)+'</textarea>'+
    '<div class="line spread"><div class="actions">'+btn(ico('circle-plus',17)+'<span>工具</span>','agentTools','title="办公工具" aria-label="办公工具"')+
    btn(ico('paperclip',17)+'<span>附件</span>','invoiceMenu','title="上传附件" aria-label="上传附件"')+
    btn(ico('mic',17),'mic','title="语音输入" aria-label="语音输入"')+'</div>'+
    '<div class="line choices">'+settings+modes+(activeOperation&&thinking?btn('停止','stopAgent','aria-label="停止处理"','primary'):'<button class="primary send" type="submit" aria-label="发送" title="发送（Enter）" '+(thinking?'disabled':'')+'>'+ico(thinking?'loader-circle':'arrow-up',21)+'</button>')+'</div></div></form>'+
    '<p class="agent-hint">'+e(modelHint())+'</p>'
}
function activity(x){
  if(!x?.trace?.length)return ''
  const label=x.provider==='aihubmix'?'AIHubMix · DeepSeek':'DeepSeek API'
  const source=x.trip?(x.mode==='model'?label+' · 差旅办理':'差旅办理'):x.action==='staff'?'考勤台账':x.mode==='model'?(x.engine==='harness'?'Harness · '+label:label):x.mode==='fallback'?label+' 已转本地处理':'本地处理'
  return '<details class="trace"><summary>'+e(source)+' · '+e(x.trace.length)+' 个步骤</summary>'+
    x.trace.map(r=>'<div>'+ico(r.status==='已完成'?'circle-check':'circle-dot',14)+e(r.label)+'<small>'+e(r.status)+'</small></div>').join('')+'</details>'
}
function closureCard(x,latest){
  const {checks,project_id:id}=x.diagnosis
  const summary=x.diagnosis.summary||x.reply_to_user.split('\n')[0]
  const lines=checks.map(c=>{
    const jump=latest&&c.query&&c.state!=='通过'?btn('查看'+e(c.label)+ico('chevron-right',14),'ask',
      'data-text="'+e(c.query.replace('这个项目',id+'项目'))+'"','link'):''
    return '<div class="check-row">'+tag(c.state,c.state==='待处理'?'red':c.state==='待核实'?'amber':'')+
      '<div><b>'+e(c.label)+'</b><p>'+e(c.detail)+'</p>'+(c.next?'<small>'+e(c.owner)+' · '+e(c.next)+'</small>':'')+jump+'</div></div>'
  }).join('')
  const warnings=(x.diagnosis.alerts||[]).map(a=>'<p>'+tag(e(a.kind),'amber')+' '+e(a.detail)+'</p>').join('')
  return '<section class="closure-card"><strong>'+e(summary)+'</strong>'+warnings+lines+
    '<small>按项目整体核对，仅展示当前身份可见的明细。</small></section>'
}
function bubble(m,i){
  const x=m.data
  const latest=i===chat.length-1
  const locationPrompt=latest&&x?.form==='checkin'&&!x.card&&x.fields?.kind&&x.missing_slots?.includes('lat')&&!x.choices?.length
  const choose=x?.choices||x?.matches
  const pickCustomer=x?.matches&&!x?.choices&&!x?.missing_slots?.includes('customer_id')
  const choices=choose?.map(c=>btn('<span>'+secondary(c.name,[c.company,c.phone,c.address,c.owner].filter(Boolean).join(' · '))+'</span>'+ico('chevron-right'),pickCustomer?'customer':'agentPick','data-id="'+e(c.id)+'" data-index="'+i+'"','pick')).join('')||''
  const rows=(x?.items||[]).map(r=>{
    const body='<span>'+secondary(r.name,r.text)+'</span>'
    const itemAction=Object.hasOwn(r,'itemAction')?r.itemAction:x.itemAction
    return itemAction&&r.id?btn(body+ico('chevron-right'),itemAction,'data-id="'+e(r.id)+'"','pick'):'<div class="query-row">'+body+'</div>'
  }).join('')
  let tools=''
  if(x?.newCustomer)tools=action('customer','先建档',{name:x.fields.customer_name,phone:x.fields.phone})
  else if(locationPrompt){
    const title=x.punch?.title||x.fields.kind
    const date=x.punch?.date||''
    return '<div class="bubbleline"><div class="mini">'+ico('sailboat',19)+'</div><div class="bubblebody">'+activity(x)+
      '<section class="punch-prompt"><div class="line spread"><strong>'+ico('map-pin')+e(title)+'</strong><small>'+e(date)+'</small></div>'+
      '<div class="utter">'+e(m.message)+'</div><div class="warning" role="alert"></div><div class="actions">'+
      btn(ico('locate-fixed',16)+'获取定位并核对'+e(x.fields.kind),'chatLocate','data-index="'+i+'"','primary')+
      action('checkin','打开定位打卡',x.fields,'plain')+'</div></section></div></div>'
  }
  else if(x?.form&&!x.card&&x.form!=='checkin'){
    const taskAction=['taskUpdate','taskVerify'].includes(x.form)
    const t=taskAction&&state.assignments.find(t=>t.id===x.fields?.task_id)
    if(taskAction&&!t?.actions.includes(x.fields?.operation))
      tools=t?btn('查看任务详情','assignment','data-id="'+e(t.id)+'"','link'):go('查看协作任务','assignments')
    else tools=action(x.form,'打开'+titles[x.form],x.fields||{})
  }
  else if(x?.fields?.project_id&&['paymentStatus','projectInfo','flow','risks'].includes(x.action)){
    const id=x.fields.project_id
    tools=btn(ico('folder-open',15)+'项目详情','project','data-id="'+e(id)+'"','link')
    if(i===chat.length-1){
      const q=x.action==='risks'&&manager()?'查看收支明细':x.action==='risks'?'查看项目进度':'检查结项条件'
      tools+=btn(ico('corner-down-right',15)+q,'ask','data-text="'+e((proj(id)?.name||id)+'，'+q)+'"','link')
    }
  }else if(x?.link)tools=go('查看'+pages[x.link][1],x.link)
  tools+=planActions(x,latest)
  if(x?.intent==='capabilities')tools+=x.suggestions?.length?'<div class="actions segment">'+x.suggestions.map(t=>btn(e(t),'fill','data-text="'+e(t)+'"')).join('')+'</div>':btn(ico('layout-grid')+'查看可用工具','agentTools')
  if(x?.download?.kind==='report')tools+=btn(ico('download')+'下载 '+e(x.download.format.toUpperCase()),'report','data-index="'+i+'"','primary')
  else if(x?.download)tools=btn(ico('download')+'下载 Excel','export','data-kind="'+e(x.download.kind)+'" data-index="'+i+'"','primary')
  if(x?.reminders?.length)tools+=x.reminders.map((r,n)=>'<div class="message-draft"><strong>'+e(r.title)+'</strong><p>'+e(r.text)+'</p>'+
    (r.sent?tag('已发送给'+e(r.recipient)):btn(ico('send',14)+'核对发送给'+e(r.recipient),'prepareReminder','data-index="'+i+'" data-key="'+n+'"'))+'</div>').join('')
  if(x?.suggestedReport)tools+=btn(ico('presentation',15)+'生成汇报','ask','data-text="'+e(x.suggestedReport)+'"')
  if(x?.tasks?.length)tools+=taskRows(x.tasks)
  if(x?.settings&&state.reminderSettings[x.settings])tools+=btn('调整提醒','alertSettings','data-key="'+e(x.settings)+'"')
  if(x?.agenda?.length)tools='<section class="agenda-list">'+agendaRows(x.agenda,state.agenda)+'</section>'+tools
  if(x?.preference)tools+=btn(ico('sliders-horizontal',15)+'核对个人偏好','memory','data-index="'+i+'"','primary')
  if(x?.retryable&&latest)tools+=btn(ico('rotate-ccw',15)+'重新核对','resumeTask','data-id="'+e(conversation)+'"')
  if(x?.invoiceFolder)tools=btn('打开个人发票夹','invoiceFolder','','primary')
  if(x?.quarterly)tools='<a class="btn primary" href="/api/travel/file?id='+encodeURIComponent(x.quarterly)+'" download>下载季度汇报 PPT</a>'
  if(x?.oa)tools=btn(ico('file-text')+'查看差旅草稿','handoff','data-index="'+i+'"','primary')
  return '<div class="bubbleline '+(m.user?'right':'')+'">'+(!m.user?'<div class="mini">'+ico('sailboat',19)+'</div>':'')+
    '<div class="bubblebody">'+activity(x)+'<div class="utter">'+(x?.goalPlan?goalCard(x.goalPlan,latest,state):x?.diagnosis?.checks?.length?closureCard(x,latest):e(x?.agenda?.length?m.message.split('\n')[0]:m.message))+'</div>'+basisCard(x)+verification(x?.execution)+(x?.notice?error(x.notice):'')+choices+rows+(x?.staff?staffList(x.staff):'')+(x?.trip&&(state.isDemo||x.trip.phase!=='switch')?tripCard(x.trip,i===chat.length-1&&!x.trip.archived,i,state.travelOrigin):'')+inlineUpdates(x)+
    (x?.customer?line('客户',e([x.customer.name,x.customer.company,x.customer.phone].filter(Boolean).join(' · '))):'')+
    (x?.oa?.lines?'<pre class="trip-lines">'+e(x.oa.lines.join('\n'))+'</pre>':'')+
    (x?.card?reviewHTML(x.card,true):'')+(tools&&(!x?.card||x.download||x.oa)?'<div class="segment">'+tools+'</div>':'')+'</div></div>'
}
function assistant(){
  if(!chat.length)return '<section class="chatbox start-screen"><div class="start-body">'+greeting()+composer()+(pageRef||temporary?'':agendaStart(state))+startTasks()+'</div></section>'
  return '<section class="chatbox"><div class="thread" role="log" aria-label="对话">'+chat.map(bubble).join('')+'</div>'+composer()+'</section>'
}
function openGrant(){
  const t=chat.at(-1)?.data?.trip
  if(!t?.auth||t.auth.expires<=Date.now())return toast('授权已结束，请重新核对。')
  popup((t.auth.withdraw?'授权撤回':'授权提交')+(t.kind==='claim'?'差旅报销':'出差申请'),authorization(t))
}
async function decideTrip(id,decision){
  if(busy||chat.at(-1)?.data?.trip?.auth?.id!==id)return
  busy=true
  dialog.close()
  const cid=conversation
  chat.push({message:decision==='reject'?'正在取消…':'正在复核授权并回查 OA，请勿重复提交…',thinking:true})
  render()
  try{
    await api('/api/travel/decision',{id,decision,conversation_id:cid})
    await syncThread(cid)
  }catch(err){
    await syncThread(cid).catch(()=>{})
    toast(decision==='reject'?err.message:'未能显示回执，请先查询本人差旅单据，避免重复提交。')
  }finally{busy=false;render()}
}
let activeOperation
async function ask(q,choice,trip_turn,uploading=false,stored,resume_task,rebuild_report){
  if(busy)return
  if((invoiceFiles.length||chatFile)&&!uploading)return toast('请先发送或移除输入框里的附件。')
  const files=uploading?invoiceFiles:[]
  const upload=uploading&&chatFile
  if(upload&&!q)q=fileKinds[upload.kind][1]
  if(!q&&files.length)q='差旅报销'
  if(!q)return
  busy=true;draftText=''
  const input={message:q,choice,provider,trip_turn,invoices:stored,resume_task,rebuild_report,temporary,chat_revision:state.chats?.find(x=>x.id===conversation)?.revision,new_turn:!conversation,conversation_id:conversation||undefined}
  if(!conversation&&!pageRef&&!temporary&&/第.{1,5}(?:项|件|条|个)/.test(q)&&/让|交办|交给|提醒我|指派/.test(q))
    input.focus_ids=state.agenda.filter(v=>v.enabled&&!v.snoozed&&v.ready).slice(0,3).map(v=>v.id)
  if(pageRef){
    const {page,type,id}=pageRef
    input.page_context={page,type,id}
  }else if(detached)input.page_context=null
  const trip=!upload&&state.travelUser&&(/出差|差旅|报销|审批单|TR-|EX-/.test(q)||trip_turn||chat.at(-1)?.data?.trip)
  chat.push({user:true,message:q},{message:'正在核对…',thinking:true})
  const current=chat.at(-1)
  render()
  try{
    if(upload){
      current.message='正在核对并识别'+fileKinds[upload.kind][0]+'…'
      render()
      const {file,kind}=upload
      const result=await api('/api/upload?kind='+kind+'&name='+encodeURIComponent(file.name),file)
      input.attachment_id=result.attachment.id
    }
    if(files.length){
      input.invoices=[]
      for(const file of files){
        current.message='正在本机识别票据 '+(input.invoices.length+1)+' / '+files.length+'…'
        render()
        const r=await api('/api/travel/invoice?name='+encodeURIComponent(file.name),file)
        input.invoices.push(r.id)
      }
      current.message='正在核对本人行程、票据和制度…'
      render()
    }
    if(provider!=='local'&&!trip){input.operation_id=activeOperation=crypto.randomUUID();render()}
    const data=await api('/api/agent',input)
    activeOperation=undefined
    detached=false
    if(data.trip)pageRef=undefined
    if(files.length)invoiceFiles=[]
    if(upload)chatFile=null

    if(data.matches||data.newCustomer||data.card||data.jobs||data.itemAction||data.agenda||data.goalPlan||data.settings)state=await api('/api/state?month='+state.month)
    await syncThread(data.conversation_id)
    if(page==='chat'&&data.trip?.auth)openGrant()
  }catch(err){current.message=err.message;current.thinking=false
    if(files.length||upload||err.message.includes('其他窗口'))draftText=q
    if(err.message.includes('其他窗口')){toast(err.message);await refresh()}
  }
  finally{
    busy=false;activeOperation=undefined
    if(page==='chat'&&!$('#login')){
      render()
      if(!window.matchMedia('(pointer: coarse)').matches)$('#chat textarea')?.focus()
    }
  }
}
function mic(){
  const Speech=window.SpeechRecognition||window.webkitSpeechRecognition
  if(!Speech)return toast('该浏览器不支持语音输入，请使用系统听写。')
  if(speech){speech.stop();return}
  speech=new Speech()
  speech.lang='zh-CN';speech.onresult=ev=>{
    const input=$('#chat')?.elements.message
    if(input){input.value+=ev.results[0][0].transcript;draftText=input.value}
  }
  speech.onend=()=>{speech=null;toast('语音输入结束，请核对文字。')}
  speech.onerror=()=>toast('语音服务不可用，请检查权限或直接输入。')
  speech.start();toast('正在听写…')
}
document.addEventListener('submit',async ev=>{
  if(ev.target.id==='entry')return preview(ev)
  if(ev.target.id==='chat'){ev.preventDefault();return ask(ev.target.elements.message.value.trim(),undefined,undefined,true)}
  if(ev.target.id==='askKB'){
    ev.preventDefault()
    try{
      const data=await api('/api/kb/policy?query='+encodeURIComponent(ev.target.elements.query.value))
      if($('#answers'))$('#answers').innerHTML='<pre>'+e((data.notice||'')+data.reply)+'</pre>'
    }catch(err){toast(err.message)}
  }
})
document.addEventListener('keydown',ev=>{
  if(ev.target.closest('#chat')&&ev.key==='Enter'&&!ev.shiftKey&&!ev.isComposing&&ev.target.tagName==='TEXTAREA'){ev.preventDefault();ev.target.form.requestSubmit()}
})
function applyFilter(){
  const section=$('#filter')?.closest('section')
  if(!section)return
  for(const row of section.querySelectorAll('tbody tr'))row.hidden=!row.innerText.toLowerCase().includes(filter)&&!row.textContent.toLowerCase().includes(filter)
}
document.addEventListener('input',ev=>{
  if(ev.target.closest('#chat')&&ev.target.name==='message')draftText=ev.target.value
  if(ev.target.matches('[data-staff-search]')){
    const card=ev.target.closest('.staff-card')
    const q=ev.target.value.trim().toLowerCase()
    for(const row of card.querySelectorAll('[data-searchable]'))row.hidden=!row.dataset.searchable.includes(q)
    card.querySelector('.staff-none').hidden=!!card.querySelector('[data-searchable]:not([hidden])')
  }
  if(ev.target.id==='task-search'){filter=ev.target.value;searchTasks(filter)}
  if(ev.target.id==='filter'){
    filter=ev.target.value.trim().toLowerCase()
    applyFilter()
  }
  if(ev.target.name==='customer_name')matchCustomer()
})
document.addEventListener('change',async ev=>{
  const el=ev.target
  try{
    if(dialogName==='organization'&&el.closest('#entry')&&['operation','target_user_id'].includes(el.name)&&el.tagName==='SELECT'){
      const f=$('#entry'),op=f.elements.operation.value,uid=f.elements.target_user_id?.value
      const keep=op!=='入职'&&formData.operation!=='入职'&&uid&&state.users.some(v=>v.id===uid)
      return form('organization',{operation:op,...keep?{target_user_id:uid}:{}},f.dataset.editChat==='1')
    }
    if(el.name==='rule'&&el.closest('#entry')&&dialogName==='subscription')return form('subscription',{scope:formData.scope,rule:el.value,operation:'规则'},$('#entry').dataset.editChat==='1')
    if(el.id==='period'){chartDays=+el.value;render()}
    if(el.id==='month'&&el.value){month=el.value;await refresh()}
    if(el.id==='ai'){
      provider=el.value
      sessionStorage.setItem(storageKey('yf-chat-provider'),provider)
      $('.agent-hint').textContent=modelHint()
      toast(provider==='local'?'已切回本地处理。':provider==='deepseek'?'已切换到 DeepSeek 官方 API。':'已切换到 AIHubMix 的 DeepSeek 模型。')
    }
    if(el.id==='claim-files')return queueFiles(el.files,'claim')
    if(el.id==='chat-file')return queueFiles(el.files,el.dataset.kind)
    if(el.id==='chat-kind'&&chatFile&&!busy)chatFile.kind=el.value
    if(el.id==='source')return upload(el)
    if(el.closest('[data-task-edit]'))updateTaskFields($('#entry'))
    if(el.closest('#entry'))conditional()
  }catch(err){toast(err.message)}
})
dialog.addEventListener('close',()=>{scanner?.stop();scanner=null})
document.addEventListener('click',async ev=>{
  const file=ev.target.closest('a[href^="/api/file?"],a[href^="/api/travel/file?"]')
  if(file&&loginMode){
    ev.preventDefault()
    try{await openAttachment(file,api)}catch(err){toast(err.message)}
    return
  }
  const b=ev.target.closest('[data-do]')
  if(!b)return
  const {do:op,id,name,fields,kind,token,key,index}=b.dataset
  if(op!=='menu')root.classList.remove('menu')
  try{
    if(op==='orgInspect'&&!busy){
      const r=await api('/api/organization/check?employee_id='+encodeURIComponent(id))
      return popup('交接清单',handoverPanel(state,r),'large')
    }
    if(op==='assignPlan'&&!busy)return await ask(assignmentMessage(b.closest('.goal-card')))
    if(op==='agendaTab'){agendaTab=key;return render()}
    if(op==='alertSettings'&&state.reminderSettings[key])return popup(key==='company'?'公司提醒规则':'我的提醒设置',alertSettings(state,key))
    if(op==='discardReminder'&&!busy){
      await api('/api/discard',{confirm_card_id:token})
      cardMap.delete(token)
      dialog.close()
      return
    }
    if(op==='prepareReminder'&&!busy){
      const r=chat[Number(index)]?.data?.reminders?.[Number(key)]
      if(!r)return toast('催办消息已更新，请重新生成')
      b.disabled=true
      try{
        const card=await api('/api/reminder/preview',{source:r.id,type:r.type,unfollowed_only:r.unfollowed_only,overdue_only:r.overdue_only,holder:r.holder,project_id:r.project_id})
        cardMap.set(card.confirm_card_id,{id:card.request_id,name:'reminder'})
        popup('核对站内催办',reviewHTML(card))
      }finally{b.disabled=false}
      return
    }
    if(op==='memory'&&!busy)return await openMemory({api,popup,dialog,toast,refresh,user:state.me.name,proposed:chat[Number(index)]?.data?.preference})
    if(op==='temporary'&&!busy){
      await leaveTemporary();dialog.close();resetThread();temporary=true;navigate('chat');$('#chat textarea')?.focus();return
    }
    if(op==='resumeTask'&&!busy){
      if(invoiceFiles.length||chatFile||draftText)return toast('请先处理输入框中的草稿或附件。')
      await leaveTemporary()
      dialog.close();resetThread();navigate('chat')
      await ask('继续选中的任务',undefined,undefined,false,undefined,id)
      return
    }
    if(op==='modelSettings'&&!busy&&state.canManageModels){
      return await openModelSettings({api,dialog,popup,provider,apply:applyModelSettings})
    }
    if(op==='stopAgent'&&activeOperation){
      b.disabled=true
      await api('/api/agent/cancel',{operation_id:activeOperation})
      return
    }
    if(op==='assignmentTab'){taskTab=key;render();return}
    if(op==='assignment'&&!busy)return await showAssignment(id)
    if(op==='go'){
      const dest=b.dataset.page
      const reload=!busy&&(loginMode&&dest!=='chat'||dest==='agenda'||dest==='assignments'||dest==='attendance'&&manager())
      navigate(dest,reload)
      if(reload)try{await refresh()}catch(err){
        if(err.status!==401&&state&&page===dest)render()
        throw err
      }
    }
    if(op==='askContext'&&!busy){
      if(invoiceFiles.length)return toast('请先发送或移除已选的差旅票据。')
      if(b.dataset.page==='operations'){
        if(draftText||chatFile||temporary)return toast('请先处理对话中的草稿、临时会话或附件。')
        resetThread()
        draftText='查看'+(opsView.days===1?'今天':'近 '+opsView.days+' 天')+' Agent 运行情况'
        navigate('chat');$('#chat textarea')?.focus();return
      }
      if(chat.at(-1)?.data?.trip)resetThread()
      pageRef={page:b.dataset.page,type:kind||undefined,id:id||undefined,label:b.dataset.label}
      detached=false
      navigate('chat');$('#chat textarea')?.focus()
    }
    if(op==='detachContext'&&!busy){
      pageRef=undefined;detached=true;render();$('#chat textarea')?.focus()
    }
    if(op==='resumeDraft'&&!busy){
      const card=$('.thread [data-do=confirm]')?.closest('.confirm')
      if(card)card.scrollIntoView({block:'center'})
      else await ask('继续办理')
    }
    if(op==='nextStep'&&!busy)await ask('继续下一步')
    if(op==='staffProfile'&&!busy){
      if(page!=='chat'){resetThread();navigate('chat')}
      await ask('查看工号'+id+'今天的员工情况')
    }
    if(op==='menu')root.classList.toggle('menu')
    if(op==='close')dialog.close()
    if(op==='refresh'){if(page==='chat')draftText=$('#chat textarea')?.value||'';await refresh();toast('台账已刷新')}
    if(op==='profile')profile()
    if(op==='changePassword'&&loginMode==='password')changePassword({dialog,popup,api,icons})
    if(op==='logout'){
      b.disabled=true
      try{await api('/api/logout',{});exitAccount()}finally{b.disabled=false}
    }
    if(op==='switch'&&state.isDemo){
      if(busy)return toast('请等待当前请求完成。')
      await api('/api/demo',{user_id:id});resetThread();month='';clearProvider()
      dialog.close();history.replaceState(null,'','#chat');page='chat';await refresh()
    }
    if(op==='project')await showProject(id)
    if(op==='form')form(name,JSON.parse(fields))
    if(op==='choose')matchCustomer(id)
    if(op==='locate')await locate(b)
    if(op==='chatLocate')await chatLocate(b,+index)
    if(op==='scan')await scan(key)
    if(op==='request'&&!busy)await request(id)
    if(op==='confirm')await submitCard(b,token)
    if(op==='edit')form(dialogName,formData)
    if(op==='editChat'||op==='cancelCard'){
      if(busy)return
      const item=cardMap.get(token)
      if(op==='editChat')return item&&form(item.name,item.data,true)
      await api('/api/discard',{confirm_card_id:token})
      cardMap.delete(token)
      await syncThread(conversation);render()
    }
    if(op==='customer'){
      const c=await refreshedRecord(()=>state.customers.find(v=>v.id===id))
      if(!c)return
      popup('客户档案',details({name:c.name,phone:c.phone,company:c.company,address:c.address,owner:c.owner,credit:c.credit,attachment:c.attachment})+c.notes.map(x=>'<p class="chunk">'+e(x)+'</p>').join('')+
        '<div class="actions segment">'+askContext('customer',id,c.company+' · '+c.name)+(c.owner===state.me.id?action('follow','记跟进',{customer_id:id}):'')+(ability('init')?action('init','立项',{customer_id:id,customer_name:c.name},'primary'):'')+'</div>')
    }
    if(op==='note'){
      const m=await refreshedRecord(()=>state.messages.find(x=>x.id===id))
      if(!m)return
      popup(m.title,'<p class="intro">'+e(dateText(m.at))+'</p><pre>'+e(m.body)+'</pre>'+(m.attention_id?(state.attention.some(v=>v.id===m.attention_id)?go('查看工作清单','agenda'):'<p class="muted">这条提醒已不在当前清单中。</p>'):'')+(m.task_id&&state.assignments.some(t=>t.id===m.task_id)?btn('查看任务','assignment','data-id="'+e(m.task_id)+'"','primary'):'')+(m.rows?attendanceTable(m.rows):'')+(m.moneyRows?table(['类型','项目','金额'],m.moneyRows.map(x=>[e(x.type),e(pname(x.project_id)),cash(x.amount)])):''),'large')
    }
    if(op==='rebuildReport'&&!busy){
      if(draftText||chatFile||invoiceFiles.length)return toast('请先处理输入框中的草稿或附件。')
      const spec=chat[Number(index)]?.data?.download
      if(!spec?.rev)return toast('原汇报已更新，请重新查看对话。')
      dialog.close()
      return await ask('按原范围重新核对并生成汇报',undefined,undefined,false,undefined,undefined,spec.rev)
    }
    if(op==='report'){
      const spec=chat[Number(index)].data.download
      let blob
      try{blob=await api('/api/report?'+new URLSearchParams(spec))}
      catch(err){
        if(![409,503].includes(err.status))throw err
        return popup('请重新核对汇报','<p class="intro">'+e(err.message)+'</p><div class="footer">'+btn('返回','close')+
          btn('按最新记录重新生成','rebuildReport','data-index="'+e(index)+'"','primary')+'</div>')
      }
      const a=document.createElement('a')
      a.href=URL.createObjectURL(blob)
      a.download='LZX_'+spec.topic+'汇报.'+spec.format
      a.click()
      setTimeout(()=>URL.revokeObjectURL(a.href),20000)
    }
    if(op==='export'){
      const spec=index!=null?chat[Number(index)]?.data?.download:null
      const monthOfFile=spec?.month||b.dataset.month||state.month
      const blob=await api('/api/export?'+new URLSearchParams(spec||{kind,...['attendance','expenses'].includes(kind)?{month:monthOfFile}:{}}))
      const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='LZX工作台_'+({attendance:'考勤月报_'+monthOfFile,finance:'项目资金流向',expenses:'报销明细',stock:'仓库盘点'})[kind]+'.xlsx';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),20000)
    }
    if(op==='tripSwitch'&&state.isDemo&&!busy&&+index===chat.length-1){
      const query=chat[+index-1]?.message
      await api('/api/demo',{user_id:id})
      resetThread();month='';await refresh()
      if(query)await ask(query)
    }
    if(op==='claimList'&&!busy){resetThread();navigate('chat');await ask('我的差旅报销单')}
    if(op==='invoiceFolder'&&!busy)await invoiceFolder()
    if(op==='useInvoices'&&!busy){
      const picked=$$('.stored-invoice:checked')
      if(!picked.length||picked.length>30)return toast('请选 1 到 30 份票据。')
      if(chatFile||invoiceFiles.length)return toast('请先处理输入框内的附件。')
      b.disabled=true
      const ids=[]
      try{
        for(const el of picked)ids.push(el.dataset.staged==='true'?el.value:(await api('/api/travel/archive',{id:el.value})).id)
      }finally{b.disabled=false}
      dialog.close()
      await ask('用所选票据核对差旅报销',undefined,undefined,false,ids)
    }
    if(op==='invoiceMenu'&&!busy){
      if(inClaim())$('#claim-files').click()
      else popup('选择附件用途','<p class="intro">'+(state.hostedPreview?'仅上传 1 MB 内的演示文件。图片和 PDF 暂不识别文字，请勿上传真实票据。':'中台每次上传一份，发送时在本机识别。也可以直接拖入或粘贴文件，发送前可更换用途。')+'</p><div class="actions">'+
        uploads().map(k=>btn(ico(k==='photo'?'camera':'file-text')+fileKinds[k][0],'chooseFile','data-kind="'+k+'"')).join('')+'</div>'+
        (state.travelUser?'<h3 class="segment">个人差旅 OA</h3><p class="intro">支持多张票据、PDF 和费用清单。</p>'+
          btn(ico('receipt-text')+(state.me.id===state.travelUser?'上传差旅票据':'切换到'+e(who(state.travelUser))+'办理差旅报销'),state.me.id===state.travelUser?'claimFiles':'claimSwitch'):''))
    }
    if(op==='chooseFile'&&!busy){
      dialog.close()
      const input=$('#chat-file')
      input.dataset.kind=kind;input.value='';input.click()
    }
    if(op==='removeFile'&&!busy){chatFile=null;render()}
    if(op==='claimSwitch'&&state.isDemo&&!busy){
      const text=draftText
      await api('/api/demo',{user_id:state.travelUser})
      resetThread();month='';dialog.close();await refresh()
      draftText=text||'我要办理差旅报销';render();$('#chat textarea')?.focus()
    }
    if(op==='claimFiles'&&!busy){dialog.close();$('#claim-files').click()}
    if(op==='unattach'&&!busy){invoiceFiles.splice(+index,1);render()}
    if(op==='tripList'&&!busy){resetThread();navigate('chat');await ask('我的出差单')}
    if(op==='tripOpen')openGrant()
    if(op==='tripDecide')await decideTrip(id,kind)
    if(op==='tripSay')await ask(b.dataset.text,undefined,chat.at(-1)?.data?.trip?.turn)
    if(op==='tripCopy'){await navigator.clipboard.writeText(chat[+index].data.trip.note);toast('主管说明已复制')}
    if(op==='ask'){
      if(page==='agenda'){
        if(busy||draftText||chatFile||invoiceFiles.length)return toast('请先处理对话中的草稿或附件。')
        await leaveTemporary();resetThread();navigate('chat')
      }
      await ask(b.dataset.text)
    }
    if(op==='agentPick'){
      if(+index!==chat.length-1)throw Error('请使用最近一条选择卡。')
      await ask(b.innerText.slice(0,300),id)
    }
    if(op==='newChat'){if(busy)return;await leaveTemporary();resetThread();navigate('chat');$('#chat textarea')?.focus()}
    if(op==='resume'&&!busy){busy=true;try{await leaveTemporary();pageRef=undefined;detached=false;await syncThread(id);draftText='';navigate('chat')}finally{busy=false}}
    if(op==='agentTools')toolMenu()
    if(op==='handoff')await handoff(chat[Number(index)]?.data?.oa)
    if(op==='copyOA'){await navigator.clipboard.writeText($('#oa-command').value);b.textContent='已复制'}
    if(op==='fill'){
      dialog.close()
      const field=$('#chat textarea')
      const draft=field.value.trim()
      draftText=b.classList.contains('starter')&&draft&&!draft.includes(b.dataset.text)?b.dataset.text+'，'+draft:b.dataset.text
      field.value=draftText;field.focus()
    }
    if(op==='mic')mic()
  }catch(err){if(dialog.open&&dialog.querySelector('.warning'))alertInline(err);else toast(err.message)}
})
window.onpopstate=()=>{page=location.hash.slice(1)||'chat';dialog.close();render()}
async function boot(){
  try{
    const access=await api('/api/health')
    if(!access.demo){
      loginMode=access.login||'token'
      if(!hasTab())return loginPage(root,loginMode,icons,access.setup)
    }
    await refresh()
    if(loginMode)watchAccount(state.sessionTTL,api,async info=>{
      if(info.user_id!==state.me.id)return expired()
      const opsTab=$('nav [data-page=operations]')
      if(opsTab&&info.operationsAlerts!==state.operationsAlerts){
        state.operationsAlerts=info.operationsAlerts
        opsTab.querySelector('.ops-count')?.remove()
        if(info.operationsAlerts){
          const dot=document.createElement('span')
          dot.className='bubble ops-count';dot.title='今日服务提醒';dot.textContent=info.operationsAlerts
          opsTab.append(dot)
        }
      }
      if(page==='chat'&&!busy&&!temporary&&!dialog.open&&!draftText&&!invoiceFiles.length&&!chatFile&&document.activeElement!==$('#chat textarea')){
        const current=conversation
        const {chats}=await api('/api/conversations')
        if(page==='chat'&&!busy&&!dialog.open&&conversation===current&&!draftText&&document.activeElement!==$('#chat textarea')&&
            JSON.stringify(chats)!==JSON.stringify(state.chats))return refresh()
      }
      if(page==='approval'&&info.pending!==pending().length&&!dialog.open&&!busy)return refresh()
      // A colleague submitting a request must not redraw my draft or move
      // my cursor. The full list is fetched afresh on opening approvals.
      const showAgenda=page==='agenda'||page==='chat'&&!chat.length&&!draftText&&!chatFile&&!invoiceFiles.length&&!pageRef&&!temporary&&document.activeElement!==$('#chat textarea')
      if(showAgenda&&!busy&&!dialog.open&&info.agendaVersion!==state.agendaVersion)return refresh()
      if(page==='assignments'&&!busy&&!dialog.open&&document.activeElement!==$('#task-search')&&info.taskVersion!==state.taskVersion)return refresh()
      const tab=$('nav [data-page=assignments]')
      if(tab){
        const badge=tab.querySelector('.bubble')
        if(!info.taskCount)badge?.remove()
        else{
          const item=badge||document.createElement('span')
          item.className='bubble';item.textContent=info.taskCount
          if(!badge)tab.append(item)
        }
      }
      const inbox=$('nav [data-page=approval]')
      if(!inbox)return
      const badge=inbox.querySelector('.bubble')
      if(!info.pending)return badge?.remove()
      const node=badge||document.createElement('span')
      node.className='bubble'
      node.textContent=info.pending
      if(!badge)inbox.append(node)
    })
  }catch(err){if(!$('#login'))root.innerHTML='<p class="loading">'+e(err.message)+'　<a href="/">重试</a></p>'}
}
boot()
setInterval(async()=>{
  if(!state||$('#login')||busy||document.hidden||dialog.open||page==='chat'||filter||document.activeElement?.matches('input,textarea,select'))return
  try{
    const next=await api('/api/state?month='+state.month)
    if(next.me.id!==state.me.id){location.reload();return}
    if(next.now!==state.now||next.agendaVersion!==state.agendaVersion||JSON.stringify(next.clock)!==JSON.stringify(state.clock)||JSON.stringify(next.requests)!==JSON.stringify(state.requests)||JSON.stringify(next.projects)!==JSON.stringify(state.projects)||JSON.stringify(next.messages)!==JSON.stringify(state.messages)){state=next;render()}
  }catch{}
},15000)

function queueFiles(input,kind){
  const files=Array.from(input||[])
  if(!files.length||busy)return
  draftText=$('#chat textarea').value
  if(kind!=='claim'&&!inClaim()){
    if(files.length!==1)return toast('中台每次请上传一份附件。个人差旅多票请选“上传差旅票据”。')
    const file=files[0]
    if(!/\.(png|jpg|jpeg|pdf|docx|md|txt|csv|xlsx)$/i.test(file.name)||!file.size||file.size>10485760)
      return toast('请选择不超过 10 MB 的图片、PDF 或文档。')
    chatFile={file,kind:kind||defaultKind(file)}
    render();$('#chat textarea').focus()
    return
  }
  if(chatFile)return toast('请先发送或移除中台附件。')
  if(state.me.id!==state.travelUser)return toast('请先切换到'+who(state.travelUser)+'，再上传本人差旅票据。')
  if(files.some(f=>!/\.(png|jpg|jpeg|pdf|csv|xlsx)$/i.test(f.name)||!f.size||f.size>10485760))
    return toast('请选择每份不超过 10 MB 的照片、PDF、Excel 或 CSV。')
  if(files.length+invoiceFiles.length>30)return toast('一次最多添加 30 份票据。')
  invoiceFiles.push(...files)
  draftText=$('#chat textarea').value
  render()
  $('#chat textarea').focus()
}
document.addEventListener('dragover',ev=>{if(ev.target.closest('#chat'))ev.preventDefault()})
document.addEventListener('drop',ev=>{
  if(!ev.target.closest('#chat')||!ev.dataTransfer.files.length)return
  ev.preventDefault();queueFiles(ev.dataTransfer.files)
})
document.addEventListener('paste',ev=>{
  if(!ev.target.closest('#chat')||!ev.clipboardData.files.length)return
  ev.preventDefault();queueFiles(ev.clipboardData.files)
})
