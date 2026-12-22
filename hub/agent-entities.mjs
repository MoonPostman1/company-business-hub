import {normalizeSubscription} from './agenda.mjs'
import {normalizeTask} from './task-input.mjs'
import {outstanding} from './projects.mjs'
import {normalizeInit} from './agent-init.mjs'
import {B,H,W,I,P,S,allowed,check,date,day,number,permit} from './core.mjs'
import {entryTypes,requestKinds} from './agent-queries.mjs'
import {inventoryMatches,projectTools} from './agent-tools.mjs'
import {isDraft} from './agent-planner.mjs'

const equal=(x,y)=>String(x).toUpperCase()===String(y).toUpperCase()
export function resolveEntity(list,key,partial=false){
  const ids=list.filter(x=>equal(x.id,key))
  if(ids.length)return ids
  const exact=list.filter(x=>x.name===key)
  if(exact.length||!partial||key.length<2)return exact
  return list.filter(x=>x.name.includes(key))
}
const match=resolveEntity
const person=x=>({id:x.id,name:x.name+' · '+x.dept+' · '+x.id})
const option=x=>({id:x.id,name:x.name})
function clarify(route,key,label,choices=[],index){
  if(index===undefined)delete route.fields[key]
  return {reply_to_user:choices.length?'请点选要使用的'+label+'。':'没有匹配到可用的'+label+'，请核对名称或编号。',
    missing_slots:[key],choices,choiceSlot:key,choiceIndex:index}
}

// Only server-issued fields from this conversation can supply browser evidence.
// The model may fill or amend business fields, but never invent GPS or file IDs.
const acceptedFiles={expense:'invoice',contract:'contract',accept:'accept',policy:'policy',customer:'customer',
  progress:'photo',warehouse:'photo',checkin:'photo',leave:'photo'}
const fromFile={invoice:['invoice_no','invoice_title','invoice_code','tax_id','amount','date','type'],
  contract:['amount','first_due','days','tail_percent'],accept:['date'],policy:['title','version','effective','content'],
  customer:['name','company_name','phone','address'],photo:['description']}
export const acceptsFile=(name,file)=>acceptedFiles[name]===file.kind
// Changing originals invalidates even values that the second scan cannot read.
export function forUpload(context,file){
  if(!context?.fields?.attachment||!file||context.fields.attachment===file.id)return context
  if(!acceptsFile(context.action,file))return undefined
  const fields={...context.fields}
  for(const k of ['attachment',...fromFile[file.kind]])delete fields[k]
  return {...context,fields}
}
export function draftFields(name,args,context,file){
  if(!isDraft(name))return {...args}
  // Task continuations are already scoped to the chosen row and operation by
  // taskTurn. Never reuse an extension reason as proof for a later submission.
  const editing=name!=='organization'&&!name.startsWith('task')&&context?.action===name&&(context.pending||context.missing?.length)
  const prior=editing?context.fields:{}
  const d=structuredClone({...prior,...file?.fields,...args})
  delete d.request_id
  delete d.confirm_card_id
  delete d._vectors
  if(prior?.attachment!=null)d.attachment=prior.attachment
  else delete d.attachment
  // A fresh fix must come from the browser on every attempt, including edits.
  if(name==='checkin')for(const key of ['lat','lng','address'])delete d[key]
  if(file){
    check(acceptsFile(name,file),'附件用途与本次办理不符，请选择对应的附件。')
    d.attachment=file.id
  }
  if(['review','correct','payout'].includes(name)&&!args.apply_id&&
    ['applicant','project_id','kind'].some(k=>args[k]&&args[k]!==prior?.[k]))delete d.apply_id
  if(name==='init'&&(args.company_name||args.customer_name||args.customer_id||args.phone)){
    for(const k of ['company_name','customer_name','customer_id','phone'])if(!args[k])delete d[k]
  }
  if(args.customer_name&&!args.customer_id)delete d.customer_id
  if(args.customer_id&&!args.customer_name)delete d.customer_name
  if(args.sku&&!args.asset_sn)delete d.asset_sn
  if(args.asset_sn&&!args.sku)delete d.sku
  if(args.cost_center==='公司公共费用')delete d.project_id
  if(args.project_id&&name==='expense'&&!args.cost_center)d.cost_center='指定项目'
  if(name==='finance'&&args.project_id&&args.project_id!==prior?.project_id&&!args.bill_id)delete d.bill_id
  return d
}

function actionable(r,action){
  if(action==='payout')return r.kind==='报销'&&r.status==='已通过'&&!r.paid
  return r.canReview&&(action==='review'||r.kind==='报销'&&r.next===H)
}
function locateRequest(route,scope){
  const {action,fields:d}=route
  const pool=scope.requests.filter(r=>actionable(r,action))
  const matches=pool.filter(r=>(!d.apply_id||equal(r.id,d.apply_id))&&(!d.kind||r.kind===d.kind)&&
    (!d.applicant||r.by===d.applicant)&&(!d.project_id||r.data.project_id===d.project_id))
  if(matches.length===1){
    d.apply_id=matches[0].id
    return
  }
  const label={review:'待你审批单据',correct:'待初审报销单',payout:'待打款报销单'}[action]
  const choices=matches.map(r=>({id:r.id,name:[r.kind,scope.users.find(x=>x.id===r.by)?.name||r.by,
    scope.projects.find(p=>p.id===r.data.project_id)?.name,r.id].filter(Boolean).join(' · ')}))
  const result=clarify(route,'apply_id',label,choices)
  if(!choices.length)result.reply_to_user='当前没有匹配的'+label+'。'
  return result
}

function mergeCalendar(d,config){
  d.lunch_start??=config.lunch[0]
  d.lunch_end??=config.lunch[1]
  for(const k of ['holidays','workdays']){
    const added=Array.isArray(d[k])?d[k]:String(d[k]||'').split(/[，,、\s]+/).filter(Boolean)
    d[k]=[...new Set([...config[k],...added])].sort()
  }
  if(d.clear_fence){
    delete d.lat
    delete d.lng
    delete d.radius
  }else{
    for(const k of ['lat','lng','radius'])if(config.fence)d[k]??=config.fence[k]
    if(d.radius!=null)check(Number(d.radius)>0,'请提供有效半径，关闭围栏请明确说明。')
  }
}

export function normalizeEntities(route,{scope,s,u,now,context,q='',selection,binding}){
  const {action:a,fields:d}=route,admin=allowed(u,B,H)
  if(a==='subscription')return normalizeSubscription(d,{scope,u})
  if(['taskQuery','taskCreate','taskUpdate','taskVerify'].includes(a)){
    const prompt=normalizeTask(route,{scope,s,u,now,context,q,selection,binding})
    return prompt&&{...prompt,...isDraft(a)?{form:a}:{}}
  }
  if(a==='init')return normalizeInit(route,{scope,s,u})
  const people=scope.users
  if(['requestQuery','messageQuery','auditQuery'].includes(a)&&d.limit!=null)d.limit=number(d.limit,'显示条数',1,50)
  if(a==='requestQuery'){
    check(!d.scope||['all','todo','mine','unpaid'].includes(d.scope),'不支持这个单据范围。')
    check(!d.status||['审批中','已通过','已驳回','已撤回'].includes(d.status),'请核对单据状态。')
    check(!d.kind||requestKinds.includes(d.kind),'请核对单据类型。')
  }
  if(['employeeWorkload','conflictCheck'].includes(a)&&d.employee_id){
    const matches=match(people.filter(x=>allowed(x,I)),d.employee_id)
    if(matches.length!==1)return clarify(route,'employee_id','实施人员',matches.map(person))
    d.employee_id=matches[0].id
  }
  if(a==='reminderDraft'&&d.type==='设备'){
    const serial=q.match(/\bEQ-[\w-]+/i)?.[0]
    const value=serial||d.asset_sn
    const assets=scope.assets.filter(x=>value?equal(value,x.sn)||x.name===value:q.includes(x.name))
    if(value&&!assets.length)return clarify(route,'asset_sn','设备')
    if(assets.length>1)return clarify(route,'asset_sn','设备',assets.map(x=>({id:x.sn,name:x.name+' · '+x.sn})))
    if(assets.length===1)d.asset_sn=assets[0].sn
  }
  if(a==='inventory'){
    check(!d.category||['all','assets','stock','alloc'].includes(d.category),'请核对物资类别。')
  }
  if(a==='auditQuery')permit(allowed(u,B))
  const handling=['review','correct','payout'].includes(a)
  if(handling&&d.apply_id){
    const r=scope.requests.find(x=>equal(x.id,d.apply_id))
    permit(r&&actionable(r,a))
  }
  const filter=handling?'applicant':{requestQuery:'applicant',inventory:'holder',reminderDraft:'holder',reminderHistory:'holder',auditQuery:'actor'}[a]
  if(filter&&d[filter]){
    if(['我','本人','自己'].includes(d[filter]))d[filter]=u.id
    else if(a==='auditQuery'&&['系统','system'].includes(d.actor))d.actor='system'
    else{
      const matches=match(people,d[filter])
      if(matches.length!==1)return clarify(route,filter,{actor:'经办人',holder:'责任人',applicant:'申请人'}[filter],matches.map(person))
      d[filter]=matches[0].id
    }
  }
  const review=a==='createReport'&&d.topic==='项目综合'||a==='projectInfo'&&d.review_project
  if(review)permit(admin||allowed(u,S))
  if(d.project_id||review&&!d.project_ids?.length){
    const limited=review||['paymentStatus','receivables','finance'].includes(a)
    const projects=scope.projects.filter(p=>!limited||admin||p.owner===u.id)
    if(!d.project_id)return clarify(route,'project_id','项目',projects.slice(0,30).map(option))
    const matches=match(projects,d.project_id,true)
    if(matches.length!==1){
      const options=matches.length?matches:projects
      return clarify(route,'project_id','项目',options.slice(0,30).map(option))
    }
    d.project_id=matches[0].id
  }
  if(handling)return locateRequest(route,scope)
  if(a==='calendar')mergeCalendar(d,s.config)
  if(a==='policy')d.effective??=day(now)
  if(a==='follow'){
    // A single customer selected in this thread can disambiguate a shared
    // name. An explicitly named company, a clicked ID or a new name wins.
    const memory=context?.memory
    if(!selection&&binding?.type!=='customer'&&context?.action!=='follow'){
      const explicit=scope.customers.find(c=>q.toUpperCase().includes(c.id.toUpperCase()))
      const company=scope.customers.find(c=>c.company&&q.includes(c.company))?.company
      const name=scope.customers.find(c=>q.includes(c.name))?.name
      const prior=memory?.user===u.id&&memory.customers?.length===1&&scope.customers.find(c=>c.id===memory.customers[0])
      if(explicit)d.customer_id=explicit.id
      else if(company||name){
        delete d.customer_id
        d.customer_name=name
        d.company_name=company
      }
      if(!explicit&&!company&&prior&&(name===prior.name||!name&&/他|她|这位客户|这个客户|刚才那个/.test(q))){
        d.customer_id=prior.id
        delete d.company_name
      }
    }
    const key=d.customer_id||d.customer_name
    const byId=scope.customers.find(c=>equal(c.id,d.customer_id))
    if(byId)permit(byId.owner===u.id)
    const hits=scope.customers.filter(c=>(!key||equal(c.id,key)||c.name===key||key.length>=2&&c.company.includes(key))&&
      (!d.company_name||c.company.includes(d.company_name)))
    const mine=hits.filter(c=>c.owner===u.id)
    permit(!hits.length||mine.length)
    if(mine.length!==1||!key&&!d.company_name)return clarify(route,'customer_id','本人客户',mine.map(c=>({id:c.id,name:c.name+' · '+c.company,company:c.company})))
    d.customer_id=mine[0].id
  }
  if(a==='staff'){
    const who=d.employee_id||d.employee_name
    if(!admin)permit((!d.dept||who&&d.dept===u.dept)&&(!who||['本人','我',u.id,u.name].includes(who)))
    if(d.dept)check(people.some(x=>x.dept===d.dept),'未匹配到在职部门，请核对部门。')
    d.from=date(d.from||d.to||day(now))
    d.to=date(d.to||d.from)
    check(d.from<=d.to&&d.from<=day(now),'请核对考勤查询的起止日期。')
    delete d.employee_name
    if(!admin||['我','本人'].includes(who))d.employee_id=u.id
    else if(who){
      const matches=match(people.filter(x=>!d.dept||x.dept===d.dept),who)
      if(matches.length!==1)return clarify(route,'employee_id','员工',matches.map(person))
      d.employee_id=matches[0].id
    }
  }
  for(const [key,label,role] of [['manager','项目经理',P],['target_user_id',a==='departure'?'离职员工':'接收人']]){
    if(!d[key])continue
    const matches=match(people.filter(x=>!role||allowed(x,role)),d[key])
    if(matches.length!==1)return clarify(route,key,label,matches.map(person))
    d[key]=matches[0].id
  }
  if(a==='schedule'&&d.members){
    if(!Array.isArray(d.members))d.members=[d.members]
    for(const [i,name] of d.members.entries()){
      const matches=match(people.filter(x=>allowed(x,I)),name)
      if(matches.length!==1)return clarify(route,'members','实施人员',matches.map(person),i)
      d.members[i]=matches[0].id
    }
    if(!d.members.length)delete d.members
  }
  if(a==='finance'){
    if(!allowed(u,H)&&d.action)permit(d.action==='催收')
    const project=scope.projects.find(p=>p.id===d.project_id)
    check(project?.project_type!=='内部项目','内部项目不生成应收计划。')
    const plan=project?.plan
    if(plan&&!d.bill_id&&['核销','催收','减免'].includes(d.action)){
      const open=plan.filter(b=>b.due&&outstanding(b)>0)
      if(open.length===1)d.bill_id=open[0].id
      else if(open.length>1)return clarify(route,'bill_id','未结清的应收节点',open.map(option))
    }
    if(plan&&d.bill_id){
      const matches=match(plan,d.bill_id,true)
      if(matches.length!==1)return clarify(route,'bill_id','应收节点',(matches.length?matches:plan).map(option))
      d.bill_id=matches[0].id
    }
  }
  if(a==='warehouse'){
    if(['入库','修复'].includes(d.action_type))permit(allowed(u,W))
    if(d.action_type==='核销赔偿')permit(allowed(u,H))
    check(!(d.asset_sn&&d.sku),'请一次只选择一种物资。')
    const key=d.sku?'sku':'asset_sn',value=d[key]||d.name
    if(value&&d.action_type!=='入库'){
      const matches=inventoryMatches(s,u,value)
      if(matches.length!==1)return clarify(route,key,'物资',matches.map(x=>({id:x.sn||x.id,name:x.name+' · '+(x.sn||x.id)})))
      const selected=matches[0]
      delete d.asset_sn
      delete d.sku
      d[selected.sn?'asset_sn':'sku']=selected.sn||selected.id
    }
    if(d.sku&&d.action_type==='归库'&&!d.project_id){
      const qty=Number(d.qty||1)
      const ids=new Set(scope.alloc.filter(x=>x.holder===u.id&&x.sku===d.sku&&x.qty-x.pending>=qty).map(x=>x.project_id))
      const choices=scope.projects.filter(p=>ids.has(p.id)).map(option)
      return {...clarify(route,'project_id','项目',choices),form:a,
        reply_to_user:choices.length?'请选择这批余料的关联项目。':'没有可退数量足够的项目，请核对本人领用量、待审归库量和本次退回数量。'}
    }
  }
  if(['withdraw','personal'].includes(a)&&d.apply_id){
    const own=scope.requests.filter(x=>x.by===u.id)
    if(!own.some(x=>x.id===d.apply_id)){
      if(scope.requests.some(x=>x.id===d.apply_id))permit(false)
      return clarify(route,'apply_id','本人申请')
    }
  }
  if(['goalPlan','flow','projectInfo','createReport','reportBuilder','exportSheet','comparePeriods','riskScan','businessHealth','inventoryAlert','billingReconcile','reminderDraft','reminderHistory'].includes(a)){
    if(d.project_ids?.length){
      check(!d.project_id&&!d.public_only,'多项目汇总请单独查询。')
      d.project_ids=[...new Set(d.project_ids.map(value=>{
        const projects=match(scope.projects,value,true)
        check(projects.length===1,'请核对选定项目的名称或编号。')
        return projects[0].id
      }))]
    }
  }
  if(a==='flow'){
    check(!d.entry_type||entryTypes.includes(d.entry_type),'请核对流水类型。')
    check(!d.public_only||!d.project_id,'公共费用和单项目流水请分别查询。')
    if(d.month)date(d.month+'-01')
    if(d.year)check(/^20\d\d$/.test(d.year),'请按 YYYY 填写年份。')
    check(!d.year||!d.month||d.month.startsWith(d.year+'-'),'请核对年份与月份。')
  }
  if(a==='exportSheet'&&d.kind)check(['attendance','expenses','finance','stock'].includes(d.kind),'请指定有效的导出类型。')
  if(a==='bulletin'&&d.type)check(['项目周报','考勤日报','考勤月报','资金月报'].includes(d.type),'请指定有效的报告类型。')
  if(projectTools.includes(a)&&!d.project_id)route.choiceSlot='project_id'
}
