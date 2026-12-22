import {e,ico} from './forms.js'

const when=ms=>new Date(ms+28800000).toISOString().slice(0,16).replace('T',' ')
const amount=n=>n==null?'—':Number(n).toLocaleString('zh-CN')
const percent=n=>n==null?'—':n+'%'
const time=ms=>ms==null?'—':ms<1000?ms+' ms':(ms/1000).toFixed(1)+' 秒'
const money=n=>n==null?'待估算':n>0&&n<0.000001?'不足 ¥0.000001':'¥'+n.toLocaleString('zh-CN',{maximumFractionDigits:6})
const bytes=n=>n>=1048576?(n/1048576).toFixed(1)+' MB':Math.ceil(n/1024)+' KB'
const button=(text,op,id='',cls='',extra='')=>'<button type="button" data-ops="'+op+'" data-id="'+e(id)+'" class="'+cls+'" '+extra+'>'+text+'</button>'
const muted=text=>'<p class="muted">'+e(text)+'</p>'
const head=(label,actions='')=>'<div class="panelhead"><h3>'+e(label)+'</h3>'+actions+'</div>'
const section=(label,body,actions='',cl='')=>'<section class="panel '+cl+'">'+head(label,actions)+body+'</section>'
const zero=(text,icon='inbox')=>'<div class="ops-empty">'+ico(icon,22)+'<span>'+e(text)+'</span></div>'
const kv=(k,v)=>'<div class="ops-pair"><span>'+e(k)+'</span><strong>'+e(v)+'</strong></div>'
const tabs=[['overview','运行概览'],['quality','问题案例'],['models','模型与费用'],['health','健康与备份']]
const groups=[['pending','待审核'],['approved','已通过'],['dismissed','已忽略']]
const metric=(title,value,desc,icon)=>'<article><div>'+ico(icon,17)+e(title)+'</div><b>'+e(value)+'</b><small>'+e(desc)+'</small></article>'
const periods=[[1,'今天'],[7,'近 7 天'],[30,'近 30 天']]
const choices=(list,key,op)=>'<div class="ops-tabs">'+list.map(([id,label])=>
  button(e(label),op,id,'','aria-pressed="'+(id===key)+'"')).join('')+'</div>'
const errors={401:'密钥验证失败',402:'余额不足',403:'无访问权限',408:'请求超时',429:'限流','5xx':'服务异常',timeout:'网络超时',network:'连接失败',invalid:'响应异常',cancelled:'已停止'}
function trend(rows){
  const max=Math.max(1,...rows.map(r=>r.total))
  if(!rows.some(r=>r.total))return zero('本时段还没有对话记录。员工开始使用后，这里会显示每日趋势。','chart-column')
  const bars=rows.map((r,i)=>{
    const title=r.date+'　请求 '+r.total+' · 完成 '+r.completed+' · 失败 '+r.failed+' · 降级 '+r.fallback
    return '<div class="ops-col" tabindex="0" aria-label="'+e(title)+'" title="'+e(title)+'">'+
      '<div class="ops-bar" style="height:'+r.total/max*100+'%"><i style="height:'+(r.completed/(r.total||1))*100+'%"></i>'+
      (rows.length<=7?'<b>'+r.total+'</b>':'')+'</div>'+
      '<small class="'+(rows.length>7&&i%7&&i!==rows.length-1?'ops-skip':'')+'">'+r.date.slice(5).replace('-','/')+'</small></div>'
  }).join('')
  return '<div class="ops-trend'+(rows.length>7?' long':'')+'">'+bars+'</div>'
}
function overview(data,{table}){
  const s=data.stats,m=s.memory,tools=s.tools.reduce((n,x)=>n+x.calls,0)
  const metrics=metric('对话请求',amount(s.total),'权限拦截 '+s.blocked+' 次','messages-square')+
    metric('完成率',percent(s.rate),s.completed+' / '+s.eligible+' 次 · 确认办结 '+s.committed+' 次','circle-check')+
    metric('平均耗时',time(s.avg),'P95 耗时 '+time(s.p95),'timer')+
    metric('工具调用',amount(tools),s.tools.length+' 种业务工具','blocks')
  const types=[['需补充信息',s.clarify],['预览未确认',s.pending],['执行异常',s.failed],['重复提问',s.repeat],['用户纠正',s.correction],['模型降级',s.fallback]]
  const memNames={draft:'续填草稿',reference:'关联追问',preference:'应用偏好',resume:'恢复任务',history:'模型带入历史'}
  const compare=[['本轮复用记忆',m.used],['本轮未复用',m.other]]
  return '<div class="ops-kpis">'+metrics+'</div><div class="ops-split">'+
    section('每日使用趋势',trend(s.trend),'<div class="ops-legend"><i></i>总请求<i></i>已完成</div>')+
    section('需关注的情况',types.map(([k,v])=>kv(k,v+' 次')).join(''),button('审核案例 '+ico('arrow-up-right',14),'tab','quality','link'))+'</div>'+
    section('业务工具表现',s.tools.length?table(['工具','调用','成功率','平均耗时','P95 耗时','需补充','拦截','失败'],
      s.tools.map(t=>[e(t.label),amount(t.calls),percent(t.rate),time(t.avg),time(t.p95),t.clarify,t.blocked,t.failed])):zero('尚未调用业务工具。'),
      '<small>工具成功包含已生成的确认卡</small>')+
    section('记忆使用效果','<div class="ops-use">'+Object.entries(memNames).map(([k,label])=>'<span>'+label+' <b>'+m.counts[k]+'</b></span>').join('')+'</div>'+
      muted('前四项按请求去重后计入记忆复用。带入历史单独统计，分组差异仅供观察。')+
      table(['使用情况','请求','完成率','需补充','重复提问','平均耗时'],compare.map(([k,g])=>[k,g.total,percent(g.rate),g.clarify,g.repeat,time(g.avg)])))+
    '<details class="ops-note"><summary>统计口径与隐私说明</summary><p>按北京时间统计每轮对话。完成率为正常答复和已确认办理次数之和，除以扣除权限拦截、停止和提示后的请求数。还需补充、执行异常、未确认或失效的卡片均未计入完成。重复提问指同一对话最近三次中出现过相同问题，用户纠正按典型表达识别。它们是审核线索，不代表一定答错。</p><p>保留近 30 天运行记录。临时对话、评测和独立表单不计入。不展示员工原话、个人记忆、密钥或工具参数。</p></details>'
}
function quality(data){
  const {counts,rows,status,page,pages}=data.cases
  const bar='<div class="ops-toolbar">'+choices(groups.map(([id,v])=>[id,v+' '+counts[id]]),status,'reviewFilter')+
    button(ico('download',16)+'导出已通过题集','export','','primary',counts.approved?'':'disabled')+'</div>'
  const list=rows.map(r=>'<article class="ops-case"><div class="ops-case-info"><span class="tag amber">'+e(r.signal)+'</span><small>'+e(r.day+' · '+r.label)+'</small></div><div><strong>'+
    e(r.example.question)+'</strong>'+muted(r.example.expected)+'</div>'+button(status==='pending'?'审核':'查看题目','case',r.id)+'</article>').join('')
  return '<div class="panel">'+head('问题案例')+muted('使用合成题替换原对话、身份和单据。按场景与信号去重导出，再到独立评测台的“用例库”导入题集。不会自动发送或执行评测。')+
    bar+(list||zero('当前范围内没有'+groups.find(g=>g[0]===status)[1]+'的案例。','list-checks'))+
    (pages>1?'<div class="ops-pagination">'+button('上一页','page',page-1,'',page>1?'':'disabled')+page+' / '+pages+button('下一页','page',page+1,'',page<pages?'':'disabled')+'</div>':'')+'</div>'
}
function models(data,{state}){
  const s=data.stats,m=s.model
  const options=state.modelOptions.map(v=>v[0])
  return '<div class="ops-kpis">'+metric('模型请求',m.calls,'平均耗时 '+time(m.avg),'cloud')+
    metric('失败率',percent(m.failRate),'本地降级率 '+percent(s.fallbackRate),'activity')+
    metric('Token 用量',m.reported?amount(m.tokens):'—',m.reported+' / '+m.calls+' 次有用量回执','chart-pie')+
    metric('已估算费用',money(m.cost),m.priced+' / '+m.calls+' 次有估算依据','wallet')+'</div>'+
    '<section class="ops-models">'+s.providers.map(p=>{
      const price=data.settings.prices[p.provider]
      const failed=Object.entries(p.errors).map(([k,v])=>(errors[k]||k)+' '+v+' 次').join(' · ')
      const actions='<div class="actions">'+button(ico('sliders-horizontal',15)+'设置单价','price',p.provider)+
        (options.includes(p.provider)?button('验证模型','probe',p.provider,'primary'):'<small>当前账号未配置</small>')+'</div>'
      return section(p.label,kv('调用 / 失败',p.calls+' / '+(p.calls-p.success))+kv('平均耗时',time(p.avg))+
        kv('输入 / 输出 Token',p.split?amount(p.input)+' / '+amount(p.output):'—')+kv('估算费用',money(p.cost))+
        muted(price?'每百万 Token 单价　输入 ¥'+price.input+' · 缓存命中 ¥'+price.cached+' · 输出 ¥'+price.output:'未设置单价，暂不估算费用。')+
        (failed?'<p class="ops-error">'+e(failed)+'</p>':'')+actions)
    }).join('')+'</section>'+
    muted('按请求发生时的单价估算对话模型费用。用量缺失或无法区分不同费率时不估价，以服务商账单为准。验证模型使用当前账号的密钥和演示数据，确认后才调用，可能产生费用。')
}

function health(data,{table}){
  const b=data.backup,on=data.settings.automatic
  const status=section('服务状态','<div class="ops-services">'+data.health.map(s=>
    '<div class="'+(s.ok?'':'bad')+'">'+ico(s.ok?'circle-check':'circle-alert',18)+'<span>'+e(s.label)+'</span>'+
    '<small>'+(s.ok?s.ms==null?'可用':time(s.ms):'需检查')+'</small></div>').join('')+'</div>',button(ico('refresh-cw',15)+'重新检查','reload'))
  if(!b.enabled)return status+section('备份与恢复',zero(b.error?'读取备份信息失败，请检查本机数据目录。':'当前是临时账本，持久备份需要 PostgreSQL 环境。','database'))
  const auto='<div class="ops-auto"><div><strong>每日自动备份 · '+(on?'已开启':'已关闭')+'</strong>'+
    muted('服务运行时每天 02:00 备份，当天晚启动会补做。自动保留 7 份，手动备份长期保留。')+'</div>'+
    button(on?'关闭自动备份':'开启自动备份','automatic')+'</div>'
  const hint='备份保存在当前主机，恢复时创建独立副本。请将恢复密钥与备份分开另存，登录凭据和个人模型密钥不会被恢复。'
  const history=b.files.length?table(['北京时间','来源','大小','操作'],b.files.map(f=>[
    when(f.at),f.automatic?'自动':'手动',bytes(f.size),
    '<div class="actions">'+button('复制编号','copyId',f.id,'link')+button('校验','verify',f.id,'link')+button('恢复副本','restore',f.id)+'</div>'])):zero('还没有备份。','database-backup')
  return status+section('备份与恢复',auto+muted(hint)+
    (b.lastVerified?muted('最近一次完整校验通过于 '+when(b.lastVerified.at)):'')+
    (b.total>b.files.length?muted('共 '+b.total+' 份，展示最近 '+b.files.length+' 份。'):'')+history,
    button(ico('database-backup',16)+(b.busy?'正在处理':'立即备份'),'backup','','primary',b.busy?'disabled':''))
}

const examples=x=>'<div class="ops-example"><b>'+e(x.title)+'</b>'+muted('模拟身份 '+x.role)+'<p>'+e(x.question)+'</p><ol>'+
  x.checks.map(c=>'<li>'+e(c.type==='field'?'规则检查 · 操作审计新增 '+c.value+' 条':c.value)+'</li>').join('')+'</ol></div>'
export function mountOperations(el,context){
  const {api,icons,toast,popup,dialog}=context
  const view=context.view
  let generation=0,data
  function draw(){
    const alerts=data.alerts
    el.innerHTML='<div class="ops-top">'+choices(tabs,view.tab,'tab')+
      '<div class="ops-tools"><small>更新于 '+when(data.at).slice(-5)+'</small>'+choices(periods,view.days,'days')+'</div></div>'+
      (alerts.length?'<details class="ops-attention" '+(view.tab==='health'?'open':'')+'><summary>'+ico('triangle-alert',16)+e(alerts[0])+
        (alerts.length>1?'　共 '+alerts.length+' 项':'')+'</summary>'+alerts.slice(1).map(x=>'<p>'+e(x)+'</p>').join('')+'</details>':'')+
      ({overview,quality,models,health})[view.tab](data,context)
    icons()
  }
  async function load(){
    const seq=++generation
    el.setAttribute('aria-busy','true')
    try{
      const r=await api('/api/ops?'+new URLSearchParams({days:view.days,review:view.review,page:view.page}))
      if(!el.isConnected||seq!==generation)return
      data=r;draw()
    }catch(error){
      if(el.isConnected&&seq===generation)el.innerHTML='<section class="panel">'+zero(error.message,'circle-alert')+button('重新加载','reload')+'</section>'
    }finally{if(seq===generation)el.removeAttribute('aria-busy')}
  }
  const actions='<div class="ops-foot"><span class="ops-error" role="alert"></span><button type="button" data-do="close">取消</button><button type="submit" class="primary">核对设置</button></div>'
  function editPrice(provider){
    const p=data.settings.prices[provider]
    const inputs=[['input','普通输入'],['cached','缓存命中'],['output','模型输出']].map(([k,label])=>
      '<label>'+label+'<input type="number" name="'+k+'" step="0.000001" min="0" max="100000" required value="'+e(p?.[k]??'')+'"></label>').join('')
    popup('费用估算单价','<form id="ops-price">'+muted('按人民币元 / 百万 Token 填写。若没有缓存优惠，可填相同的输入单价。')+
      '<div class="ops-prices">'+inputs+'</div>'+(p?'<button type="button" class="link" data-clear>停止估算</button>':'')+actions+'</form>')
    const form=dialog.querySelector('#ops-price')
    if(p)form.querySelector('[data-clear]').onclick=()=>prepare({operation:'prices',provider,clear:true})
    form.onsubmit=ev=>{
      ev.preventDefault()
      const fields=Object.fromEntries([...new FormData(form)].map(([k,v])=>[k,Number(v)]))
      prepare({operation:'prices',provider,...fields})
    }
  }
  function inspectCase(row){
    const pending=row.review==='pending'
    const options=data.cases.scenarios.map(s=>'<option value="'+e(s.id)+'" '+(row.scenario===s.id?'selected':'')+'>'+e(s.label)+'</option>').join('')
    const buttons='<div class="ops-foot"><button type="button" data-verdict="dismissed">忽略</button><button type="button" data-verdict="approved" class="primary">核对后通过</button></div>'
    const statuses={ok:'完成',preview:'已预览',failed:'异常',clarify:'需补充',blocked:'权限拦截'}
    const path=row.steps.map(s=>s.tool+'（'+(statuses[s.status]||'未完成')+'）').join(' → ')
    const trace=muted(row.signal+' · '+(path||'未执行工具'))+
      (row.failures.length?muted('模型响应 · '+row.failures.map(k=>errors[k]||'调用异常').join('、')):'')
    popup('合成回归题',trace+examples(row.example)+(pending?
      '<label>归类到哪个测试场景<select id="ops-scenario">'+options+'</select></label>'+muted('更改场景后，请在下一步核对新题目与检查项。')+buttons:''))
    for(const b of dialog.querySelectorAll('[data-verdict]'))b.onclick=()=>prepare({operation:'review',verdict:b.dataset.verdict,id:row.id,scenario:dialog.querySelector('#ops-scenario').value})
  }
  let requesting=false
  async function prepare(input){
    if(requesting)return
    requesting=true
    try{
      const card=await api('/api/ops/preview',input)
      if(!el.isConnected)return
      const payload={confirm_card_id:card.confirm_card_id,request_id:card.request_id}
      popup('核对操作','<div class="ops-preview"><h3>'+e(card.title)+'</h3><p>'+e(card.description)+'</p>'+
        (card.data.example?examples(card.data.example):'')+muted('确认卡有效至 '+when(card.expires))+
        '<div class="ops-error" role="alert"></div><div class="ops-foot"><button data-ops-cancel>取消</button><button class="primary" data-ops-confirm>确认办理</button></div></div>')
      const node=dialog.querySelector('.ops-preview')
      let submitted=false
      const abandon=()=>{if(!submitted)api('/api/discard',payload).catch(()=>{})}
      dialog.addEventListener('close',abandon,{once:true})
      node.querySelector('[data-ops-cancel]').onclick=()=>dialog.close()
      node.querySelector('[data-ops-confirm]').onclick=async ev=>{
        const b=ev.currentTarget
        if(b.disabled)return
        b.disabled=true;b.textContent='正在处理…'
        node.querySelector('[data-ops-cancel]').disabled=true
        submitted=true
        try{
          const {data:result}=await api('/api/confirm',payload)
          if(!el.isConnected)return
          if(dialog.open&&node.isConnected){
            const extra=result.documents!=null?kv('业务记录',result.documents)+' '+kv('附件',result.attachments):result.calls!=null?kv('模型请求',result.calls)+kv('Token',result.tokens??'无回执'):''
            popup('操作结果','<div class="ops-receipt"><strong>'+e(result.message)+'</strong>'+extra+
              (result.target?'<p>恢复副本编号</p><code>'+e(result.target)+'</code>'+muted('请由本机管理员在核对副本后切换，员工需重新激活。'):'')+
              '<div class="ops-foot"><button class="primary" data-do="close">完成</button></div></div>')
          }else toast(result.message)
          await load()
        }catch(err){
          b.textContent='确认办理'
          b.disabled=!!err.status
          node.querySelector('.ops-error').textContent=err.message
          node.querySelector('[data-ops-cancel]').disabled=false
          node.querySelector('[data-ops-cancel]').textContent='关闭'
        }
      }
    }catch(error){toast(error.message)}
    finally{requesting=false}
  }
  el.onclick=async ev=>{
    const button=ev.target.closest('[data-ops]')
    if(!button)return
    const {ops:action,id}=button.dataset
    try{
      if(action==='reload')return load()
      if(action==='tab'){view.tab=id;return draw()}
      if(action==='days'){view.days=Number(id);view.page=1;return load()}
      if(action==='reviewFilter'){view.review=id;view.page=1;return load()}
      if(action==='page'){view.page=Number(id);return load()}
      if(action==='copyId'){
        try{await navigator.clipboard.writeText(id);toast('已复制备份编号')}
        catch{popup('备份编号','<code style="overflow-wrap:anywhere;user-select:all">'+e(id)+'</code>')}
        return
      }
      if(action==='price')return editPrice(id)
      if(action==='case')return inspectCase(data.cases.rows.find(r=>r.id===id))
      if(action==='export'){
        const file=await api('/api/ops/cases?days='+view.days)
        if(!el.isConnected)return
        const a=document.createElement('a')
        a.href=URL.createObjectURL(new Blob([JSON.stringify(file,null,2)],{type:'application/json'}))
        a.download='LZX回归题集-'+when(data.at).slice(0,10)+'.json'
        a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000)
        return toast('已导出 '+file.cases.length+' 道合成题。')
      }
      if(action==='probe')return prepare({operation:action,provider:id})
      if(action==='automatic')return prepare({operation:action,enabled:!data.settings.automatic})
      if(['backup','verify','restore'].includes(action))return prepare({operation:action,id})
    }catch(error){toast(error.message)}
  }
  load()
}
