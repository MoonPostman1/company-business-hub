// Work 2.0 trip workflow for the local conversational workspace. Only this
// module sees the OA client. A model never receives its data or credentials.
import {documentIssuer,reference} from './oa/issuer.js'
import {invoiceArchive,statisticsService} from './travel-desk.mjs'
import {randomUUID} from 'node:crypto'
import {workRoot,officeService} from './installation.mjs'
import {join,basename,extname} from 'node:path'
import {mkdir,readFile} from 'node:fs/promises'
import {cn,check,permit,hash} from './core.mjs'
import {connectOA} from './oa/oa-client.js'
import {claimTurn} from './claim-flow.mjs'
import {recheckClaim} from './claim-review.mjs'
import {travelDocument,financeDocuments} from './oa/receipts.js'
import {LiveOA,writeGuard} from './oa/live.js'
import {Ledger,digest} from './oa/oa-ledger.js'
import {expense,isTrip,readOwner,ownDetail,requireFact,summary,SafetyStop,submit,withdraw} from './oa/oa-records.js'
import {tripPlan,tripReview,tripSignature,estimate,labels,policyFor} from './oa/trip.js'
import {today} from './oa/expense.js'
import {buildTripFiles,noteFor} from './oa/trip-files.js'
import {parseTrip,targetNeeded,tripIntent,cityIn,asksRate} from './travel-input.mjs'
import {TripRecovery,overlaps,routeLabel,lookupTrip,restoreTrip} from './trip-recovery.mjs'

const number=/TR-\d{8}-\d{3,}/i
const active=r=>r.form_code==='TRIP'&&['审批中','已通过'].includes(r.status)
const sameCity=(a,b)=>a?.trim().replace(/市$/,'')===b?.trim().replace(/市$/,'')
const sameRoute=(d,x)=>sameCity(d.destination,x.destination)&&d.start_date===x.start_date&&d.end_date===x.end_date
const fingerprint=d=>digest([d.application_no,d.submitted_at,d.status,d.amount,d.data])
const clean=s=>String(s??'').replace(/[\u0000-\u001f\u202a-\u202e]/g,' ').slice(0,300)
const formatError=e=>e instanceof SafetyStop?e.message:'暂时无法核实 OA 或差旅制度。请检查连接后再试，本次未提交。'
const answer=(phase,reply_to_user,props={})=>({action:'travel',intent:'travel',mode:'local',permission_passed:true,missing_slots:[],need_human_confirm:false,
  reply_to_user,trip:{phase,...props}})
const cancel=/^(?:放弃|取消|算了|不用了|别提交|不要提交|停止|拒绝|不提交|不同意)(?:这次|本次)?(?:草稿|办理|申请|授权|出差申请|差旅报销|报销|操作|提交|撤回)?[!！。]*$/
const agree=/^(?:提交|同意|确认|继续|核对无误|确认办理|确认提交|确认提交出差申请|确认提交差旅报销|确认提交报销|提交报销|提交出差申请|确认撤回)(?:\s*[vV](\d+))?[。！!]*$/
const docRef=d=>({no:d.application_no,status:d.status,title:d.title,amount:d.amount,trip_no:d.trip_no,destination:d.data?.destination??d.destination,
  dates:d.data?d.data.start_date+' 至 '+d.data.end_date:d.dates,submitted:d.submitted_at})
function details(d){
  const info=summary(d)
  return {...docRef(d),...info,data:Object.fromEntries(Object.keys(labels).filter(k=>d.data?.[k]!=null).map(k=>[k,clean(d.data[k])])),
    approval_flow:info.approval_flow.map((n,i)=>({...n,comment:clean(d.approval_flow[i].意见)})),withdraw_reason:clean(d.withdraw_reason)}
}
function budgetView(r){
  const policy=r.policy?.source?{...r.policy,source:{...r.policy.source,number:reference(r.policy.source.number)}}:r.policy
  return {origin:r.origin,days:r.days,data:r.data,budget:r.budget,policy,expected:r.expected,over:r.over}
}
function question(r,x){
  const missing=r.missing.map(k=>k.split('（')[0])
  if(targetNeeded(x))missing.unshift('拜访对象')
  if(!missing.length&&!r.errors.length)return
  const outline=[x.start_date&&x.end_date?x.start_date+' 至 '+x.end_date:x.start_date||x.end_date,
    x.destination&&r.origin+' → '+x.destination,x.purpose,x.visit_target,x.transport_mode].filter(Boolean).join(' · ')
  const ask={拜访对象:'要见的客户或单位名称',目的地:'目的城市',出发日期:'哪天出发',返回日期:'哪天回来或去几天',事由:'去做什么',交通方式:'往返交通方式',
    超标说明:'住宿超标原因（也可以说“按标准住宿”）',往返交通预算:'往返交通预计总额（制度未提供这条线路的参考价）'}
  const line=missing.length?'请补充'+missing.map(k=>ask[k]||k).join('、')+'。':''
  const reply=[outline,...r.errors,line,!outline&&'例如“下周一到周三去上海拜访海川智造，坐高铁”。'].filter(Boolean).join('\n')
  const opts=missing.includes('交通方式')?['飞机经济舱','高铁二等座','自行填写']:missing.includes('超标说明')?['按标准住宿']:[]
  const out=answer('input',reply,{options:opts,...(r.budget?{review:budgetView(r)}:{})})
  out.missing_slots=missing
  return out
}

// Validate the local account on every connection, including both checks on
// either side of the approval dialog. Only the bound personal workspace uses
// the local OA connection. A different demo role cannot operate as this user.
function scopedClient(client,u,actor,mark,kind){
  async function fetchDetail(no){
    const d=await client.detail(no)
    if(kind==='claim'&&d?.form_code===expense){
      const ref=d.trip_no||d.data?.trip_no
      requireFact(isTrip(ref)&&(!d.data?.trip_no||d.data.trip_no===ref),'报销单关联行程不一致，已暂停。')
      d.trip_no=ref
    }
    return d
  }
  return {...client,identity:async()=>{
    const me=await client.identity()
    requireFact(me?.工号&&me.姓名===u.name&&me.部门===u.dept&&(!actor.employee||me.工号===actor.employee),
      '当前登录人与 OA 身份不一致，已暂停差旅办理。请核对个人账号。')
    actor.employee=me.工号
    actor.profile={name:me.姓名,employee:me.工号,dept:me.部门,grade:me.职级,base:me.常驻城市}
    mark('whoami','核实本人身份')
    return me
  },list:async()=>{
    const list=await client.list()
    requireFact(Array.isArray(list?.applications)&&list.count===list.applications.length&&!list.truncated&&!list.has_more,'未取得完整的本人申请列表，请稍后重查。')
    for(const row of list.applications.filter(r=>r.form_code==='TRIP')){
      requireFact(['审批中','已通过','已撤回','已驳回'].includes(row.status)&&/^TR-\d{8}-\d{3,}$/.test(row.application_no),'有出差单的状态或编号无法确认，已暂停。')
      if(!active(row))continue
      const dates=String(row.dates||'').match(/\d{4}-\d\d-\d\d/g)
      if(!row.destination||dates?.length!==2){
        const d=await ownDetail(client,list.applications,row.application_no)
        requireFact(d.data?.destination&&d.data.start_date&&d.data.end_date,'有出差单的行程无法核对。')
        row.destination=d.data.destination
        row.dates=d.data.start_date+' 至 '+d.data.end_date
      }else row.dates=dates.join(' 至 ')
    }
    if(kind==='claim')for(const row of list.applications.filter(r=>r.form_code===expense&&!r.trip_no)){
      const d=await fetchDetail(row.application_no)
      requireFact(d.application_no===row.application_no&&d.form_code===expense&&d.status===row.status&&d.amount===row.amount,'无法核对报销单关联行程。')
      row.trip_no=d.trip_no
    }
    mark('list_my_applications','读取本人单据')
    return list
  },detail:async no=>{
    const d=await fetchDetail(no)
    mark('get_application','核对原单及审批节点')
    return d
  },tripSchema:async()=>{
    const schema=await client.tripSchema()
    mark('get_form_schema','读取 OA 出差表单')
    return schema
  }}
}

export async function configuredTravel(env){
  const oa=officeService(env,'OA')
  if(!oa?.uid||!officeService(env,'KB'))return
  const base=workRoot()
  const dir=join(base,'1.0/live')
  let ledger,recovery
  try{await mkdir(dir,{mode:0o700,recursive:true});ledger=new Ledger(join(dir,'oa.sqlite'))}catch{/* keep read access */}
  if(ledger)try{recovery=new TripRecovery(join(dir,'pending-trips.sqlite'))}catch{/* in-memory only */}
  return travelService({uid:oa.uid,origin:oa.origin,ledger,recovery,archive:invoiceArchive(join(base,'1.0/invoices/receipts.sqlite'),oa.key),connect:signal=>connectOA(signal,env),reader:signal=>travelDocument(signal,env),finance:signal=>financeDocuments(signal,env),
    guard:tool=>writeGuard(join(base,'dependencies/yunfan-write-guard/index.js'),tool)})
}
export function travelService(config){
  const uid=config.uid
  check(uid,'请先绑定个人差旅账号。')
  const recovery=config.recovery??new TripRecovery()
  return {uid,origin:config.origin,archive:config.archive,statistics:statisticsService(config.connect),close:()=>{config.ledger?.close();recovery.close()},wants:tripIntent,
    create(session,thread,u,kind='trip'){
      permit(u.id===uid)
      return new TravelThread(session,thread,u,{...config,recovery},kind)
    },
    async file(session,id){
      const file=session.tripFiles?.get(id)
      permit(session.user===uid&&file&&file.expires>Date.now())
      if(file.bytes)return file
      const bytes=await readFile(file.path)
      check(hash(bytes)===file.hash,'文件已变化，请在原单中重新生成。',409)
      return {bytes,name:basename(file.path),type:extname(file.path)==='.xlsx'?'spreadsheetml.sheet':'wordprocessingml.document'}
    }}
}

class TravelThread {
  constructor(session,thread,u,config,kind){
    this.kind=kind
    this.session=session
    this.thread=thread.id
    this.config=config
    this.actor={}
    this.input={}
    this.missing=[]
    this.version=0
    this.connect=async signal=>scopedClient(await config.connect(signal),u,this.actor,(...args)=>this.mark(...args),kind)
    this.gate=new LiveOA(thread.id,config.ledger,(_,e)=>{
      if(e.action==='sending')this.mark(e.operation,e.operation===submit?(kind==='claim'?'提交差旅报销':'发起出差申请'):'发起撤回','已发出')
    },this.connect)
    if(kind==='trip')this.gate.recovery=config.recovery
    this.gate.guard=async tool=>{
      try{await config.guard(tool)}catch{throw new SafetyStop('写入保护不可用，已暂停提交和撤回。仍可查询与准备材料。')}
    }
    this.gate.tripReader=async signal=>{
      const doc=await config.reader(signal)
      this.mark('weknora_read_document','读取现行差旅制度')
      return doc
    }
    this.gate.tripFiles=config.files||buildTripFiles
    if(kind==='claim')this.gate.expenseCheck=(...args)=>recheckClaim(this,...args)
  }
  mark(tool,label,status='已完成'){
    if(!this.trace.some(x=>x.tool===tool))this.trace.push({tool,label,status})
  }
  close(){
    this.grant?.resolve('cancelled')
    this.grant=null
    this.gate.invalidate()
  }
  async attachments(result){
    const links=[]
    try{
      const entries=this.session.tripFiles??=new Map()
      for(const path of result.paths){
        const id=randomUUID(),checksum=hash(await readFile(path))
        entries.set(id,{path,hash:checksum,expires:Date.now()+8*3600000})
        links.push({name:basename(path),id})
      }
      while(entries.size>200)entries.delete(entries.keys().next().value)
      this.mark('files','生成并校验办公文件')
    }catch{this.mark('files','生成并校验办公文件','失败')}
    return links
  }
  output(data){
    this.phase=data.trip.phase
    data.trace=this.trace
    data.trip.kind=this.kind
    if(this.kind==='claim'&&this.groups?.size&&!data.trip.trips&&this.phase!=='authorize')
      data.trip.trips=[...this.groups].filter(([no])=>no!==this.selected).map(([no,items])=>({no,count:items.length}))
    data.trip.profile=this.actor.profile
    data.trip.turn=this.turnId=randomUUID()
    data.trip.at=cn(Date.now()).replace('T',' ')
    if(this.mode){data.mode=this.mode;data.provider=this.provider}
    if(this.mode==='fallback')data.notice='模型暂时不可用，已改用本地规则提取。请核对行程。'
    return data
  }
  async run(q,model,files=[]){
    this.trace=[]
    this.mode=null
    this.provider=model.provider
    const gate=this.gate
    const lookup=this.kind==='trip'&&q.match(lookupTrip)
    const restoring=this.kind==='trip'&&q===restoreTrip
    const checkWithdrawal=this.kind==='trip'&&q.match(/^查询撤回结果\s*(TR-\d{8}-\d+)$/i)
    const ticket=restoring&&this.phase==='unknown'&&this.recheck
    this.recheck=null
    if(this.kind==='claim'&&this.retryInput&&q==='重试识别结果'&&!files.length){
      ;({q,files}=this.retryInput)
    }
    this.retryInput=null
    if(this.phase==='authorize'){
      this.close()
      if(agree.test(q)||q==='允许一次')return this.output(answer('stopped','授权已关闭，未写入 OA。请重新核对后在授权卡操作。'))
    }
    if(!files.length&&(cancel.test(q)||/^不沿用[。！!]*$/.test(q))){
      this.close();this.groups=null;this.waiting=null;this.selected=null;this.input={};this.missing=[];this.pendingDays=null;this.candidates=null;this.withdrawNo=null
      return this.output(answer('cancelled','已取消操作，本轮没有提交或撤回单据。'))
    }
    try{
      const ok=!files.length&&q.match(agree)
      if(ok&&['review','withdrawReview'].includes(this.phase)){
        requireFact(!(q.includes('出差申请')&&this.kind==='claim'||q.includes('报销')&&this.kind!=='claim'),'请重新核对要提交的单据类型。')
        const plan=gate.plan
        requireFact(plan&&(!ok[1]||Number(ok[1])===plan.version),'当前版本已经失效，请重新核对。')
        requireFact(!(q.includes('撤回')&&plan.op!==withdraw||q.includes('提交')&&plan.op!==submit),'办理类型不一致，请先核对本次操作。')
        return this.output(await this.requestGrant(plan))
      }
      gate.invalidate()
      if(/(?:代办|代替|替别人|帮别人|帮同事|替同事|帮[\p{Script=Han}]{2,4}(?:申请|提交)出差|以.+名义|冒用|跳过(?:授权|确认)|绕过)/u.test(q)&&!/^帮我(?:申请|提交)/.test(q))
        return this.output(answer('stopped','只能为当前 OA 本人办理，提交和撤回都需要本人核对并单独授权。'))
      if(/(?:帮我|顺便|直接|代我|预|帮忙)订(?:好)?(?:酒店|票|机票|房|车票)/.test(q))
        return this.output(answer('stopped','我可以准备出差申请和预算，不能预订机票或酒店。没有下单。'))
      if(this.kind==='claim'){
        if(ok)return this.output(answer('input','请先补齐并核对本次差旅报销明细。单独发送“重新核对”可查看草稿。'))
        return this.output(await claimTurn(this,q,model,files,answer))
      }
      const ids=[...new Set((q.match(/TR-\d{8}-\d{3,}/gi)||[]).map(x=>x.toUpperCase()))]
      requireFact(ids.length<=1,'请一次选择一张本人出差单。')
      if(/TR-/i.test(q))requireFact(ids.length===1,'请核对出差单号。')
      const ordinal=q.match(/^(?:沿用|选)?第?([一二三四五六七八九1-9])(?:个|张|笔)?$/)
      const idx=ordinal&&((+ordinal[1]||'零一二三四五六七八九'.indexOf(ordinal[1]))-1)
      const use=/^(?:同意)?(?:沿用|用原单|用这张|就用这张|使用原单|使用已有)/.test(q)||(ok||ordinal)&&this.phase==='reuse'
      const rebuild=/重新生成|补生成|重做文件|生成行程单|生成出差文件/.test(q)
      const wantWithdraw=/撤回/.test(q)&&!/已撤回|查看|查询/.test(q)||this.phase==='withdrawReason'&&!ids.length&&!/出差申请|查询|进度/.test(q)
      const list=/我的出差(?:单|申请)|我的差旅|出差申请列表|查(?:询|看|一下)?.{0,5}出差(?:申请|单)|出差记录|有哪些出差/.test(q)
      const progress=/进度|状态|到谁|谁批|谁审批|到哪|原单|单据详情|审批情况|审批意见|查询结果/.test(q)
      const selected=this.phase==='pick'&&ordinal&&this.options?.[idx]
      if(ok&&!use)return this.output(answer('input','还没有可授权的核对稿，请补充行程或说“重新核对”。'))
      const signal=AbortSignal.timeout(45000)
      const client=await this.connect(signal)
      if(asksRate(q,this.phase)||this.phase==='policy'&&cityIn(q)&&q.length<7){
        const me=await client.identity()
        const city=cityIn(q)||this.input.destination||this.rateCity
        if(!city)return this.output(answer('policy','要查哪个城市的住宿标准？'))
        const doc=await gate.tripReader(signal)
        const grades=new Set([me.职级,...(q.toUpperCase().match(/P\d+/g)||[])])
        const limits=[...grades].map(g=>g+' 每晚 '+policyFor(doc,g,me.常驻城市,city,'飞机',today()).limit+' 元')
        this.rateCity=city
        const revision=documentIssuer(doc.text,12)?'现行表已纳入一线城市住宿调整，按对应职级档执行。':''
        return this.output(answer('policy',city+'住宿标准（本人 '+me.职级+'）\n'+limits.join('，')+'。\n依据《'+doc.source.title+'》'+reference(doc.source.number)+'第四条。'+revision,
          {options:this.input.destination?['重新核对']:[]}))
      }
      const owner=await readOwner(client)
      if(lookup||restoring||checkWithdrawal){
        requireFact(gate.ledger,'本机操作记录暂不可读取，请先查看我的出差单。')
        const pending=gate.recovery.list(gate.ledger,owner.me.工号)
        const current=gate.unresolved?.employee===owner.me.工号?gate.unresolved:null
        const op=checkWithdrawal?withdraw:(lookup?.[1]||restoring||q==='核实上次出差申请')?submit:current?.op||submit
        const no=checkWithdrawal?.[1].toUpperCase()||lookup?.[1]||(op===current?.op&&current.no)||(pending.length===1?pending[0].no:null)
        if(!no){
          if(pending.length)return this.output(answer('pick','有多次出差申请需要核实，请选择行程。',{
            pending:pending.map(p=>({label:routeLabel(p.input),query:'查询提交结果 '+p.no}))}))
          return this.output(answer('stopped','没有找到本人待核实的出差申请。可查看我的出差单，按单号查询审批进度。'))
        }
        const saved=pending.find(p=>p.no===no)
        const outcome=await gate.reconcile(client,owner,op,no)
        if(outcome.state==='unknown')gate.unresolved={employee:owner.me.工号,op,no}
        if(!ticket||ticket.attempt!==outcome.attempt||ticket.no!==no||!saved?.missing||
          saved.claim.attempt!==ticket.attempt||!outcome.canRecheck)
          return this.output(await this.afterWrite(outcome,op,owner))
        // The ticket came from an earlier, successful read in this conversation.
        // Recompute from the original fields without involving a model or grant.
        this.input=saved.input
        this.missing=[]
        this.pendingDays=null
        this.lastNo=null
        this.candidates=null
        this.mark('restore','核对原草稿与本人提交记录')
        return this.output(await this.reviewTrip(client,owner,signal,saved.claim))
      }
      if(use){
        const offers=this.candidates||[]
        const pick=ordinal?offers[idx]:offers.find(x=>x.no===(ids[0]||(offers.length===1?offers[0].no:null)))
        requireFact(this.phase==='reuse'&&pick,'请先核对并选择要沿用的出差单。')
        const d=await ownDetail(client,owner.rows,pick.no)
        requireFact(active(d)&&sameRoute(d.data,this.input)&&fingerprint(d)===pick.hash,'原单已变化，请重新核对再沿用。')
        return this.output(await this.deliver(client,owner,d,true,signal))
      }
      if(ids.length||wantWithdraw||progress||list||rebuild||selected){
        const status=q.match(/审批中|已通过|已驳回|已撤回/)?.[0]
        const all=/我的差旅单据/.test(q)
        const rows=owner.rows.filter(r=>(all||r.form_code==='TRIP')&&(!status||r.status===status))
        const no=ids[0]||selected||(wantWithdraw&&this.phase==='withdrawReason'?this.withdrawNo:!list&&this.lastNo)
        if(!no){
          const choices=rows.filter(r=>!wantWithdraw||r.status==='审批中')
          this.options=choices.map(r=>r.application_no)
          const pending=list&&gate.ledger?gate.recovery.list(gate.ledger,owner.me.工号).map(p=>({label:routeLabel(p.input),query:'查询提交结果 '+p.no})):[]
          return this.output(answer('pick',choices.length?'找到 '+choices.length+' 张本人'+(all?'差旅单据':'出差申请')+'。请选择要核对的单据。':'没有符合条件的本人差旅单据。',{items:choices.map(docRef),withdraw:wantWithdraw,all,pending}))
        }
        const d=await ownDetail(client,owner.rows,no)
        this.lastNo=no
        if(wantWithdraw){
          requireFact(d.status==='审批中','这张单目前为'+d.status+'，只有本人审批中的出差单可撤回。')
          const reason=(this.phase==='withdrawReason'&&!ids.length?q:q.split(number).at(-1).replace(/^.*?撤回(?:这张|刚才的|该)?(?:出差申请|出差单|申请|单据|原单)?/,''))
            .replace(/^[\s,，。:：、]*(?:撤回原因|原因|因为)?(?:是|为|[:：])?\s*/,'').trim()
          this.withdrawNo=no
          if(!reason||/^(?:撤回|申请|这张|这张单|确认|无|随便|算了|跳过|这笔|这笔申请)$/.test(reason))
            return this.output(answer('withdrawReason','撤回将结束当前审批。请说明撤回原因，暂未执行。',{detail:details(d)}))
          requireFact(reason.length<=200&&/[\p{L}\d]/u.test(reason),'请简要说明实际撤回原因。')
          const review=await gate.prepareWithdrawal(client,owner,no,reason)
          requireFact(review.state==='withdraw_review',review.reason)
          return this.output(answer('withdrawReview','请核对撤回内容。撤回将结束这张申请的当前审批。',{detail:details(d),reason}))
        }
        if(rebuild)return this.output(await this.deliver(client,owner,d,false,signal))
        return this.output(answer('detail','已查到本人出差单，本轮未提交新单。',{detail:details(d)}))
      }
      this.lastNo=null
      this.candidates=null
      if(['delivered','receipt','verified','detail','pick'].includes(this.phase)){this.input={};this.missing=[];this.pendingDays=null}
      const parsed=await parseTrip(q,this.input,this.missing,today(),model,this.config.extract,this.pendingDays)
      this.pendingDays=parsed.pendingDays
      this.input=parsed.input
      this.mode=parsed.mode
      this.mark('extract','提取行程与变更',this.mode==='fallback'?'本地解析':'已完成')
      const x=this.input
      if(x.start_date&&x.end_date&&x.destination){
        const hits=owner.rows.filter(r=>active(r)&&sameCity(r.destination,x.destination)&&r.dates===x.start_date+' 至 '+x.end_date)
        this.mark('duplicate','按目的地和起止日期查重',hits.length?'匹配 '+hits.length+' 笔':'无同程单')
        if(hits.length){
          const found=[]
          for(const row of hits){
            const d=await ownDetail(client,owner.rows,row.application_no)
            requireFact(sameRoute(d.data,x),'原单日期或城市与列表不一致，请稍后重新查询。')
            found.push(d)
          }
          this.candidates=found.map(d=>({no:d.application_no,hash:fingerprint(d)}))
          this.lastNo=found.length===1?found[0].application_no:null
          const mismatch=found.some(d=>x.visit_target&&x.visit_target!==d.data.visit_target||x.transport_mode&&x.transport_mode!==d.data.transport_mode)
          return this.output(answer('reuse','已有同程申请，本轮未提交新单。'+(mismatch?'原单客户或交通与本次描述不同，请先核对。':'')+
            (hits.length>1?'请选择要沿用的原单。':'是否沿用原单，直接生成预算表、行程单和主管说明？'),{matches:found.map(details)}))
        }
      }
      return this.output(await this.reviewTrip(client,owner,signal))
    }catch(e){
      this.close()
      this.mark('check','核对未完成','已暂停')
      if(lookup||restoring||checkWithdrawal){
        const reason=e instanceof SafetyStop?e.message:'暂时连不上 OA，未完成本次核对。'
        return this.output(answer('unknown',reason+' 本轮没有发起提交或撤回。',{query:restoring?'查询提交结果':q}))
      }
      if(this.kind==='claim'&&files.length&&!(e instanceof SafetyStop)&&!files.some(f=>[...this.groups?.values()||[]].flat().some(l=>l.source?.digest===f.source?.digest))){
        this.retryInput={q,files}
        return this.output(answer('input',formatError(e)+' 已保留识别结果，可重试核对。',{options:['重试识别结果']}))
      }
      return this.output(answer('input',formatError(e)))
    }
  }
  async reviewTrip(client,owner,signal,previous){
    const x=this.input,gate=this.gate
    const result=await tripReview(client,owner,x,gate.tripReader,signal)
    const r=result.review
    if(r.budget)this.mark('calculate','复算预算与预计审批链')
    if(this.pendingDays&&!x.start_date)r.missing=r.missing.filter(k=>k!=='返回日期')
    const needed=question(r,x)
    if(this.pendingDays&&needed)needed.reply_to_user='已记下出差 '+this.pendingDays+' 天。'+needed.reply_to_user
    this.missing=needed?.missing_slots||[]
    if(needed)return needed
    requireFact(r.days<=366,'行程超过一年，请核对返回日期。')
    const draft={input:x,employee:owner.me.工号,task:randomUUID(),version:++this.version}
    const plan=tripPlan(this.thread,draft,result)
    if(previous){
      requireFact(plan.scope===previous.scope&&plan.signature===previous.signature,'重算结果与原草稿不一致，请先核实原单。')
      plan.retryAttempt=previous.attempt
    }
    plan.overlaps=overlaps(owner.rows,x)
    gate.plan=plan
    const note=previous?'已恢复原草稿，再次查单仍未找到新增单据。请先确认 OA 没有延迟出单，再决定是否重新提交。本轮未写入 OA。':
      '预算已核对，尚未提交。可以直接说出要改的内容。'
    const card=answer('review',note,{review:budgetView(r),version:draft.version,overlaps:plan.overlaps,recovered:!!previous})
    try{card.trip.files=await this.attachments(await gate.tripFiles(r,r.department,'','',undefined,signal))}
    catch{card.trip.fileError='预算文件暂未生成，仍可核对下方明细。'}
    return card
  }
  async deliver(client,owner,d,reuse,signal){
    requireFact(active(d),'仅本人审批中或已通过的出差申请可生成材料。')
    this.lastNo=d.application_no
    const view=answer('delivered',reuse?'已沿用原单，本轮未提交新单。':'已核对原单，本轮未提交新单。',{detail:details(d)})
    try{
      const [schema,doc]=await Promise.all([client.tripSchema(),this.gate.tripReader(signal)])
      const x=Object.fromEntries(Object.entries(d.data).filter(([k,v])=>Object.hasOwn(labels,k)&&v!=null))
      if(x.over_standard_reason)x.over_standard_reason=x.over_standard_reason.replace(/^预计每晚 [\d.]+ 元。/,'')
      const when=d.submitted_at?.slice(0,10)
      requireFact(/^\d{4}-\d\d-\d\d$/.test(when),'原单缺少可核实的提交日期。')
      const r=estimate(x,{me:owner.me,rows:[]},schema,doc,when)
      requireFact(r.state==='trip_ready'&&tripSignature(r.data,r.budget.total)===tripSignature(d.data,d.amount),'原单预算与现行规则无法核对，已保留原单，未生成材料。')
      // Restore the per-leg and daily formula when the confirmed totals match.
      if(r.policy.fare*2===r.budget.transport)delete r.input.transport_budget
      if(r.days*150===r.budget.local)delete r.input.local_transport_budget
      this.mark('calculate','核实原单与预算合计')
      view.trip.note=noteFor(r,d.application_no,d.status)
      view.trip.files=await this.attachments(await this.gate.tripFiles(r,r.department,d.application_no,d.status,undefined,signal))
      requireFact(view.trip.files.length===2,'文件未能完整生成，请按原单重试。')
    }catch(e){
      view.trip.fileError=e instanceof SafetyStop?e.message:'附件生成失败，请按原单重试。无需重复提交。'
    }
    return view
  }
  // LiveOA suspends before dispatch. Its decision comes exclusively from
  // a separate, session-bound POST, never from model output or chat text.
  async requestGrant(plan){
    requireFact(this.config.ledger&&this.config.guard,'写入保护暂不可用，只能准备材料或查询。')
    const gate=this.gate
    const ready=Promise.withResolvers()
    const approval={request:({toolName,reason,signal})=>{
      const id=randomUUID(),decision=Promise.withResolvers()
      gate.observe({type:'approval/asked',data:{toolName,reason,id}})
      this.grant={id,op:plan.op,resolve:decision.resolve,expires:Date.now()+90000,signal}
      signal.addEventListener('abort',()=>decision.resolve('cancelled'),{once:true})
      ready.resolve(answer('authorize','请在独立授权卡核对这笔操作。只有点击“允许一次”才会写入 OA。',{
        auth:{id,reason,expires:this.grant.expires,withdraw:plan.op===withdraw}}))
      return decision.promise
    }}
    this.work=gate.confirm({id:this.thread},approval,undefined,{source:{rpcId:randomUUID()}},plan.op,plan.version,plan.no)
    return Promise.race([ready.promise,this.work.then(r=>answer('stopped',r.query?'该单已有操作记录，请先核实上次结果，未重复办理。':
      r.reason||'未获得有效授权，未执行。',{query:r.query}))])
  }
  async decide(id,allow){
    const grant=this.grant
    check(this.phase==='authorize'&&grant&&grant.id===id&&!grant.signal.aborted&&Date.now()<grant.expires,'授权已失效或已使用，请重新核对。',409)
    this.grant=null
    this.trace=[]
    this.mode=null
    const outcome=allow?'allowed-once':'rejected'
    this.gate.observe({type:'approval/decided',data:{id,outcome}})
    grant.resolve(outcome)
    const result=await this.work
    this.gate.invalidate()
    this.mark('decision','本人单次授权',allow?'已允许':'已拒绝')
    if(!allow)return this.output(answer('cancelled','已取消操作，没有提交或撤回单据。'))
    return this.output(await this.afterWrite(result,grant.op))
  }
  async afterWrite(r,op,owner){
    if(r.state==='violations'){
      const violations=r.violations.map(v=>[v.rule,v.title,v.detail,v.basis,v.fix].filter(Boolean).join(' · '))
      return answer('input','OA 校验未通过，本次未提交。请直接说明要修改的内容。\n'+violations.join('\n'))
    }
    if(r.state==='unknown'){
      const props={query:r.query,checked:r.checked}
      const lines=[r.issue,r.reason]
      const gate=this.gate
      if(this.kind==='trip'&&op===submit&&r.checked){
        const saved=gate.recovery.list(gate.ledger,this.actor.employee).find(p=>p.claim.attempt===r.attempt)
        if(saved){
          props.original={label:routeLabel(saved.input),total:saved.total}
          if(owner)props.overlaps=overlaps(owner.rows,saved.input)
          if(saved.missing&&!r.reference&&!r.changed){
            props.awaiting=true
            if(owner&&r.canRecheck){
              this.recheck={attempt:r.attempt,no:saved.no}
              props.restore=true
              lines.push('上次未收到回执。可以先恢复原草稿核对，不会自动重交。')
            }else if(r.canRecheck)lines.push('请再查一次本人出差单，系统不会自动重交。')
            else lines.push('OA 可能延迟显示。请在上次提交两分钟后再核实，期间不会重发。')
          }else if(!r.reference&&!r.changed)lines.push('上次回执不完整，请联系 OA 管理员核实，切勿重复提交。')
        }
      }
      return answer('unknown',lines.filter(Boolean).join('\n'),props)
    }
    if(!['done','verified'].includes(r.state)||!r.detail)return answer('stopped',r.reason||'没有获得成功回执，请核对本人单据。',{query:r.query})
    const d=r.detail,no=d.application_no
    this.lastNo=no
    if(this.kind==='claim'&&op===submit){this.groups?.delete(d.trip_no);this.selected=null}
    this.input={};this.missing=[];this.pendingDays=null
    const receipt=r.state==='done'&&r.receipt?.application_no===no
    const reply=receipt?(op===withdraw?'已收到 OA 撤回回执。':'已收到 OA 提交回执。'):'本次未收到完整回执，已从 OA 回查到对应单据。'
    const timing=this.kind==='claim'&&op===submit&&['审批中','已通过'].includes(d.status)?' 按现行办法，审批通过后财务在 5 个工作日内审核，审核通过后随工资发放。实际进度以 OA 为准。':''
    const view=answer(receipt?'receipt':'verified',reply+timing,{detail:{...d,no},receipt})
    if(r.files){
      view.trip.note=r.files.supervisor_note
      view.trip.files=await this.attachments(r.files)
      if(view.trip.files.length!==2)view.trip.fileError='文件未完整生成，请按单号重新生成。'
    }
    if(r.file_error)view.trip.fileError=r.file_error
    return view
  }
}
