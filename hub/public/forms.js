export const e=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
export const ico=(name,size=17)=>'<i data-lucide="'+name+'" width="'+size+'" height="'+size+'"></i>'
export const btn=(label,op,params='',cl='')=>'<button type="button" class="'+cl+'" data-do="'+op+'" '+params+'>'+label+'</button>'
export const cash=n=>'¥'+((n||0)/100).toLocaleString('zh-CN',{maximumFractionDigits:2})
export const hours=v=>Number((v/60).toFixed(2))+' 小时'
export const opt=(list,value,blank='请选择')=>(blank?'<option value="">'+blank+'</option>':'')+list.map(row=>{
  const [id,title]=Array.isArray(row)?row:[row,row]
  return '<option value="'+e(id)+'" '+(value===id?'selected':'')+'>'+e(title)+'</option>'
}).join('')
export const titles={organization:'组织变更',subscription:'提醒设置',taskCreate:'交办任务',taskVerify:'处理交办任务',taskUpdate:'更新任务',checkin:'定位打卡',attendance:'补签与加班',leave:'请假申请',calendar:'考勤设置',departure:'离职设备清点',
  customer:'客户建档',follow:'新增跟进记录',init:'新建立项',contract:'提交项目合同',schedule:'排期与分工',progress:'汇报项目进度',
  accept:'提交验收单',terminate:'终止项目',expense:'提交费用报销',payout:'登记报销打款',finance:'办理应收',warehouse:'物资流转',
  policy:'发布制度',review:'处理审批',withdraw:'撤回本人申请',correct:'财务校正'}
export const labels={original:'原部门与岗位',dept:'部门',job_names:'岗位权限',successor_id:'接手人工号',successor_name:'接手人',handover_summary:'在办责任',transferred:'移交范围',project_names:'关联项目',login_state:'账号状态',receivables:'移交应收',from:'开始日',to:'结束日',task_id:'任务编号',assignee:'负责人',assignee_name:'负责人',issuer_name:'交办人',task_title:'任务内容',assignments:'交办明细',project_name:'所属项目',operation:'本次操作',due:'截止时间',new_due:'申请截止时间',requirement:'交付要求',criterion:'核验方式',proof:'登记依据',progress_note:'提交结果',previous_status:'当前状态',change_note:'申请说明',revision:'当前版本',depends_on:'前置任务',target_name:'接任人',overdue_only:'仅超期',min_stock:'安全库存',opportunity_stage:'商机阶段',next_contact:'下次联系',last_contact_due:'本次已跟进的约定日期',unfollowed_only:'仅近七天无催收',recipient:'接收人',source:'关联事项',id:'编号',uid:'申请人',name:'名称',employee:'员工',applicant:'申请人',date:'日期',kind:'类型',stamp:'打卡时间',lat:'纬度',lng:'经度',address:'地址',
  project_type:'项目类型',manager_id:'经理工号',owner_id:'销售工号',initiator:'发起人',estimated_amount:'拟合同金额',budget:'项目预算',
  project_id:'项目编号',customer_id:'客户编号',customer_name:'客户姓名',manager:'项目负责人',credit:'回款记录',members:'项目成员',owner:'归属',company:'公司',phone:'电话',
  entity_type:'客户类型',minutes:'有效时长',workMinutes:'每天工时',type:'类别',reason:'事由',note:'说明',remark:'备注',amount:'金额',remaining:'剩余应收',first_due:'首款到期',
  percent:'比例 / 进度',days:'账期（天）',tail:'尾款',cost_center:'费用归属',invoice_no:'票号',invoice_code:'发票代码',tax_id:'税号',invoice_title:'发票抬头',
  status:'状态',history:'处理记录',key:'查重标识',period:'款项',bill_id:'期次编号',apply_id:'申请编号',voucher:'凭证号',attachment:'附件',effective:'生效日期',
  start:'计划开始',end:'计划结束',title:'制度名称',version:'版本',count:'分块数',category:'分类',preview:'条款抽检',cost:'单价',qty:'数量',sku:'耗材编码',asset_sn:'设备编号',
  code:'物料编码',target_user_id:'接收人',holder:'责任人',from_project:'原项目',share:'个人承担',cause:'损耗原因',decision:'处理意见',quality:'质检结论',next:'流转至',
  follow:'联动申请',holidays:'假日',workdays:'补班日期',lunch:'午休',fence:'内勤围栏',radius:'半径（米）',range:'距离（米）',previous:'原金额',items:'设备清单',
  description:'照片描述',waiting:'原审批节点',is_overtime_eligible:'可申请加班',segments:'请假明细'}
export function specs(state,name,d){
  const fields=[]
  const f=(k,label,type='text',opts={})=>fields.push({k,label,type,...opts})
  const select=(k,l,items,x={})=>f(k,l,'select',{items,...x})
  const text=(k,l,x={})=>f(k,l,'area',{wide:true,...x})
  const money=(k,l,x={})=>f(k,l,'money',x)
  const show=(k,...v)=>({cond:k,match:v})
  const today=state.now.slice(0,10)
  const users=role=>state.users.filter(u=>!u.disabled&&(!role||u.roles.includes(role))).map(u=>[u.id,u.name+' · '+u.dept])
  const projects=(x={},filter=()=>true)=>select('project_id','关联项目',state.projects.filter(filter).map(p=>[p.id,p.name+' · '+p.status]),{wide:true,...x})
  const doc=(kind,title,optional=false)=>f('attachment',title,'file',{kind,wide:true,optional})
  const reason=()=>text('reason','事由')
  const c=state.config,r=state.requests.find(r=>r.id===d.apply_id)
  const acting=state.me.roles
  const operational=p=>p.stage>=2&&p.stage<=4
  const mine=p=>p.project_type==='内部项目'&&p.initiator===state.me.id||p.manager===state.me.id||p.members.includes(state.me.id)||p.owner===state.me.id
  const people=users().filter(a=>a[0]!==state.me.id)
  if(name==='checkin'){
    select('kind','打卡类型',['签到','签退'],{initial:'签到'})
    f('locate','实时定位','location')
    f('address','打卡地点','text',{wide:true,hint:'定位后可补充详细地址'})
    projects({label:'外勤项目（内勤留空）',optional:true},p=>mine(p)&&operational(p))
    doc('photo','现场照片',true)
  }else if(name==='attendance'){
    select('apply_type','申请类型',['补签','加班'],{initial:'补签'})
    f('target_date','班次日期','date',{initial:today})
    select('kind','需要补签的记录',['签到','签退'],show('apply_type','补签'))
    f('clock_time','实际时间','time',show('apply_type','补签'))
    projects({...show('apply_type','补签'),label:'外勤项目',optional:true},mine)
    reason()
  }else if(name==='leave'){
    select('leave_type','假别',['事假','病假','年假','调休','孕产假'],{wide:true})
    f('start_dt','开始时间','datetime-local');f('end_dt','结束时间','datetime-local')
    reason();doc('photo','申请证明',true)
  }else if(name==='calendar'){
    f('lunch_start','午休开始','time',{initial:c.lunch[0]})
    f('lunch_end','午休结束','time',{initial:c.lunch[1]})
    for(const [k,l] of [['holidays','法定假日'],['workdays','周末补班']])text(k,l+' · 以逗号分隔',{initial:c[k].join(', '),optional:true,hint:'2026-01-01, 2026-01-02'})
    for(const [k,l] of [['lat','内勤纬度'],['lng','内勤经度'],['radius','围栏半径（米），留空关闭']])f(k,l,'text',{optional:true,initial:c.fence?.[k]})
  }else if(name==='departure'){
    select('target_user_id','交接员工',users(),{wide:true})
  }else if(name==='customer'){
    doc('customer','读取名片或客户资料',true)
    f('name','客户姓名');f('phone','手机号','tel')
    select('entity_type','客户类型',['公司','个人'],{initial:'公司'})
    f('company_name','公司名称','text',show('entity_type','公司'));text('address','地址')
  }else if(name==='follow'){
    select('customer_id','客户',state.customers.filter(c=>c.owner===state.me.id).map(c=>[c.id,c.name+' · '+c.company]),{wide:true});text('note','跟进纪要')
    select('opportunity_stage','商机阶段',['初步接触','需求确认','报价','洽谈','成交','暂停'],{optional:true})
    f('next_contact','下次联系','date',{optional:true})
  }else if(name==='init'){
    const managers=users('ROLE_PM')
    const client=show('project_type','客户项目')
    select('project_type','项目类型',['客户项目','内部项目'],{wide:true,initial:'客户项目'})
    f('customer_name','客户姓名、公司或编号','search',{wide:true,hint:'输入姓名或公司后选择客户',...client})
    f('customer_id','匹配客户','matches',{wide:true,...client})
    f('project_name','项目名称')
    select('manager','项目经理',managers,{initial:acting.includes('ROLE_PM')?state.me.id:managers.length===1?managers[0][0]:''})
    money('estimated_amount','拟合同金额（元）',{optional:true,wide:true,...client})
    money('budget','项目预算（元）',{optional:true,wide:true,...show('project_type','内部项目')})
    text('remark','立项说明',{optional:true})
  }else if(name==='contract'){
    projects({},p=>p.stage===1&&p.owner===state.me.id)
    doc('contract','合同原件');money('amount','合同总金额（元）')
    f('tail_percent','尾款比例（%）','number')
    f('first_due','首款到期日（全额尾款留空）','date',{optional:true})
    f('days','验收后账期（天）','number')
  }else if(name==='schedule'){
    projects({},p=>[2,3].includes(p.stage)&&p.manager===state.me.id)
    f('start','开工日期','date');f('end','计划完工','date')
    f('members','实施人员','checks',{items:users('ROLE_IMPL'),wide:true})
  }else if(name==='progress'){
    projects({},p=>mine(p)&&p.stage===3);f('percent','完成进度（%）','number');text('note','实施情况');doc('photo','现场照片',true)
  }else if(name==='accept'){
    projects({},p=>p.stage===3&&p.manager===state.me.id)
    doc('accept','验收单原件');f('date','验收日期','date')
  }else if(name==='terminate'){projects();reason()}
  else if(name==='expense'||name==='correct'){
    if(name==='expense'){
      doc('invoice','拍照或上传发票')
      select('cost_center','费用归属',['指定项目','公司公共费用'])
      select('type','类别',['差旅','办公','招待','其他'])
      projects(show('cost_center','指定项目'),p=>mine(p)&&p.stage>=2&&p.stage<=5)
    }else f('apply_id','申请编号','hidden')
    f('invoice_code','发票代码（数电票可空）','text',{optional:true})
    f('invoice_no','发票号码');money('amount','实付金额（元）')
    f('date','费用发生日','date')
    f('invoice_title','发票抬头');f('tax_id','购方税号','text',{optional:true})
    reason();if(name==='correct')text('note','校正原因')
  }else if(name==='finance'){
    f('project_id','项目','hidden');f('bill_id','应收节点','hidden')
    select('action','办理类型',acting.includes('ROLE_HR_FIN')?['核销','开票','减免','催收']:['催收'],{initial:acting.includes('ROLE_HR_FIN')?'核销':'催收'})
    money('received_amount','本次金额（元）',show('action','核销','减免'));f('invoice_no','开票号码','text',show('action','开票'))
    money('invoice_amount','开票金额（留空开完余额）',{...show('action','开票'),optional:true})
    f('voucher','收款流水号','text',show('action','核销'))
    text('note','催收跟进记录',show('action','催收'));text('reason','坏账减免依据',show('action','减免'))
  }else if(name==='payout'){f('apply_id','报销单号','hidden');f('voucher','已打款凭证号','text',{wide:true})}
  else if(name==='warehouse'){
    const actions=[]
    if(acting.some(v=>['ROLE_PM','ROLE_IMPL'].includes(v)))actions.push('拿取','转交','维修','归库','遗失')
    if(acting.includes('ROLE_WAREHOUSE'))actions.push('入库','修复')
    if(acting.includes('ROLE_HR_FIN'))actions.push('核销赔偿')
    select('action_type','本次操作',actions,{initial:actions[0]})
    select('track','物品类型',['设备','耗材'],{initial:d.sku?'耗材':'设备'})
    f('asset_sn','设备 SN','barcode',{...show('track','设备'),items:state.assets.map(a=>[a.sn,a.name+' · '+a.status]),wide:true})
    f('sku','耗材 SKU','barcode',{...show('track','耗材'),items:state.stock.map(v=>[v.id,v.name]),wide:true})
    f('qty','数量','number',{initial:1,...show('track','耗材')})
    if(acting.includes('ROLE_WAREHOUSE'))f('min_stock','耗材安全库存','number',{...show('action_type','入库'),optional:true})
    f('due','设备计划归还日','date',{...show('action_type','拿取'),optional:true})
    f('name','物品名称','text',show('action_type','入库'))
    money('cost','单位成本（元）',show('action_type','入库'))
    projects(show('action_type','拿取','转交','余料归库'),p=>operational(p)||p.stage===5)
    select('target_user_id','接收人',people,show('action_type','转交'))
    money('amount','维修费用（元）',show('action_type','维修'))
    select('cause','损耗类别',['正常损耗','人为损坏'],show('action_type','维修'))
    text('reason','故障或遗失说明',show('action_type','维修','遗失'))
    f('attachment','故障照片','file',{kind:'photo',wide:true,optional:true,...show('action_type','维修','遗失')})
    text('note','质检说明',{optional:true,...show('action_type','归库','修复')})
    f('voucher','赔偿收款凭证','text',show('action_type','核销赔偿'))
  }else if(name==='policy'){
    doc('policy','导入 PDF、Word、Markdown 或 FAQ 表格',true)
    f('title','制度名称')
    select('policy_category','分类',['考勤请假','财务报销','仓库管理','常见问题','经验案例'])
    f('version','版本号');f('effective','生效日期','date',{initial:today});text('content','核对制度正文',{rows:9})
  }else if(name==='withdraw'&&r){
    f('apply_id','申请编号','hidden')
  }else if(name==='review'&&r){
    f('apply_id','单据编号','hidden');select('decision','处理结果',['同意','驳回'],{initial:'同意'})
    if(r.kind==='设备归库'||r.kind==='余料归库'){
      select('quality','质检结论',r.kind==='设备归库'?['合格','正常损耗可修','正常损耗报废','人为损坏可修','人为损坏不可修','遗失']:['合格'],show('decision','同意'))
      money('amount','维修报价（元）',show('quality','正常损耗可修','人为损坏可修'))
    }
    if(r.next==='ROLE_HR_FIN'&&r.kind==='资产损耗赔偿')money('amount','赔偿核价（元）',show('decision','同意'))
    if(r.next==='ROLE_HR_FIN'&&r.kind==='维修'&&r.data.cause==='人为损坏')money('share','个人承担（元）',show('decision','同意'))
    text('note','审批意见（驳回、损耗时必填）',{optional:true})
  }
  if(fields.some(x=>x.kind==='photo')&&state.cloudKinds?.includes('photo'))text('description','照片描述（请核对）',{optional:true,...(name==='warehouse'?show('action_type','维修','遗失'):{})})
  for(const field of fields)if(field.kind)field.cloud=state.cloudKinds?.includes(field.kind)
  return fields
}
export function fieldHTML(v,data){
  const {k,label,type,items,kind,optional,initial,hint}=v
  const value=data[k]??initial??''
  const attrs=' name="'+k+'" aria-label="'+label+'" '+(optional?'':'required')+' placeholder="'+e(hint||'')+'" '
  const val=' value="'+e(value)+'" '
  if(type==='hidden')return '<input type="hidden" name="'+k+'"'+val+'>'
  let widget=''
  if(type==='file')widget='<div class="uploader">'+(v.cloud?'<label class="optcloud"><input id="cloud" type="checkbox">本次将原件发给'+(kind==='invoice'?'阿里云发票识别':'阿里云百炼视觉识别（仅 JPG / PNG）')+'</label>':'')+'<input type="file" id="source" data-kind="'+kind+'" accept="image/png,image/jpeg,.pdf'+(kind==='policy'||kind==='customer'?',.docx,.txt,.md,.xlsx,.csv':',.docx')+'"><input type="hidden" name="attachment"'+val+'><div id="extracted" class="muted">'+(value?'已保留上传的原件':'每份不超过 10 MB，PDF 最多 6 页')+'</div></div>'
  else if(type==='barcode')widget='<div class="line"><input list="codes-'+k+'"'+attrs+val+'><datalist id="codes-'+k+'">'+items.map(row=>'<option value="'+e(row[0])+'">'+e(row[1])+'</option>').join('')+'</datalist>'+btn(ico('scan-line')+'扫码','scan','data-key="'+k+'"')+'</div>'
  else if(type==='location')widget='<input type="hidden" name="lat"><input type="hidden" name="lng">'+btn(ico('locate-fixed')+'获取定位','locate','id="locate"')
  else if(type==='matches')widget='<input type="hidden" name="customer_id"'+val+'><div id="matches">输入客户信息后选择</div>'
  else if(type==='area')widget='<textarea rows="'+(v.rows||3)+'"'+attrs+'>'+e(value)+'</textarea>'
  else if(type==='select')widget='<select'+attrs+'>'+opt(items,value)+'</select>'
  else if(type==='checks')widget='<div class="checks">'+items.map(([id,label])=>'<label><input type="checkbox" name="'+k+'" value="'+e(id)+'" '+((Array.isArray(value)?value:String(value?value:'').split(',')).includes(id)?'checked':'')+'>'+e(label)+'</label>').join('')+'</div>'
  else widget='<input type="'+(type==='money'?'number':type)+'"'+attrs+val+(type==='money'?' min="0" step="0.01"':'')+'>'
  return '<div class="field '+(v.wide?'wide':'')+'" data-k="'+k+'"><div class="fieldname">'+e(label)+(optional?'<small>选填</small>':'')+'</div>'+widget+'</div>'
}
