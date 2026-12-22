import {btn,e,ico} from './forms.js'
const yuan=n=>'¥'+Number(n).toLocaleString('zh-CN',{maximumFractionDigits:2})
const item=(k,v)=>'<div class="trip-pair"><span>'+e(k)+'</span><b>'+e(v)+'</b></div>'
const action=(label,q,cl='')=>btn(e(label),'tripSay','data-text="'+e(q)+'"',cl)
const stages={choose:'选择出差单',policy:'制度依据',input:'等你补充',review:'待本人核对',reuse:'已有同程单',pick:'我的出差单',withdrawReason:'等待撤回原因',withdrawReview:'待核对撤回',authorize:'等待授权',delivered:'已有单据',receipt:'已收到回执',verified:'已回查原单',detail:'最新进度',cancelled:'已取消操作',stopped:'已暂停',unknown:'结果待核实'}
const heading=(title,sub)=>'<div class="trip-title"><strong>'+e(title)+'</strong><span>'+e(sub)+'</span></div>'
function budget(r){
  const {data:d,budget:b,policy:p}=r
  const row=(icon,name,formula,amount)=>'<div class="trip-cost">'+ico(icon,16)+'<span>'+e(name)+'</span><small>'+e(formula)+'</small><b>'+e(yuan(amount))+'</b></div>'
  return heading(r.origin+' ⇄ '+d.destination,r.days+' 天 '+b.nights+' 晚')+
    '<p>'+e(d.start_date+' 至 '+d.end_date)+'</p>'+item('出差事由',d.purpose)+(d.visit_target?item('拜访对象',d.visit_target):'')+
    '<div class="trip-costs">'+row(d.transport_mode==='高铁'?'train-front':'plane',p.seat,b.transportBasis.includes('×')?yuan(p.fare)+' × 2':'本人预计往返总额',b.transport)+
    row('bed-double','住宿',yuan(d.lodging_per_night)+' × '+b.nights+' 晚',b.lodging)+row('car-front','市内交通',b.localBasis,b.local)+
    '<div class="trip-total">预计合计 <strong>'+e(yuan(b.total))+'</strong></div></div>'+
    (r.over?'<p class="trip-alert">'+e(d.over_standard_reason||'住宿超过标准，请说明原因。')+'</p>':'')+
    item('预计审批',r.expected.join(' → '))+
    '<details class="trip-source"><summary>'+e(p.tier+' · 住宿标准 '+yuan(p.limit)+'/晚 · 查看依据')+'</summary>'+
    '<p>'+e('《'+p.source.title+'》'+p.source.number+'，'+p.source.clause+'，'+p.source.effective+' 生效。')+'</p>'+
    '<p>交通按所选席别的制度参考价或本人估价，市内交通每天最高 150 元。预算不代表实付，未代订机票或酒店。</p></details>'
}
function record(r,canAct,offer,origin){
  const a=r.data||{}
  const ex=/^EX-/.test(r.no)
  const url=origin&&/^(?:EX|TR)-\d{8}-\d{3,}$/.test(r.no)?origin+'/app/'+r.no:null
  return '<div class="trip-record">'+heading((r.destination||r.title||'出差申请')+' · '+yuan(r.amount),r.status)+
    (url?'<a class="link" target="_blank" rel="noopener noreferrer" href="'+e(url)+'">'+e(r.no)+ico('arrow-up-right',14)+'</a>':item('单号',r.no))+
    (r.dates?'<p>'+e([r.dates,a.transport_mode].filter(Boolean).join(' · '))+'</p>':'')+
    (r.trip_no?item('关联出差单',r.trip_no):'')+(a.purpose?item('事由',a.purpose):'')+(a.visit_target?item('拜访对象',a.visit_target):'')+
    (r.status==='审批中'?item('当前审批人',r.current_approver||'OA 未提供'):'')+
    (r.reject_reason?item('驳回原因',r.reject_reason):'')+(r.withdraw_reason?item('撤回原因',r.withdraw_reason):'')+
    '<details class="trip-source"><summary>查看原单明细与审批意见</summary>'+
    (r.submitted_at?item('提交时间',r.submitted_at):'')+
    (a.transport_budget?item('往返预算',yuan(a.transport_budget))+item('住宿',yuan(a.lodging_per_night)+' × '+(a.nights||0)+' 晚')+
      item('市内交通',yuan(a.local_transport_budget))+(a.over_standard_reason?item('超标说明',a.over_standard_reason):''):'')+
    (ex&&r.lines?lineList(r.lines):'')+(r.approval_flow||[]).map(n=>item([n.node,n.approver].filter(Boolean).join(' · '),[n.status,n.time,n.comment].filter(Boolean).join(' · '))).join('')+'</details>'+
    (canAct?'<div class="actions">'+(offer?action('沿用这张原单','沿用 '+r.no,'primary'):
      action('查最新进度','查最新进度 '+r.no)+(!ex&&r.status==='已通过'?action('准备报销','准备报销 '+r.no,'primary'):'')+
      (!ex&&['审批中','已通过'].includes(r.status)?action('生成出差文件','生成出差文件 '+r.no):'')+
      (r.status==='审批中'?action('申请撤回','撤回 '+r.no,'plain'):''))+'</div>':'')+'</div>'
}
export function tripCard(t,latest,index,origin){
  if(t.phase==='switch')return latest&&t.switchTo?btn('切换到'+e(t.name)+'继续','tripSwitch','data-id="'+e(t.switchTo)+'" data-index="'+index+'"','primary'):''
  const {profile:p,phase,auth}=t
  const claim=t.kind==='claim'
  const canAct=latest&&phase!=='authorize'
  const status=t.awaiting?'暂未查到新单':t.recovered?'原草稿待核对':t.all?'我的差旅单据':phase==='authorize'&&(!latest||auth.expires<Date.now())?'授权已结束':claim&&phase==='pick'?'我的差旅报销单':stages[phase]
  let inner='<div class="trip-stage">'+ico(claim?'receipt-text':'plane',16)+(claim?'差旅报销 · ':'本人差旅 · ')+e(status)+(t.version?' · v'+e(t.version):'')+'</div>'
  if(p)inner+='<small class="trip-meta">'+e([p.name,p.employee,p.dept,p.grade,p.base&&'常驻'+p.base].filter(Boolean).join(' · '))+'</small>'
  if(t.original)inner+=heading(t.original.label,yuan(t.original.total))
  if(t.overlaps?.length)inner+='<p class="trip-alert">行程日期重叠，请核对安排。<br>'+t.overlaps.map(e).join('<br>')+'</p>'
  if(t.pending?.length)inner+='<h3 class="segment">待核实的出差申请</h3>'+t.pending.map(x=>
    canAct?action('核实 '+x.label,x.query,'pick'):'<p>'+e(x.label)+'</p>').join('')
  if(t.review)inner+=budget(t.review)
  if(t.claim)inner+=statement(t.claim)
  if(t.reference)inner+=heading(t.reference.destination,t.reference.status)+item(t.reference.no,t.reference.dates)
  if(t.blocked?.length)inner+=lineList(t.blocked)
  if(t.trips?.length)inner+=(phase==='choose'?'':'<h3 class="segment">其他行程 · 分别核对</h3>')+t.trips.map(r=>
    btn('<span><strong>'+e([r.destination||r.no,r.dates,r.count?r.count+' 笔':''].filter(Boolean).join(' · '))+'</strong><small class="sub">'+e(r.no+' · '+(r.reason||'准备报销'))+'</small></span>'+ico('chevron-right'),'tripSay','data-text="准备报销 '+e(r.no)+'" '+(canAct?'':'disabled'),'pick')).join('')
  if(t.items)inner+=t.items.map(r=>{
    const ex=/^EX-/.test(r.no)
    const title=ex?[r.title||'差旅报销',r.trip_no]:[r.destination,r.dates]
    const cmd=(t.withdraw?'撤回 ':'查最新进度 ')+r.no
    return btn('<span><strong>'+e(title.filter(Boolean).join(' · '))+'</strong><small class="sub">'+e(r.no+' · '+r.status+' · '+yuan(r.amount))+'</small></span>'+ico('chevron-right'),'tripSay','data-text="'+e(cmd)+'" '+(latest?'':'disabled'),'pick')+
      (canAct&&!ex&&r.status==='已通过'?action('准备报销','准备报销 '+r.no,'link'):'')
  }).join('')
  if(t.matches)inner+=t.matches.map(r=>record(r,canAct,true,origin)).join('')
  if(t.detail)inner+=record(t.detail,canAct&&!['withdrawReview','withdrawReason'].includes(phase),false,origin)
  if(t.reason)inner+=item('撤回原因',t.reason)
  if(t.files?.length)inner+='<div class="trip-files">'+t.files.map(f=>'<a href="/api/travel/file?id='+encodeURIComponent(f.id)+'" download>'+ico(f.name.endsWith('xlsx')?'file-spreadsheet':'file-text',17)+'<span>'+e(f.name)+'</span>'+ico('download',15)+'</a>').join('')+'</div>'
  if(t.note)inner+='<div class="trip-note"><small>给主管的说明 · 未发送</small><p>'+e(t.note)+'</p>'+btn(ico('copy',14)+'复制说明','tripCopy','data-index="'+index+'"','link')+'</div>'
  if(t.fileError)inner+='<p class="trip-alert">'+e(t.fileError)+'</p>'
  const buttons=[]
  if(latest){
    for(const opt of t.options||[]){
      if(opt==='自行填写')buttons.push(btn('其他方式','fill','data-text="交通方式为其他，往返交通预算"'))
      else buttons.push(action(opt,opt))
    }
    if(claim&&['input','choose','review'].includes(phase))buttons.push(btn(ico('paperclip',15)+'上传差旅票据','claimFiles'))
    if(claim&&phase==='input'&&t.claim?.lines.some(r=>r.warnings?.length&&!r.excluded))buttons.push(action('已逐张核实票面','全部已核实'))
    if(claim&&phase==='input'&&!t.claim)buttons.push(action('重新核对','重新核对'))
    if(phase==='review')buttons.push(action(claim?'核对无误，申请报销':t.recovered?'已核实未出单，申请重新提交':'核对无误，申请提交',(claim?'确认提交差旅报销 v':'确认提交出差申请 v')+t.version,'primary'),action('取消','取消'))
    if(phase==='withdrawReview')buttons.push(action('核对无误，申请撤回','确认撤回','primary'),action('取消','取消'))
    if(phase==='reuse')buttons.push(action('不沿用','取消','plain'))
    if(t.restore)buttons.push(action('重新核对原草稿','重新核对原草稿','primary'))
    if(phase==='unknown'||t.query)buttons.push(action('核实操作结果',t.query||'查询提交结果'))
    if(phase==='unknown')buttons.push(claim?action('查看报销单','我的差旅报销单'):action('查看我的出差单','我的出差单'))
    if(phase==='authorize')buttons.push(auth.expires>Date.now()?btn('查看单次授权','tripOpen','','primary'):action('重新核对','重新核对'))
    if(phase==='stopped'||phase==='cancelled')buttons.push(claim?action('我的差旅报销单','我的差旅报销单'):action('查看我的出差单','我的出差单'))
    if(claim&&['stopped','cancelled','receipt','verified'].includes(phase))buttons.push(action('选择出差单','重新选行程'))
  }
  if(buttons.length)inner+='<div class="actions trip-actions">'+buttons.join('')+'</div>'
  if(t.detail||t.items||t.matches||t.checked)inner+='<small class="trip-meta">LZX OA · '+e(t.at)+' 核对</small>'
  return '<section class="trip-card" aria-label="'+(claim?'差旅报销办理':'出差办理')+'" >'+inner+'</section>'
}
export function authorization(t){
  return '<p class="trip-alert">这是本人 OA 的真实写入操作。授权仅限以下一笔，有效期 90 秒。</p><pre class="trip-grant">'+e(t.auth.reason)+'</pre>'+
    '<div class="actions end">'+btn('拒绝','tripDecide','data-id="'+e(t.auth.id)+'" data-kind="reject"')+
    btn('允许一次','tripDecide','data-id="'+e(t.auth.id)+'" data-kind="allow-once"','primary')+'</div>'
}

function lineList(lines,violations=[]){
  return '<div class="claim-lines">'+lines.map((l,i)=>{
    const miss=[!l.type&&'类型',!l.date&&'日期',!l.amount&&'实付金额',l.type==='住宿'&&!l.nights&&'晚数',!l.invoice_no&&'票号',!l.invoice_title&&'抬头'].filter(Boolean)
    const source=l.source?l.source.name+' · 第 '+l.source.index+(l.source.table?' 行':' 页'):''
    const errors=violations.filter(v=>v.detail.includes('第'+(i+1)+'笔')||l.type==='市内交通'&&l.date&&v.detail.startsWith(l.date)).map(v=>v.rule)
    const alerts=[...errors,...(l.warnings||[]),miss.length&&'待补'+miss.join('、')].filter(Boolean)
    return '<div class="claim-line"><span class="claim-num">'+(i+1)+'</span><div><strong>'+e(l.type||'待分类')+
      (l.nights?' · '+e(l.nights)+' 晚':'')+'</strong> <small>'+e(l.date||'')+'</small>'+
      (l.invoice_no||l.invoice_title?'<small class="sub">'+e([l.invoice_no,l.invoice_title].filter(Boolean).join(' · '))+'</small>':'')+
      (source?'<small class="sub">'+e(source)+'</small>':'')+
      (alerts.length?'<small class="sub trip-alert">'+e(alerts.join(' · '))+'</small>':'')+'</div>'+
      '<b>'+e(l.amount!=null?yuan(l.amount):'待核实')+'</b></div>'
  }).join('')+'</div>'
}
function statement(r){
  const rows=r.lines.length
  return heading(r.destination+' · '+(r.purpose||'差旅报销'),rows?rows+' 笔实付':'待收票据')+
    '<p>'+e(r.dates)+'<br>'+e(r.no)+' · 报销截止 '+e(r.deadline)+'</p>'+
    (rows?lineList(r.lines,r.violations)+'<div class="trip-total">实付合计 <strong>'+e(yuan(r.total))+'</strong></div>':
      '<p>支持多选 PDF、PNG、JPG 或上传已有的 Excel、CSV 费用清单。每份最多 10 MB，PDF 最多 6 页，一页一张票。</p>')+
    r.daily.map(d=>item(d.date+' 市内交通',yuan(d.amount)+' / ¥150')).join('')+
    (r.over?item('事前超标审批',r.over):'')+(rows?item('预计审批',r.expected.join(' → ')):'')+
    r.violations.map(v=>'<p class="trip-alert">'+e([v.rule,v.detail,v.basis,v.fix].filter(Boolean).join(' · '))+'</p>').join('')+
    (r.notice?'<small class="sub trip-alert">'+e(r.notice)+'</small>':'')+
    '<details class="trip-source"><summary>每晚住宿上限 '+e(yuan(r.rate))+' · 查看报销依据和凭证要求</summary>'+
    '<p>《差旅费用标准与出差申请规定》第四条。《费用报销管理办法》第二至十条。行程结束后 30 日内申报，市内交通每天最多 150 元，票号不能重复。住宿按发票总额计一次。</p>'+
    '<p>发票抬头和税号以当前 OA 报销制度为准。请备好机票行程单或火车票、住宿发票及入住水单、市内交通发票或行程单。</p></details>'+
    '<small class="sub">票据在本机识别，课堂 OA 只接收明细，原件须另行补传。请按票面核对。</small>'
}
