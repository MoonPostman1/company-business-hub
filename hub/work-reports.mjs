import {B,H,S,allowed,check,day,hash,internal,lookup,permit,yuan} from './core.mjs'
import {closurePlan} from './goal-plan.mjs'
import {interval,inPeriod} from './business-input.mjs'
import {queryTools,periodTotals} from './agent-queries.mjs'

export const formats={pptx:'presentationml.presentation',docx:'wordprocessingml.document',xlsx:'spreadsheetml.sheet'}
import {managementTable} from './management.mjs'
export const topics=u=>['项目','物资','结项',...allowed(u,B,H,S)?['应收','项目综合']:[],...allowed(u,B,H)?['经营','管理']:[]]
const currency=v=>v==null?'—':v/100
export function reportFormat(q){
  if(/不要|不用|无需|先别|别生成|怎么做|不需要|不生成|取消/.test(q))return
  return /ppt|幻灯片|演示文稿/i.test(q)?'pptx':/word|docx|催款说明/i.test(q)?'docx':/excel|xlsx/i.test(q)?'xlsx':null
}
export function reportRequest(q){
  const format=reportFormat(q)
  if(!format||!/项目|设备|物资|经营|收支|回款|应收|尾款|催款|毛利|营收|公司成本|逾期|催收|到账/.test(q))return
  // A collection risk is one section of a project review, not the whole deliverable.
  const collection=/催款|回款|应收|尾款|逾期|催收/.test(q)
  const review=/项目(?:综合|汇报|报告|复盘|总结)|(?:实施|交付|现场|项目)(?:进度|进展)|设备(?:占用|使用)|(?:进度|进展).{0,12}设备|设备.{0,12}(?:进度|进展)/.test(q)
  const standalone=/(?:只|仅|单独)(?:需要|要|看|做|生成|导出)?(?:一份)?(?:催款|回款|应收|尾款)/.test(q)
  if(!collection&&review&&/进度|进展/.test(q)&&/设备|在途|物资/.test(q))return {format,topic:'项目',include_assets:true}
  if(collection&&review&&!standalone&&!/全公司|所有项目|全部项目/.test(q))return {format,topic:'项目综合'}
  return {format,topic:/经营|收支|毛利|营收|公司成本|到账/.test(q)||/回款/.test(q)&&/周|本月|个月|上月|年|季度|实收|流水/.test(q)&&!/逾期|应收|待收/.test(q)?'经营':collection?'应收':/设备|物资/.test(q)?'物资':'项目',
    .../逾期/.test(q)?{overdue_only:true}:{}}
}

// Keep the chat answer and every export format on the same, scoped snapshot.
function projectReview(project,ctx,range){
  check(project,'请选择要汇报的项目。')
  permit(allowed(ctx.u,B,H)||allowed(ctx.u,S)&&project.owner===ctx.u.id)
  const args={project_id:project.id},queryCtx={...ctx,q:''}
  const {project:p}=queryTools.projectInfo({...args,...range,include_progress:true},queryCtx)
  const {inventory:{assets}}=queryTools.inventory({...args,category:'assets',mine:false},queryCtx)
  const {receivables:bills}=queryTools.receivables({...args,include_pending_tail:true},queryCtx)
  ctx.observed.push({project_id:project.id,progress:p.progress,assets:assets.map(a=>a.sn),
    balances:bills.map(b=>({id:b.bill_id,value:b.outstanding}))})
  const received=project.plan.reduce((n,b)=>n+b.received,0)
  const sum=rows=>rows.reduce((n,b)=>n+b.outstanding,0)
  const pending=sum(bills.filter(b=>!b.due)),overdue=sum(bills.filter(b=>b.status==='已逾期'))
  const collected='实收 '+yuan(received)
  const stage=p.status+'，完成 '+p.progress+'%'
  const schedule=p.start&&p.end?p.start+' 至 '+p.end:'尚未排期'
  const progress=p.reports[0]?.note||'暂无现场汇报。'
  const device=a=>a.name+'（'+a.sn+'）'+a.status+(a.holder?'，责任人 '+a.holder:'')
  const statusCounts=new Map()
  for(const {status} of assets)statusCounts.set(status,(statusCounts.get(status)||0)+1)
  const equipmentSummary=Array.from(statusCounts,([status,n])=>status+' '+n+' 台').join('、')
  const occupancy=assets.length?'可见 '+assets.length+' 台。'+assets.slice(0,2).map(device).join('。')+(assets.length>2?'，其余见明细':''):'当前权限内未查到关联设备'
  const noPlan=internal(project)?'内部项目，无需回款':project.stage===7?'项目已终止，请核对结算记录':!project.plan.length?'尚未建立收款计划':''
  const risk=noPlan||[overdue?'已逾期 '+yuan(overdue):'暂无逾期',
    pending?'尾款 '+yuan(pending)+' 待验收激活':'',!bills.length?'无待收款项':''].filter(Boolean).join('，')
  const action=noPlan||(overdue?'优先跟进逾期款项，核对到账凭证和下一次付款时间。':
    pending?'确认验收时间，验收通过后跟进尾款到期日。':bills.length?'跟进最近一期应收，核对开票和付款安排。':'收款计划已结清。')
  const sections=[
    {name:'实施进度',metric:p.progress+'%',summary:p.status+'，项目经理 '+(p.manager||'待分配'),
      headline:stage,detail:progress,
      rows:[['项目经理',p.manager||'待分配'],['实施成员',p.members.join('、')||'待分配'],['计划工期',schedule],
        ...p.reports.map((r,i)=>[r.at.replace('T',' '),[r.by,r.percent+'%',i?r.note:'最新现场汇报'].filter(Boolean).join('  ·  ')])]},
    {name:'设备占用',metric:(assets.length||allowed(ctx.u,B,H))?assets.length+' 台':'—',summary:equipmentSummary||'无可见设备记录',
      headline:assets.length?'项目关联设备 '+assets.length+' 台':'当前权限内未查到关联设备',
      detail:equipmentSummary||'仅展示当前身份可见的项目设备。',
      rows:assets.map(a=>[a.sn,[a.name,a.status,a.holder||'责任人待登记'].join('  ·  ')])},
    {name:'回款风险',metric:noPlan?'—':yuan(sum(bills)),summary:noPlan||'待收合计 · '+(overdue?'存在逾期':pending?'尾款待验收':'暂无逾期'),
      headline:risk,detail:action,
      rows:noPlan?[['回款计划',noPlan]]:[['合同金额',yuan(project.contract)],['累计实收',yuan(received)],['待收合计',yuan(sum(bills))],
        ...bills.map(b=>[b.name,[yuan(b.outstanding),b.status,b.due&&'到期日 '+b.due,b.invoice].filter(Boolean).join('  ·  ')])]}
  ]
  const lines=['实施进度  '+stage+'。'+progress,'设备占用  '+occupancy+'。',
    '回款风险  '+(noPlan?'':collected+'，待收 '+yuan(sum(bills))+'。')+risk+'。'+(noPlan?'':action)]
  return {sections,lines,headers:['核对事项','项目明细','核对结果'],
    rows:sections.flatMap(s=>s.rows.length?s.rows.map(r=>[s.name,...r]):[[s.name,'设备台账',s.headline]])}
}

// Exports use the very same projections as chat, including sales ownership.
// The download request repeats the permission checks and the snapshot digest.
export function validateReportScope(input,scope){
  const {year,month,from,to,project_ids,project_id}=input
  check(!((from||to)&&(year||month))&&!(year&&month),'请只指定一个统计期间。')
  const result={}
  if(year||month||from||to){
    interval(input)
    if(year)result.year=String(year)
    if(month)result.month=month
    if(from)result.from=from
    if(to)result.to=to
  }
  if(project_id)lookup(scope.projects,project_id,'项目')
  if(project_ids){
    check(Array.isArray(project_ids)||typeof project_ids==='string','项目范围格式无效。')
    const ids=Array.isArray(project_ids)?project_ids:project_ids.split(',')
    check(!project_id&&ids.length&&ids.length<=30,'请核对要汇总的项目。')
    for(const id of ids)lookup(scope.projects,id,'项目')
    result.project_ids=[...new Set(ids)].join(',')
  }
  for(const k of ['overdue_only','risk_first','mine','public_only','unbilled_only','tail_only','include_pending_tail','include_assets'])
    if(input[k]===true||input[k]==='true')result[k]=true
  if(input.include_pending_tail===false||input.include_pending_tail==='false')result.include_pending_tail=false
  if(input.unit==='万元')result.unit='万元'
  for(const k of ['event','stage_filter','project_type','entry_type','category','holder','status','query','bill_id']){
    if(!input[k])continue
    check(typeof input[k]==='string'&&input[k].length<=80,'请核对报表筛选条件。')
    result[k]=input[k]
  }
  check(!result.public_only||!(project_id||project_ids),'请分别查询公共费用和项目流水。')
  return result
}
export const reportScope=validateReportScope

// Restrict the projection to human-readable headers, never arbitrary record keys.
const expenseColumns=['申请人','项目编号','日期','费用类型','金额（元）','发票代码','发票号码','抬头','状态','打款凭证','预警']
const flowColumns=['时间','项目编号','类型','金额（元）','摘要','经办人','来源编号']
const alias={金额:'金额（元）',报销金额:'金额（元）',费用日期:'日期',报销日期:'日期',费用类别:'费用类型',发票号:'发票号码',发票抬头:'抬头',单据状态:'状态',项目:'项目编号'}
export function sheetColumns(kind,chosen,q=''){
  const suffix=q.match(/(?:只要|只保留|只需要|只导出|仅导出|仅包含|仅保留|字段为|字段包括)[：:\s]*([^。？；;]+)/)?.[1]
  const explicit=suffix&&/、|列|字段|金额|日期|申请人|经办人|发票|项目编号/.test(suffix)&&!/^[上下本今昨那这].*(?:年|月|天|周|项目)/.test(suffix)
  if(!chosen&&!explicit)return
  const fields=explicit?suffix.replace(/(?:这|等)?[一二三四五六七八九十\d]*[个项]?列(?:字段)?$|(?:字段|即可)$/,'').split(/[，、,\s和与及]+/):
    Array.isArray(chosen)?chosen:typeof chosen==='string'?chosen.split(','):[]
  const allowed=kind==='expenses'?expenseColumns:kind==='finance'?flowColumns:[]
  check(allowed.length,'当前支持自选报销明细或逐笔收支字段。')
  const names=fields.filter(Boolean).map(x=>Object.hasOwn(alias,x)?alias[x]:x)
  check(names.length&&names.length<=allowed.length&&names.every(x=>allowed.includes(x)),
    '请从以下字段选择：'+allowed.join('、')+'。')
  return [...new Set(names)].join(',')
}
function unitInTenThousands(table){
  const change=text=>text.replace(/¥(-?[\d,]+\.\d\d)/g,(_,n)=>(Number(n.replaceAll(',',''))/10000).toLocaleString('zh-CN',{maximumFractionDigits:6})+' 万元')
  if(table.management)table.management=table.management.map(([k,v])=>[k,change(v)])
  table.lines=table.lines.map(change)
  table.rows=table.rows.map(row=>row.map((v,i)=>typeof v==='number'&&table.headers[i].includes('（元）')?v/10000:typeof v==='string'?change(v):v))
  table.headers=table.headers.map(v=>v.replace('（元）','（万元）'))
  for(const s of table.sections||[]){
    for(const k of ['summary','headline','detail','metric'])if(s[k])s[k]=change(s[k])
    s.rows=s.rows.map(row=>row.map(v=>typeof v==='string'?change(v):v))
  }
}
function closureTable(ids,ctx){
  check(ids?.length,'请先指定一项结项计划。')
  const {goalPlan:g}=closurePlan({project_ids:ids},ctx)
  const rows=g.projects.flatMap(p=>[
    [p.name,'当前阶段',p.status,p.progress+'%'],
    ...p.checks.map(x=>[p.name,x.label,x.state,x.detail]),
    ...p.tasks.map(t=>[p.name,t.title,t.status,t.assignee+' · 截止 '+t.due]),
    ...g.proposals.filter(r=>r.project_id===p.id).map(r=>[p.name,r.title,'建议交办',r.assignee_name+' · 尚未交办'])
  ])
  return {lines:[g.summary,'任务按核验记录列示，结项条件以项目台账为准。建议交办的事项尚未通知负责人。'],
    headers:['项目','检查或任务','核对结果','明细或责任人'],rows}
}

export function reportData(input,ctx){
  const {topic,project_id,format}=input,{u,now}=ctx
  const options=reportScope(input,ctx.scope)
  const range=interval(options)
  const selected=options.project_ids?.split(',')
  const scope=selected?{...ctx.scope,projects:ctx.scope.projects.filter(p=>selected.includes(p.id)),
    assets:ctx.scope.assets.filter(a=>selected.includes(a.project_id)),stock:[],
    alloc:ctx.scope.alloc.filter(a=>selected.includes(a.project_id))}:ctx.scope
  const observed=[]
  ctx={...ctx,scope,observed}
  permit(topics(u).includes(topic))
  check(Object.hasOwn(formats,format),'文件格式须为 PPT、Word 或 Excel。')
  const project=project_id?lookup(scope.projects,project_id,'项目'):null
  const params={...project?{project_id}:{all_projects:true},...range?{from:range.from,to:range.to}:{}}
  if(topic==='物资')check(!range,'物资报表仅支持当前快照，请去掉历史期间。')
  const title=(range?range.label+' · ':'')+(project?project.name+' · ':selected?(selected.length>3?selected.length+' 个项目':scope.projects.map(p=>p.name).join('、'))+' · ':'')+({管理:'公司管理汇报',结项:'结项处理计划',项目综合:'项目综合汇报',经营:'经营收支分析',项目:'项目进度汇报',应收:'应收跟进说明',物资:'设备与余料清单'})[topic]
  const table={title,asOf:day(now),source:'业务中台 · '+u.name+' 可见范围'}
  if(topic==='管理'){
    check(!project&&!selected&&!options.public_only&&!options.entry_type,'管理汇报按全公司汇总，单个项目请用项目综合汇报。')
    Object.assign(table,managementTable(ctx,range))
  }else if(topic==='结项'){
    check(!range,'结项计划按当前状态复核，请去掉统计期间。')
    Object.assign(table,closureTable(project?[project.id]:selected,ctx))
  }else if(topic==='项目综合'){
    if(selected){
      const parts=scope.projects.map(p=>projectReview(p,ctx,range))
      // Each line may be reordered by risk preference or split across slides.
      table.lines=parts.flatMap((r,i)=>r.lines.map(line=>scope.projects[i].name+' · '+line))
      table.headers=['项目',...parts[0].headers]
      table.rows=parts.flatMap((r,i)=>r.rows.map(values=>[scope.projects[i].name,...values]))
    }else Object.assign(table,projectReview(project,ctx,range))
    if(range)table.lines.unshift('现场汇报按期间筛选，设备、进度与应收按当前快照列示。')
  }else if(topic==='经营'&&(options.entry_type||options.public_only)){
    const events=scope.events.filter(e=>inPeriod(e.at,range)&&
      (options.public_only?!e.project_id:project?e.project_id===project.id:!selected||selected.includes(e.project_id))&&
      (!options.entry_type||e.type===options.entry_type)&&(!options.public_only||['耗材','维修','报销'].includes(e.type)))
    const totals=periodTotals(events)
    const label=options.entry_type||'公司公共费用'
    table.lines=[label+'流水共 '+events.length+' 笔，合计 '+yuan(events.reduce((n,e)=>n+e.amount,0))+'。']
    if(!options.entry_type)table.lines.push('公共费用支出 '+yuan(totals.total_expense)+'。')
    table.headers=['日期','项目','类型','金额（元）']
    table.rows=events.toSorted((a,b)=>b.at-a.at).map(e=>[day(e.at),scope.projects.find(p=>p.id===e.project_id)?.name||'公司公共费用',e.type,currency(e.amount)])
  }else if(topic==='经营'){
    const {flow:f}=queryTools.flow({...params,project_ids:selected},ctx)
    const items=project?[{name:project.name,...f}]:f.projects
    if(range){
      table.lines=['期间实收 '+yuan(f.received_amt)+'，实际现金支出 '+yuan(f.total_expense)+'，净现金流 '+yuan(f.net_cashflow)+'。',
        '项目成本 '+yuan(f.cost)+(project||selected?'':'，公共费用 '+yuan(f.public_expense))+'。按流水入账日期统计。']
      table.headers=['项目','实收（元）','已付报销（元）','耗材（元）','维修（元）','净现金流（元）']
      table.rows=items.map(p=>[p.name,...[p.received_amt,...Object.values(p.expense_breakdown),p.net_cashflow].map(currency)])
      if(!project&&!selected&&f.public_expense)table.rows.push(['公司公共费用',0,...Object.values(periodTotals(scope.events.filter(e=>!e.project_id&&inPeriod(e.at,range))).expense_breakdown).map(currency),currency(periodTotals(scope.events.filter(e=>!e.project_id&&inPeriod(e.at,range))).net_cashflow)])
    }else{
    table.lines=['累计实收 '+yuan(f.received_amt)+'，待收 '+yuan(f.outstanding)+'，其中待验收尾款 '+yuan(f.pending_tail)+'。',
      '项目成本 '+yuan(f.cost)+(project||selected?'':'，公共费用 '+yuan(f.public_expense))+'，净现金流 '+yuan(f.net_cashflow)+'。']
    table.headers=['项目','实收（元）','待收（元）','成本（元）','预计毛利（元）']
    table.rows=items.map(p=>[p.name,...[p.received_amt,p.outstanding,p.cost,p.gross].map(currency)])
    }
  }else if(topic==='应收'){
    if(!allowed(u,B,H)&&(project||selected))permit((project?[project]:scope.projects).every(p=>p.owner===u.id))
    const {receivables:items,reply_to_user}=queryTools.receivables({...params,unbilled_only:options.unbilled_only,tail_only:options.tail_only,bill_id:options.bill_id,overdue_only:!!options.overdue_only,include_pending_tail:!range&&(options.include_pending_tail??true)},ctx)
    const due=items.filter(x=>x.status==='已逾期')
    table.lines=[reply_to_user,due.length?'请优先核对 '+due.length+' 笔逾期款项的到账情况，登记跟进结果。':'暂无逾期节点。未验收尾款单列。']
    if(range)table.lines.unshift('按应收到期日筛选，未激活尾款不在本表内。')
    table.headers=['项目','期次','待收（元）','到期日','状态','开票','销售','最近催收']
    table.rows=items.map(x=>[x.project,x.name,currency(x.outstanding),x.due||'—',x.status,x.invoice,x.owner||'待分配',x.followups[0]?[x.followups[0].at,x.followups[0].note].join(' '):'无记录'])
  }else if(topic==='物资'){
    const {inventory:i}=queryTools.inventory({...params,category:options.category||'all',mine:!!options.mine,holder:options.holder,status:options.status,query:options.query},{...ctx,q:''})
    table.lines=['设备 '+i.assets.length+' 台，耗材库存 '+i.stock.length+' 项，项目净领用 '+i.alloc.length+' 项。','可退数量已扣除待审归库量，实际剩余以清点为准。']
    table.headers=['编号','名称','项目','责任人','状态或数量']
    table.rows=[...i.assets.map(x=>[x.sn,x.name,x.project||'—',x.holder||'—',x.status]),
      ...i.stock.map(x=>[x.sku,x.name,'库存','—','可领 '+x.available]),...i.alloc.map(x=>[x.sku,x.name,x.project,x.holder,'可退 '+x.returnable])]
  }else{
    const result=queryTools.projectInfo({...params,mine:!!options.mine,event:options.event,stage_filter:options.stage_filter,project_type:options.project_type},{...ctx,q:''})
    const items=project?[result.project]:result.projects
    table.lines=project?[project.status+'，进度 '+project.progress+'%，在途设备 '+result.project.assets.length+' 台。',
      ...result.project.reports.map(x=>x.at+'  '+x.by+'  '+x.note)]:[result.reply_to_user]
    if(range&&!options.event)table.lines.unshift('现场记录按期间筛选，项目阶段与进度为当前快照。')
    table.headers=['项目','阶段','进度','项目经理','计划完工']
    table.rows=items.map(x=>[x.name,x.status,x.progress+'%',x.manager||'待分配',x.end||'未排期'])
    if(options.event){
      table.headers.push(options.event+'日')
      for(const [i,p] of items.entries())table.rows[i].push((options.event==='验收'?p.accepted:p.closed)||'—')
    }
    if(options.include_assets){
      table.headers.push('当前在途设备')
      for(const [i,p] of items.entries()){
        const {inventory}=queryTools.inventory({project_id:p.id,category:'assets',mine:false},{...ctx,q:''})
        table.rows[i].push(inventory.assets.map(a=>[a.sn,a.name,a.status,a.holder].filter(Boolean).join(' · ')).join(' / ')||'无可见设备')
      }
    }
    if(range){
      table.headers.push('期间现场汇报')
      for(const [i,p] of items.entries()){
        const notes=scope.progress.filter(x=>x.project_id===p.id&&inPeriod(x.at,range)).sort((a,b)=>b.at-a.at)
        table.rows[i].push(notes.map(x=>day(x.at)+' '+x.percent+'% '+x.note).join(' / ')||'无记录')
      }
    }
  }
  // The printed date is decorative. A changed due status or a changed roster
  // still changes the rendered content and invalidates the download.
  if(options.risk_first){
    if(topic==='经营'&&!options.public_only&&!options.entry_type){
      const {receivables:due}=queryTools.receivables({project_id,overdue_only:true},ctx)
      table.lines.unshift('截至 '+day(now)+' 的回款风险 · '+(due.length?due.length+' 笔逾期，应收 '+yuan(due.reduce((n,x)=>n+x.outstanding,0)):'暂无逾期款项')+'。')
    }
    if(table.sections)table.sections.sort((a,b)=>Number(b.name==='回款风险')-Number(a.name==='回款风险'))
    table.lines.sort((a,b)=>Number(/风险|优先|逾期/.test(b))-Number(/风险|优先|逾期/.test(a)))
  }
  if(options.unit==='万元')unitInTenThousands(table)
  const {asOf,...contents}=table
  const rev=hash(JSON.stringify([u.id,topic,project_id||'',format,contents,...Object.keys(options).length?[options]:[]]))
  return {table,observed,download:{kind:'report',format,topic,...project?{project_id}:{},...options,rev}}
}

// Store monetary cells as numbers in the workbook so filters and sums work.
export function managementCells(row){
  return row.map((v,i)=>i>=3&&typeof v==='string'&&/^(?:¥-?[\d,.]+|-?[\d,.]+ 万元)$/.test(v)?
    Number(v.replace(/[¥,]/g,'').replace(' 万元','')):v)
}
export async function renderReport({title,asOf,source,lines,headers,rows,sections,management,notes=[]},format){
  const caption=asOf+'    /    '+source
  const data=rows.length?rows:[headers.map((_,i)=>i?'—':'暂无明细')]
  if(format==='xlsx'){
    const {default:Excel}=await import('exceljs')
    const book=new Excel.Workbook(),sheet=book.addWorksheet('业务汇报',{views:[{state:'frozen',ySplit:2}]})
    book.creator='LZX Work'
    sheet.addRow([title,...headers.slice(1).map(()=>null)])
    sheet.mergeCells(1,1,1,headers.length)
    sheet.addRow(headers)
    for(const row of data)sheet.addRow(management?managementCells(row):row)
    sheet.columns.forEach((col,i)=>{
      col.width=management?[30,16,10,21,21,19][i]:sections?[17,26,66][i]:i===0?36:22
      if(headers[i].includes('万元'))col.numFmt='#,##0.00####'
      else if(headers[i].includes('元'))col.numFmt='#,##0.00;[Red](#,##0.00);0.00'
    })
    for(const i of [1,2]){
      const row=sheet.getRow(i)
      row.height=i===1?30:23
      row.font={bold:true,color:{argb:'FFFFFFFF'},size:i===1?15:11}
      row.fill={type:'pattern',pattern:'solid',fgColor:{argb:i===1?'FF123337':'FF097965'}}
    }
    if(management){
      sheet.pageSetup={orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0}
      for(let i=3;i<=data.length+2;i++){
        const row=sheet.getRow(i)
        row.height=Math.max(23,19*Math.ceil(String(row.getCell(1).value).length/14))
        row.alignment={vertical:'middle',wrapText:true}
        if(i%2===0)row.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFF0F7F5'}}
        if(row.getCell(6).value>0)row.getCell(6).font={bold:true,color:{argb:'FFAB451C'}}
      }
    }
    if(sections)for(let i=3;i<=data.length+2;i++){
      const row=sheet.getRow(i)
      row.alignment={wrapText:true,vertical:'middle'}
      row.height=22*Math.ceil(String(row.getCell(3).value).length/32)
    }
    sheet.autoFilter={from:{row:2,column:1},to:{row:management?data.length+2:2,column:headers.length}}
    for(const text of [...lines,caption]){
      const row=sheet.addRow([text])
      sheet.mergeCells(row.number,1,row.number,headers.length)
      row.alignment={wrapText:true,vertical:'middle'}
      row.height=24*Math.ceil(text.length/48)
    }
    return Buffer.from(await book.xlsx.writeBuffer())
  }
  if(format==='docx'){
    const {Document,Packer,Paragraph,TextRun,Table,TableRow,TableCell,WidthType}=await import('docx')
    const para=(text,bold=false,size=22,color='163739')=>new Paragraph({spacing:{before:90,after:110},
      children:[new TextRun({text:String(text),bold,color,size})]})
    const body=[para('LZX Work    /    '+caption,false,19,'087967'),para(title,true,36),...lines.map(t=>para(t)),
      new Table({width:{size:100,type:WidthType.PERCENTAGE},rows:[headers,...data].map((row,i)=>new TableRow({
        tableHeader:i===0,children:row.map(cell=>new TableCell({shading:{fill:i?i%2?'F0F7F5':'FFFFFF':'15514D'},
          margins:{left:90,right:90},children:[para(cell,!i,19,i?'163739':'FFFFFF')]}))}))})]
    return Packer.toBuffer(new Document({creator:'LZX Work',title,sections:[{children:body}]}))
  }
  const {default:Presentation}=await import('pptxgenjs')
  const ppt=new Presentation()
  ppt.layout='LAYOUT_WIDE'
  ppt.author='LZX Work'
  const fontFace='PingFang SC'
  function slide(heading){
    const s=ppt.addSlide()
    s.addNotes([caption,...notes])
    s.background={color:'F3F8F6'}
    s.addText(heading,{x:.65,y:.52,w:12,h:.75,fontFace,fontSize:28,bold:true,color:'123337',margin:0,fit:'shrink'})
    s.addText('LZX Work     /     '+caption,{x:.65,y:6.88,w:12,h:.32,fontFace,fontSize:11,color:'537871',margin:0})
    return s
  }
  if(sections){
    const cover=ppt.addSlide()
    const put=(page,text,x,y,w,h,size,extra={})=>page.addText(text,{x,y,w,h,fontFace,fontSize:size,
      margin:0,color:'123337',valign:'middle',fit:'shrink',...extra})
    cover.background={color:'103536'}
    cover.addNotes([caption,...lines])
    put(cover,'LZX Work    /    项目管理',.7,.55,8,.37,14,{color:'83E2C1',bold:true})
    put(cover,asOf,9.7,.55,2.9,.37,14,{align:'right',color:'C5E4DB'})
    put(cover,title,.7,1.22,12,.86,34,{bold:true,color:'FFFFFF'})
    sections.forEach(({name,metric,summary},i)=>{
      const x=.7+4.06*i
      put(cover,name,x,2.94,3.83,.36,16,{color:'83E2C1'})
      put(cover,metric,x,3.46,3.88,.79,metric.length>9?29:36,{color:'FFFFFF',bold:true})
      put(cover,summary,x,4.48,3.9,.54,14,{color:'D2EBE3'})
    })
    put(cover,sections.find(s=>s.name==='回款风险').detail,.7,5.61,11.9,.83,18,{bold:true,color:'103536',fill:{color:'BDF1DF'},margin:[14,0,14,0]})
    put(cover,source,.7,6.86,12,.3,11,{color:'ABD0C5'})
    for(const [index,part] of sections.entries()){
      // Keep each topic on its own slide, including empty equipment lists.
      const records=part.rows.length?part.rows:[['设备台账','当前没有匹配的记录']]
      for(let i=0;i<records.length;i+=5){
        const s=slide('0'+(index+1)+'    '+part.name+(i?'（续）':''))
        put(s,title,6.9,.66,5.7,.48,13,{color:'537871',align:'right'})
        put(s,part.headline,.65,1.62,12,.69,24,{color:'087965',bold:true})
        put(s,part.detail,.65,2.42,12,.67,16)
        const batch=records.slice(i,i+5),height=Math.min(1.08,3.29/batch.length)
        batch.forEach(([label,value],j)=>{
          const y=3.38+height*j,h=height-.045
          put(s,label,.65,y,3.04,h,14,{bold:true,color:'FFFFFF',fill:{color:'165852'},margin:[10,0,10,0]})
          put(s,value,3.69,y,8.96,h,15,{fill:{color:j%2?'E1F1EB':'FFFFFF'},margin:[10,0,10,0]})
        })
      }
    }
    return Buffer.from(await ppt.write({outputType:'nodebuffer'}))
  }
  if(management){
    const cover=ppt.addSlide()
    cover.background={color:'103536'}
    cover.addNotes([caption,...lines])
    const put=(text,x,y,w,h,fontSize,options={})=>cover.addText(text,{x,y,w,h,fontFace,fontSize,
      margin:0,color:'FFFFFF',valign:'middle',fit:'shrink',...options})
    put('LZX Work    /    经营概览',.68,.43,7,.32,13,{color:'86E2C2',bold:true})
    put(asOf+'   ·   北京时间',8.1,.43,4.5,.32,12,{color:'BBD7D4',align:'right'})
    put(title,.66,.90,12,.70,30,{bold:true})
    management.forEach(([key,value],i)=>{
      const left=.68+3.04*i
      put(key,left,1.98,2.85,.35,13,{color:'A6D7CD'})
      put(value,left,2.36,2.9,.63,value.length>14?17:22,{bold:true,color:i===2&&parseFloat(value.replace(/[¥,]/g,''))>0?'FFCF8B':'FFFFFF'})
    })
    cover.addShape(ppt.ShapeType.line,{x:.69,y:3.26,w:11.92,h:0,line:{color:'3F6865',width:1}})
    lines.filter(v=>!v.startsWith('管理建议')).forEach((v,i)=>put(v,.70,3.49+i*.61,11.91,.56,15,{color:'D3EAE5'}))
    cover.addShape(ppt.ShapeType.rect,{x:.67,y:5.57,w:11.98,h:.91,fill:{color:'B9F1DE'},line:{transparency:100}})
    put(lines.find(v=>v.startsWith('管理建议')),.91,5.61,11.48,.83,16,{color:'103536',bold:true})
    put(source+'    /    入账流水、应收计划、审批与设备台账',.69,6.85,12,.32,11,{color:'A4C9C3'})
  }else for(let start=0;start<lines.length;start+=3){
    const cover=slide(title)
    lines.slice(start,start+3).forEach((text,i)=>cover.addText(text,{x:.65,y:1.65+1.5*i,w:12,h:1.25,fontFace,fontSize:19,
      color:i?'153E3B':'FFFFFF',fill:{color:i?'E0F0EB':'087965'},margin:.21,fit:'shrink'}))
  }
  for(let i=0;i<data.length;i+=7){
    const s=slide(title+(management?'  /  未结项目':'  /  明细 ')+(data.length>7||!management?1+i/7:''))
    const content=[headers,...data.slice(i,i+7)].map((row,j)=>row.map(value=>({text:String(value),
      options:{bold:!j,color:j?'14383A':'FFFFFF',fill:{color:j?j%2?'FFFFFF':'E3F0EC':'15514D'}}})))
    if(management)s.addText('明细列示当前未结项目。首页的期间收支包含已结项目和公司公共费用。',{x:.66,y:1.29,w:12,h:.32,fontSize:12,fontFace,color:'537871',margin:0})
    s.addTable(content,{x:.65,y:management?1.88:1.62,w:12,colW:management?[3.25,1.35,1,2.1,2.15,2.15]:[3.5,...headers.slice(1).map(()=>8.5/(headers.length-1))],rowH:.57,
      fontFace,fontSize:13,margin:.08,valign:'middle',border:{pt:.6,color:'DBE9E7'},autoPage:true})
  }
  return Buffer.from(await ppt.write({outputType:'nodebuffer'}))
}
