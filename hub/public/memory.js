import {btn,e,ico,labels,titles} from './forms.js'
const stamp=at=>new Date(at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})
const missingNames={apply_id:'单据',decision:'审批决定',note:'说明',lat:'当前位置',attachment:'原件',type:'费用类别',start_dt:'开始时间',end_dt:'结束时间',leave_type:'假别',action:'办理方式',quality:'质检结果',share:'分摊金额',cost_center:'费用归属',project_id:'项目',applicant:'申请人',members:'实施人员'}
function missingText(t){
  if(!t.missing.length)return ''
  const names=t.missing.map(k=>t.rejection&&k==='note'?'驳回原因':missingNames[k]||labels[k]).filter(Boolean)
  if(!names.length)return '待补 '+t.missing.length+' 项'
  const more=names.length>2||names.length<t.missing.length
  return '待补'+names.slice(0,2).join('、')+(more?'等 '+t.missing.length+' 项':'')
}
export function taskRows(tasks){
  return '<div class="work-list">'+tasks.map(t=>'<div><div><strong>'+e([titles[t.action]||t.label,t.project,t.subject].filter(Boolean).join(' · '))+'</strong><small>'+
    e([stamp(t.at),t.stage!=='待补充'&&t.stage,t.completed?.length&&'已核对 '+t.completed.join('、'),t.step&&'第 '+t.step+' 步',missingText(t)].filter(Boolean).join(' · '))+'</small></div>'+
    btn((t.stage==='待确认'?'重新核对':'继续')+ico('arrow-right',14),'resumeTask','data-id="'+e(t.id)+'"','link')+'</div>').join('')+'</div>'
}
const option=(v,selected)=>'<option value="'+e(v)+'"'+(selected===v?' selected':'')+'>'+e(v||'未设置')+'</option>'
export async function openMemory({api,popup,dialog,toast,user,proposed,refresh}){
  const saved=await api('/api/memory')
  const values={...saved.values,...proposed}
  const on=saved.enabled||!!Object.keys(proposed||{}).length
  const tab=(key,label)=>btn(label,'memoryTab','data-key="'+key+'"')
  const row=([key,[label,choices]])=>'<div class="pref-row"><label for="pref-'+key+'">'+e(label)+'</label>'+
    '<select name="'+key+'" id="pref-'+key+'">'+['',...choices].map(v=>option(v,values[key])).join('')+'</select>'+
    (saved.values[key]?btn(ico('trash-2',16),'forgetPref','data-key="'+key+'" aria-label="删除'+e(label)+'"','plain'):'')+'</div>'
  popup('任务与记忆','<div id="memory-center">'+
    '<div class="memory-tabs">'+tab('tasks','未完成任务 · '+saved.tasks.length)+tab('prefs','个人偏好')+tab('history','对话记忆')+'</div>'+
    '<section data-view="tasks"><p>'+e(user)+'，这里保留你的私人草稿和未完成步骤。正式交办请到「协作任务」查看。</p>'+
    (saved.tasks.length?taskRows(saved.tasks):'<div class="empty-work">'+ico('circle-check-big',28)+'当前没有未完成任务</div>')+'</section>'+
    '<section data-view="history"><p>每次续办都会重新查账。删除对话会清除关联的私人草稿并使原确认卡失效。已交办的任务继续保留。</p>'+
    '<div class="work-list">'+saved.chats.map(x=>'<div><div><strong>'+e(x.title)+'</strong><small>'+e(stamp(x.at)+(x.pending?' · 待确认':''))+'</small></div>'+
      btn(ico('trash-2',16)+'删除','forgetConversation','data-id="'+e(x.id)+'"','plain')+'</div>').join('')+'</div>'+
    (!saved.chats.length?'<div class="empty-work">暂无已保存的对话</div>':'')+
    '<div class="line">'+btn('清空对话与偏好','clearPersonal','','plain')+'</div>'+
    '<small>已提交的单据、业务附件、审批和操作日志不会被删除。</small></section>'+
    '<section data-view="prefs"><p>'+(saved.temporary?'公开演示仅在当前访客会话内暂存，退出或到期后失效。':'只保存你确认过的选项。关闭后暂停使用，已存偏好可单独删除。')+'</p>'+
    '<label class="pref-switch"><input type="checkbox" id="pref-on" '+(on?'checked':'')+'> '+(saved.temporary?'本次演示使用偏好':'启用个人长期记忆')+'</label>'+
    '<div class="pref-list">'+Object.entries(saved.options).map(row).join('')+'</div>'+
    '<div class="line spread">'+btn('清空偏好','clearPrefs','','plain')+btn('确认保存','savePrefs','','primary')+'</div>'+
    '<small>清空偏好不会删除对话和已提交的业务记录。</small></section>'+
    '<div class="memory-foot"><div><b>临时对话</b><small>不读写偏好，不进入最近对话。已确认的业务照常办理。</small></div>'+
    btn(ico('message-circle-dashed',16)+'开启','temporary')+'</div></div>','memory-dialog')
  const root=dialog.querySelector('#memory-center')
  function select(tab){
    for(const el of root.querySelectorAll('[data-view]'))el.hidden=el.dataset.view!==tab
    for(const el of root.querySelectorAll('.memory-tabs button'))el.setAttribute('aria-pressed',String(el.dataset.key===tab))
  }
  select(proposed?'prefs':'tasks')
  root.onclick=async ev=>{
    const b=ev.target.closest('[data-do]')
    if(!b)return
    const {do:op,key}=b.dataset
    if(op==='memoryTab')return select(key)
    if(op==='forgetConversation'||op==='clearPersonal'){
      const item=saved.chats.find(x=>x.id===b.dataset.id)
      const all=op==='clearPersonal'
      if(!all&&!item)return
      const what=all?'全部 '+saved.chats.length+' 段对话并关闭及清空个人偏好':'对话“'+item.title+'”'
      if(!window.confirm('确定删除'+what+'？相关草稿和确认卡将失效，此操作无法撤销。已提交的业务记录会保留。'))return
      b.disabled=true
      try{
        await api('/api/memory',{action:op,confirmed:true,...all?{ids:saved.chats.map(x=>x.id)}:{id:item.id}})
        dialog.close()
        await refresh()
        toast(all?'对话与个人偏好已清空':'已删除所选对话')
      }catch(err){toast(err.message)}
      finally{b.disabled=false}
      return
    }
    if(!['savePrefs','clearPrefs','forgetPref'].includes(op))return
    if(op==='clearPrefs'&&!window.confirm('确定清空全部个人偏好并关闭偏好吗？'))return
    const fields=Object.fromEntries([...root.querySelectorAll('select')].filter(x=>x.value).map(x=>[x.name,x.value]))
    b.disabled=true
    try{
      await api('/api/memory',{action:op==='savePrefs'?'save':op==='clearPrefs'?'clear':'forget',field:key,
        enabled:root.querySelector('#pref-on').checked,values:fields,confirmed:true})
      if(op==='savePrefs'){dialog.close();toast('个人偏好已保存');return}
      await openMemory({api,popup,dialog,toast,user,refresh,proposed:{}})
      toast('已删除所选偏好')
    }catch(err){toast(err.message)}
    finally{b.disabled=false}
  }
}
